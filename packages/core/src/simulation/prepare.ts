import { topologicalOrder } from "../analysis/graph";
import { registerRuntimeDataset } from "../data/registry";
import { normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import type { CopulaBlockStatus } from "../model/sources/copulaPolicy";
import { copulaBlockStatuses } from "../model/sources/copulaPolicy";
import type { ScenarioSpec } from "../model/types";
import type { ResolvedDgp, ResolvedEdgeRealization } from "../resolution/resolvedDgp";
import type { PreparedCopulaBlock } from "../stats/copula/vine";
import { prepareCopulaBlock } from "../stats/copula/vine";
import type { CopulaBlock } from "../stats/copula/types";
import type { EdgeMechanism, NodeMechanism, SimulationSelectionCondition, SimulationSpec } from "./types";
import type { GraphEdge, GraphModel, GraphNode, VariableModel } from "../graph/types";
import type { PreparedDgpCapabilities } from "./capabilities";
import { derivePreparedDgpCapabilities } from "./capabilities";
import { activeSelectionConditions } from "./conditioning";
import { prepareLegacyEmpiricalSources, prepareResolvedEmpiricalSources, type PreparedEmpiricalBlock } from "./empiricalSources";
import { edgeContribution } from "./interpreter";
import { empiricalSampleSize } from "./math";
import type { PreparedResponseOperator } from "./response";
import { prepareResponseOperator } from "./response";

export type PreparedNodeSource = "equation" | "empirical";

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
  /** Concrete resolved edge operator. It never performs a dataset-registry lookup. */
  contribute: (parentValue: number) => number;
}

/** Facts about one node that every simulation engine previously rediscovered. */
export interface PreparedNode {
  id: string;
  index: number;
  node: GraphNode;
  variable: VariableModel;
  mechanism: NodeMechanism;
  response: PreparedResponseOperator;
  /** Structural parent shape, including disabled parents only in the legacy low-level wrapper mode. */
  incoming: PreparedEdge[];
  /** Enabled incoming edges that participate in generation. */
  activeIncoming: PreparedEdge[];
  regularIncoming: PreparedEdge[];
  absorbingIncoming: PreparedEdge[];
  source: PreparedNodeSource;
  empiricalBlockId: string | null;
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
  empiricalBlocks: PreparedEmpiricalBlock[];
  capabilities: PreparedDgpCapabilities;
}

/** Scenario-independent structural preparation. Bind a ScenarioSpec only at execution time. */
export type PreparedDgpPlan = Omit<PreparedDgp,
  "spec" | "selectionConditions" | "sampleCount" | "capabilities">
  & { resolvedFingerprint: string };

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
export function prepareLegacyDgp(
  graph: GraphModel,
  spec: SimulationSpec,
  requestedOrder?: string[],
  options: PrepareDgpOptions = {}
): PreparedDgp {
  if (spec.datasets) {
    for (const [name, dataset] of Object.entries(spec.datasets)) registerRuntimeDataset(name, dataset);
  }

  const normalizedEdgesById = new Map<string, EdgeMechanism>();
  const copulaRelationEdges = new Set((spec.copulaBlocks ?? []).flatMap((block) => block.source
    ? graph.edges.filter((edge) => edge.source === block.source && block.nodes.includes(edge.target)).map((edge) => edge.id)
    : []));
  for (const edge of graph.edges) {
    const mechanism = normalizeEdgeMechanism(spec.edges[edge.id]);
    normalizedEdgesById.set(edge.id, copulaRelationEdges.has(edge.id) ? { ...mechanism, kind: "copula_draw" } : mechanism);
  }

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
  const empiricalSources = prepareLegacyEmpiricalSources(graph, spec, copulaNodeIds);
  diagnostics.push(...empiricalSources.diagnostics);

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
        targetIndex: indexById.get(edge.target) ?? index,
        contribute: (parentValue) => edgeContribution(parentValue, normalizedEdgesById.get(edge.id)!)
      });
    }

    const authoredMechanism = spec.nodes[id];
    const mechanism = normalizeNodeMechanism(authoredMechanism);
    const activeIncoming = incoming.filter((preparedEdge) => preparedEdge.mechanism.enabled);
    const empiricalBlockId = empiricalSources.blockIdByNode.get(id) ?? null;
    const variable = normalizeVariableModel(node.variable);
    const preparedNode: PreparedNode = {
      id,
      index,
      node,
      variable,
      mechanism,
      response: prepareResponseOperator(variable, mechanism, false, {
        legacyRoot: incoming.length === 0 && authoredMechanism?.response === undefined
      }),
      incoming,
      activeIncoming,
      regularIncoming: activeIncoming.filter((preparedEdge) => preparedEdge.mechanism.kind !== "absorbing"),
      absorbingIncoming: activeIncoming.filter((preparedEdge) => preparedEdge.mechanism.kind === "absorbing"),
      source: empiricalBlockId ? "empirical" : "equation",
      empiricalBlockId,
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
    valid: topological !== null && empiricalSources.valid,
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
    copulaNodeIds,
    empiricalBlocks: empiricalSources.blocks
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

/**
 * Prepare a concrete resolved model. Authoring intent, provenance, fit bindings, registries, and run
 * scenario state are deliberately absent from this boundary.
 */
export function prepareDgp(dgp: ResolvedDgp, requestedOrder?: string[]): PreparedDgpPlan {
  const graph = dgp.graph;
  const diagnostics: string[] = [];
  if (graph.kind !== "dag" && graph.kind !== "digraph") diagnostics.push("Simulation is only enabled for DAG-like graphs.");
  if (graph.edges.some((edge) => edge.kind !== "directed")) diagnostics.push("Simulation ignores non-directed edges.");

  const normalizedEdgesById = new Map<string, EdgeMechanism>();
  const activeEdges: GraphEdge[] = [];
  const inactiveRealization = (realization: ResolvedEdgeRealization | undefined) =>
    realization?.kind === "structural_only" || realization?.kind === "legacy_noop";
  for (const edge of graph.edges) {
    const realization = dgp.edgeRealizations[edge.id];
    const mechanism = resolvedEdgeMechanism(realization);
    normalizedEdgesById.set(edge.id, mechanism);
    if (edge.kind === "directed" && !inactiveRealization(realization)) activeEdges.push(edge);
  }
  const activeGraph: GraphModel = { ...graph, edges: activeEdges };
  const disabledEdgeCount = graph.edges.filter((edge) =>
    edge.kind === "directed" && inactiveRealization(dgp.edgeRealizations[edge.id])).length;
  if (disabledEdgeCount > 0) {
    diagnostics.push(`${disabledEdgeCount} inactive directed edge${disabledEdgeCount === 1 ? " is" : "s are"} omitted.`);
  }

  const empiricalSources = prepareResolvedEmpiricalSources(dgp);
  const activeBlocks = dgp.copulaBlocks;
  const copulaNodeIds = new Set(activeBlocks.flatMap((block) => block.nodes));
  const topological = topologicalOrder(activeGraph);
  if (!topological) diagnostics.push("Simulation disabled because the resolved directed graph contains a cycle.");
  const order = requestedOrder ?? topological ?? [];
  const indexById = new Map(order.map((id, index) => [id, index]));
  const nodeByGraphId = new Map(activeGraph.nodes.map((node) => [node.id, node]));
  const activeEdgeIndex = new Map(activeGraph.edges.map((edge, index) => [edge.id, index]));
  const nodes: PreparedNode[] = [];
  const nodeById = new Map<string, PreparedNode>();

  for (const [index, id] of order.entries()) {
    const node = nodeByGraphId.get(id);
    const mechanism = dgp.nodeMechanisms[id];
    if (!node || !mechanism) continue;
    // Preserve the characterized parallel-edge behavior during this boundary move: each parent occurrence
    // resolves to the first same-endpoint edge. Harmonizing that semantic remains a separate decision.
    const incoming = activeGraph.edges
      .filter((edge) => edge.kind === "directed" && edge.target === id)
      .map((edge) => edge.source)
      .flatMap((sourceId): PreparedEdge[] => {
        const edge = activeGraph.edges.find((candidate) =>
          candidate.kind === "directed" && candidate.source === sourceId && candidate.target === id);
        if (!edge) return [];
        const realization = dgp.edgeRealizations[edge.id];
        const edgeMechanism = normalizedEdgesById.get(edge.id)!;
        return [{
          index: activeEdgeIndex.get(edge.id) ?? 0,
          edge,
          mechanism: edgeMechanism,
          sourceIndex: indexById.get(edge.source) ?? 0,
          targetIndex: indexById.get(edge.target) ?? index,
          contribute: resolvedEdgeContribution(dgp, realization, edgeMechanism)
        }];
      });
    const empiricalBlockId = dgp.nodeSources[id]?.kind === "empirical"
      ? dgp.nodeSources[id].blockId
      : null;
    const variable = normalizeVariableModel(node.variable);
    const source = dgp.nodeSources[id]?.kind === "empirical" ? "empirical" : "equation";
    const preparedNode: PreparedNode = {
      id,
      index,
      node,
      variable,
      mechanism,
      response: prepareResponseOperator(variable, mechanism, false, {
        legacyRoot: incoming.length === 0 && mechanism.response === undefined
      }),
      incoming,
      activeIncoming: incoming,
      regularIncoming: incoming.filter((preparedEdge) => preparedEdge.mechanism.kind !== "absorbing"),
      absorbingIncoming: incoming.filter((preparedEdge) => preparedEdge.mechanism.kind === "absorbing"),
      source,
      empiricalBlockId,
      copulaMember: copulaNodeIds.has(id)
    };
    nodes.push(preparedNode);
    nodeById.set(id, preparedNode);
  }

  const preparedCopulaBlocks = activeBlocks.map((block) =>
    prepareCopulaBlock(block, (id) => nodeById.get(id)?.mechanism.distribution ?? normalizeNodeMechanism(undefined).distribution)
  );
  const copulaStatuses: CopulaBlockStatus[] = activeBlocks.map((block) => ({
    block,
    active: true,
    parented: [],
    degenerate: false
  }));
  return {
    graph,
    activeGraph,
    valid: topological !== null && empiricalSources.valid && nodes.length === order.length,
    diagnostics: [...diagnostics, ...empiricalSources.diagnostics],
    order,
    indexById,
    nodes,
    nodeById,
    normalizedEdgesById,
    disabledEdgeCount,
    copulaStatuses,
    activeCopulaBlocks: activeBlocks,
    inertCopulaBlocks: [],
    preparedCopulaBlocks,
    copulaNodeIds,
    empiricalBlocks: empiricalSources.blocks,
    resolvedFingerprint: dgp.fingerprint
  };
}

/** Apply only run-specific views, interventions, and conditioning after structural resolution/preparation. */
export function bindExecutionScenario(plan: PreparedDgpPlan, scenario: ScenarioSpec): PreparedDgp {
  const graph: GraphModel = {
    ...plan.graph,
    nodes: plan.graph.nodes.map((node) => ({
      ...node,
      variable: {
        ...normalizeVariableModel(node.variable),
        simulation: { ...(scenario.nodeViews[node.id] ?? normalizeVariableModel(node.variable).simulation) }
      }
    }))
  };
  const graphNodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const nodes = plan.nodes.map((node): PreparedNode => {
    const authored = graphNodeById.get(node.id) ?? node.node;
    const variable = normalizeVariableModel(authored.variable);
    return { ...node, node: authored, variable, response: prepareResponseOperator(variable, node.mechanism, false) };
  });
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const spec: SimulationSpec = {
    seed: scenario.seed,
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node.mechanism])),
    edges: Object.fromEntries([...plan.normalizedEdgesById]),
    overrides: { ...scenario.overrides },
    selections: { ...scenario.selections },
    copulaBlocks: plan.activeCopulaBlocks
  };
  const activeGraph = { ...plan.activeGraph, nodes: graph.nodes };
  const selectionConditions = activeSelectionConditions(spec, activeGraph);
  return {
    ...plan,
    graph,
    activeGraph,
    nodes,
    nodeById,
    spec,
    selectionConditions,
    sampleCount: empiricalSampleSize(graph),
    capabilities: derivePreparedDgpCapabilities({
      nodes,
      order: plan.order,
      activeCopulaBlockCount: plan.activeCopulaBlocks.length,
      conditions: selectionConditions,
      overrides: scenario.overrides
    })
  };
}

function resolvedEdgeMechanism(realization: ResolvedEdgeRealization | undefined): EdgeMechanism {
  if (realization?.kind === "equation") return realization.mechanism;
  if (realization?.kind === "legacy_observed_term") {
    return normalizeEdgeMechanism({ kind: "table_lookup", enabled: true, dataset: realization.datasetId, dataColumn: realization.dataColumn });
  }
  return normalizeEdgeMechanism({
    kind: "copula_draw",
    enabled: realization?.kind !== "structural_only" && realization?.kind !== "legacy_noop"
  });
}

function resolvedEdgeContribution(
  dgp: ResolvedDgp,
  realization: ResolvedEdgeRealization | undefined,
  mechanism: EdgeMechanism
): (parentValue: number) => number {
  if (realization?.kind !== "legacy_observed_term") return (parentValue) => edgeContribution(parentValue, mechanism);
  const rows = dgp.datasets[realization.datasetId]?.rows ?? [];
  return (parentValue) => {
    if (rows.length === 0) return 0;
    const index = ((Math.floor(parentValue) % rows.length) + rows.length) % rows.length;
    return rows[index]?.[realization.dataColumn] ?? 0;
  };
}
