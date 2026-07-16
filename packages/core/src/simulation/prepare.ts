import { topologicalOrder } from "../analysis";
import { copulaBlockStatuses } from "../copulaActivation";
import type { CopulaBlockStatus } from "../copulaActivation";
import { prepareCopulaBlock } from "../copulaVine";
import type { PreparedCopulaBlock } from "../copulaVine";
import { registerRuntimeDataset } from "../datasets";
import { normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph";
import type {
  CopulaBlock,
  EdgeMechanism,
  GraphEdge,
  GraphModel,
  GraphNode,
  NodeMechanism,
  SimulationSelectionCondition,
  SimulationSpec,
  VariableModel
} from "../types";
import { activeSelectionConditions } from "./conditioning";
import { derivePreparedDgpCapabilities } from "./capabilities";
import type { PreparedDgpCapabilities } from "./capabilities";
import { plasmodePassthroughMechanism } from "./interpreter";
import { empiricalSampleSize } from "./math";
import { prepareResponseOperator } from "./response";
import type { PreparedResponseOperator } from "./response";

export type PreparedNodeSource = "root" | "replay" | "structural";

/**
 * A normalized active edge as consumed by the simulation engines.
 *
 * `edge` deliberately remains the authored graph edge. In particular, preparation
 * does not merge parallel edges or otherwise reinterpret graph structure.
 */
export interface PreparedEdge {
  index: number;
  edge: GraphEdge;
  mechanism: EdgeMechanism;
  sourceIndex: number;
  targetIndex: number;
}

/** Facts about one node that every simulation engine previously rediscovered. */
export interface PreparedNode {
  id: string;
  index: number;
  node: GraphNode;
  variable: VariableModel;
  mechanism: NodeMechanism;
  effectiveMechanism: NodeMechanism;
  response: PreparedResponseOperator;
  /** Structural parent shape, including disabled parents only in the legacy low-level wrapper mode. */
  incoming: PreparedEdge[];
  /** Enabled incoming edges that participate in generation. */
  activeIncoming: PreparedEdge[];
  regularIncoming: PreparedEdge[];
  absorbingIncoming: PreparedEdge[];
  lookupIncoming: PreparedEdge[];
  replayEdge: PreparedEdge | null;
  source: PreparedNodeSource;
  rawLookup: boolean;
  copulaMember: boolean;
}

/**
 * Behavior-neutral, per-run preparation shared by all simulation backends.
 *
 * This is intentionally an internal simulation type. It records current semantics;
 * it does not introduce a new public model or optimize execution.
 */
export interface PreparedDgp {
  graph: GraphModel;
  activeGraph: GraphModel;
  spec: SimulationSpec;
  valid: boolean;
  diagnostics: string[];
  order: string[];
  indexById: Map<string, number>;
  nodes: PreparedNode[];
  nodeById: Map<string, PreparedNode>;
  normalizedEdgesById: Map<string, EdgeMechanism>;
  disabledEdgeCount: number;
  selectionConditions: Array<[string, SimulationSelectionCondition]>;
  sampleCount: number;
  copulaStatuses: CopulaBlockStatus[];
  activeCopulaBlocks: CopulaBlock[];
  inertCopulaBlocks: CopulaBlockStatus[];
  preparedCopulaBlocks: PreparedCopulaBlock[];
  copulaNodeIds: Set<string>;
  capabilities: PreparedDgpCapabilities;
}

interface PrepareDgpOptions {
  /** Preserve direct low-level helper behavior that classified roots before skipping disabled edges. */
  retainDisabledParentShape?: boolean;
}

/**
 * Normalize and classify a graph/spec pair once for a simulation run.
 *
 * `requestedOrder` preserves the existing low-level engine APIs, whose callers may
 * supply an already-computed order. Cycle validity is still diagnosed from the
 * enabled directed graph itself.
 */
export function prepareDgp(
  graph: GraphModel,
  spec: SimulationSpec,
  requestedOrder?: string[],
  options: PrepareDgpOptions = {}
): PreparedDgp {
  if (spec.datasets) {
    for (const [name, dataset] of Object.entries(spec.datasets)) registerRuntimeDataset(name, dataset);
  }

  const normalizedEdgesById = new Map<string, EdgeMechanism>();
  for (const edge of graph.edges) normalizedEdgesById.set(edge.id, normalizeEdgeMechanism(spec.edges[edge.id]));

  const diagnostics: string[] = [];
  if (graph.kind !== "dag" && graph.kind !== "digraph") diagnostics.push("Simulation is only enabled for DAG-like graphs.");
  if (graph.edges.some((edge) => edge.kind !== "directed")) diagnostics.push("Simulation ignores non-directed edges.");

  const activeGraph: GraphModel = {
    ...graph,
    edges: graph.edges.filter(
      (edge) => edge.kind === "directed" && (options.retainDisabledParentShape || normalizedEdgesById.get(edge.id)!.enabled)
    )
  };
  const disabledEdgeCount = graph.edges.filter(
    (edge) => edge.kind === "directed" && !normalizedEdgesById.get(edge.id)!.enabled
  ).length;
  if (disabledEdgeCount > 0) {
    diagnostics.push(`${disabledEdgeCount} disabled directed edge${disabledEdgeCount === 1 ? " is" : "s are"} omitted.`);
  }

  const activeEdgeIndex = new Map(activeGraph.edges.map((edge, index) => [edge, index]));
  const copulaStatuses = copulaBlockStatuses(activeGraph, spec);
  const activeBlocks = copulaStatuses.filter((status) => status.active).map((status) => status.block);
  const inertBlocks = copulaStatuses.filter((status) => !status.active && !status.degenerate);
  const copulaNodeIds = new Set(activeBlocks.flatMap((block) => block.nodes));

  const topological = topologicalOrder(activeGraph);
  if (!topological) diagnostics.push("Simulation disabled because the enabled directed graph contains a cycle.");
  const order = requestedOrder ?? topological ?? [];
  const indexById = new Map(order.map((id, index) => [id, index]));
  const authoredNodeById = new Map(activeGraph.nodes.map((node) => [node.id, node]));

  const nodes: PreparedNode[] = [];
  const nodeById = new Map<string, PreparedNode>();
  for (const [index, id] of order.entries()) {
    const node = authoredNodeById.get(id);
    if (!node) continue;

    // This intentionally mirrors the legacy `directedParents(...).map(edge.find)`
    // sequence. With parallel same-endpoint edges, each parent occurrence resolves
    // to the first matching edge. Changing that is a later semantic decision, not A2'.
    const parentIds = activeGraph.edges
      .filter((edge) => edge.kind === "directed" && edge.target === id)
      .map((edge) => edge.source);
    const incoming: PreparedEdge[] = [];
    for (const parentId of parentIds) {
      const edge = activeGraph.edges.find(
        (candidate) => candidate.kind === "directed" && candidate.source === parentId && candidate.target === id
      );
      if (!edge) continue;
      incoming.push({
        index: activeEdgeIndex.get(edge) ?? 0,
        edge,
        mechanism: normalizedEdgesById.get(edge.id)!,
        sourceIndex: indexById.get(edge.source) ?? 0,
        targetIndex: indexById.get(edge.target) ?? index
      });
    }

    const mechanism = normalizeNodeMechanism(spec.nodes[id]);
    const activeIncoming = incoming.filter((preparedEdge) => preparedEdge.mechanism.enabled);
    const lookupIncoming = activeIncoming.filter((preparedEdge) => preparedEdge.mechanism.kind === "table_lookup");
    const rawLookup = lookupIncoming.length > 0 && mechanism.interactions.length === 0;
    const variable = normalizeVariableModel(node.variable);
    const effectiveMechanism = rawLookup ? plasmodePassthroughMechanism(mechanism) : mechanism;
    const preparedNode: PreparedNode = {
      id,
      index,
      node,
      variable,
      mechanism,
      effectiveMechanism,
      response: prepareResponseOperator(variable, effectiveMechanism, rawLookup),
      incoming,
      activeIncoming,
      regularIncoming: activeIncoming.filter((preparedEdge) => preparedEdge.mechanism.kind !== "absorbing"),
      absorbingIncoming: activeIncoming.filter((preparedEdge) => preparedEdge.mechanism.kind === "absorbing"),
      lookupIncoming,
      replayEdge: lookupIncoming.at(-1) ?? null,
      source: incoming.length === 0 ? "root" : rawLookup ? "replay" : "structural",
      rawLookup,
      copulaMember: copulaNodeIds.has(id)
    };
    nodes.push(preparedNode);
    nodeById.set(id, preparedNode);
  }

  const selectionConditions = activeSelectionConditions(spec, activeGraph);
  const preparedCopulaBlocks = activeBlocks.map((block) =>
    prepareCopulaBlock(block, (id) => nodeById.get(id)?.mechanism.distribution ?? normalizeNodeMechanism(spec.nodes[id]).distribution)
  );

  const preparedWithoutCapabilities = {
    graph,
    activeGraph,
    spec,
    valid: topological !== null,
    diagnostics,
    order,
    indexById,
    nodes,
    nodeById,
    normalizedEdgesById,
    disabledEdgeCount,
    selectionConditions,
    sampleCount: empiricalSampleSize(activeGraph),
    copulaStatuses,
    activeCopulaBlocks: activeBlocks,
    inertCopulaBlocks: inertBlocks,
    preparedCopulaBlocks,
    copulaNodeIds
  };
  return {
    ...preparedWithoutCapabilities,
    capabilities: derivePreparedDgpCapabilities({
      nodes,
      order,
      activeCopulaBlockCount: activeBlocks.length,
      conditions: selectionConditions,
      overrides: spec.overrides
    })
  };
}
