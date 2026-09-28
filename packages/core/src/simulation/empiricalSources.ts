import { projectLegacyData } from "../compatibility/dataProjection";
import type { CovariateDataset } from "../data/dataset";
import { datasetFingerprint, type DatasetAccess } from "../data/identity";
import { lookupDataset } from "../data/registry";
import type { EmpiricalSourceBlock } from "../model/types";
import type { ResolvedDgp } from "../resolution/resolvedDgp";
import type { GraphModel } from "../graph/types";
import type { SimulationSpec } from "./types";
import type { RootValueProvider } from "./evaluator";

export interface PreparedEmpiricalMember {
  nodeId: string;
  column: string;
  dataColumn: number;
}

export interface PreparedEmpiricalBlock {
  id: string;
  datasetId: string;
  sourceFingerprint: string;
  rows: number[][];
  members: PreparedEmpiricalMember[];
  sampling: EmpiricalSourceBlock["sampling"];
  sourceNodeId?: string;
}

export interface PreparedEmpiricalSources {
  blocks: PreparedEmpiricalBlock[];
  blockIdByNode: Map<string, string>;
  diagnostics: string[];
  valid: boolean;
}

/** Lower already-resolved empirical sources without consulting a registry or reconstructing authoring intent. */
export function prepareResolvedEmpiricalSources(dgp: ResolvedDgp): PreparedEmpiricalSources {
  const blocks: PreparedEmpiricalBlock[] = [];
  const blockIdByNode = new Map<string, string>();
  for (const block of Object.values(dgp.empiricalBlocks)) {
    const prepared: PreparedEmpiricalBlock = {
      id: block.id,
      datasetId: block.datasetId,
      sourceFingerprint: block.sourceFingerprint!,
      rows: block.dataset.rows,
      members: block.members.map(({ nodeId, column, dataColumn }) => ({ nodeId, column, dataColumn })),
      sampling: block.sampling,
      ...(block.sourceNodeId ? { sourceNodeId: block.sourceNodeId } : {})
    };
    blocks.push(prepared);
    for (const member of prepared.members) blockIdByNode.set(member.nodeId, block.id);
  }
  return { blocks, blockIdByNode, diagnostics: [], valid: true };
}

/** Convert compatibility v2 lookups into executable attachment-backed source blocks exactly once. */
export function prepareLegacyEmpiricalSources(
  graph: GraphModel,
  spec: SimulationSpec,
  excludedNodeIds: ReadonlySet<string> = new Set()
): PreparedEmpiricalSources {
  const datasets = simulationDatasetAccess(spec);
  const projection = projectLegacyData(graph, spec, datasets);
  const diagnostics = projection.warnings.map((warning) => warning.message);
  const blocks: PreparedEmpiricalBlock[] = [];
  const blockIdByNode = new Map<string, string>();
  let valid = true;

  for (const block of Object.values(projection.empiricalBlocks)) {
    const members = block.members.filter((member) => !excludedNodeIds.has(member.nodeId));
    if (members.length === 0) continue;
    const descriptor = projection.data.datasets[block.datasetId];
    const resolved = datasets.resolve(descriptor?.legacyName);
    if (!descriptor || !resolved) {
      diagnostics.push(`Empirical source ${block.id} cannot run because dataset ${descriptor?.legacyName ?? block.datasetId} is unavailable.`);
      valid = false;
      continue;
    }
    const preparedMembers = members.flatMap((member) => {
      const dataColumn = resolved.dataset.columns.indexOf(member.column);
      if (dataColumn >= 0) return [{ nodeId: member.nodeId, column: member.column, dataColumn }];
      diagnostics.push(`Empirical source ${block.id} cannot find column “${member.column}” for node ${member.nodeId}.`);
      valid = false;
      return [];
    });
    if (preparedMembers.length !== members.length || resolved.dataset.rows.length === 0) {
      if (resolved.dataset.rows.length === 0) diagnostics.push(`Empirical source ${block.id} has no rows to sample.`);
      valid = false;
      continue;
    }
    if (block.sampling === "joint_rows" && preparedMembers.length > 1) {
      const source = block.sourceNodeId ? graph.nodes.find((node) => node.id === block.sourceNodeId) : undefined;
      const linked = source && preparedMembers.every((member) => graph.edges.some((edge) =>
        edge.kind === "directed" && edge.source === source.id && edge.target === member.nodeId));
      if (!source || !source.roles.latent || !linked) {
        diagnostics.push(`Joint empirical source ${block.id} requires a visible latent source with arrows to every member.`);
        valid = false;
        continue;
      }
    }
    const prepared: PreparedEmpiricalBlock = {
      id: block.id,
      datasetId: block.datasetId,
      sourceFingerprint: block.sourceFingerprint ?? resolved.fingerprint,
      rows: resolved.dataset.rows,
      members: preparedMembers,
      sampling: block.sampling,
      ...(block.sourceNodeId ? { sourceNodeId: block.sourceNodeId } : {})
    };
    blocks.push(prepared);
    for (const member of preparedMembers) blockIdByNode.set(member.nodeId, block.id);
  }
  return { blocks, blockIdByNode, diagnostics, valid };
}

/**
 * External-source provider below interventions. A migrated block reuses its visible row-source value, which
 * preserves v2 row choice and RNG consumption; native source-less blocks draw rows here.
 */
export function createEmpiricalValueProvider(
  blocks: readonly PreparedEmpiricalBlock[],
  rng: () => number,
  realization: "representative" | "stochastic" = "stochastic"
): RootValueProvider | undefined {
  if (blocks.length === 0) return undefined;
  const member = new Map<string, { block: PreparedEmpiricalBlock; dataColumn: number }>();
  for (const block of blocks) for (const item of block.members) member.set(item.nodeId, { block, dataColumn: item.dataColumn });
  const sampledRows = new Map<string, number>();
  return ({ nodeId, sampleIndex, values, variable }) => {
    const entry = member.get(nodeId);
    if (!entry) return undefined;
    const { block, dataColumn } = entry;
    const n = block.rows.length;
    let rowIndex: number;
    if (block.sourceNodeId && Object.hasOwn(values, block.sourceNodeId)) {
      rowIndex = wrapRow(values[block.sourceNodeId] ?? 0, n);
    } else {
      const key = block.sampling === "joint_rows" ? `${sampleIndex}:${block.id}` : `${sampleIndex}:${block.id}:${nodeId}`;
      const known = sampledRows.get(key);
      rowIndex = known ?? Math.floor(rng() * n);
      sampledRows.set(key, rowIndex);
    }
    // Schema-v2 binary passthrough realized p=0/1 through its Bernoulli branch. The cell was unchanged but
    // one uniform was consumed. Keep that migrated RNG contract without sending the value through response
    // realization; native source-less v3 blocks have no such compatibility draw.
    if (block.sourceNodeId && variable.valueType === "binary" &&
      (realization === "stochastic" || variable.simulation.mode !== "expected_value")) rng();
    return block.rows[rowIndex]?.[dataColumn] ?? 0;
  };
}

export function composeRootProviders(
  first: RootValueProvider | undefined,
  second: RootValueProvider | undefined
): RootValueProvider | undefined {
  if (!first) return second;
  if (!second) return first;
  return (context) => first(context) ?? second(context);
}

function wrapRow(value: number, length: number): number {
  return ((Math.floor(value) % length) + length) % length;
}

function simulationDatasetAccess(spec: SimulationSpec): DatasetAccess {
  const cache = new Map<string, { dataset: CovariateDataset; fingerprint: string } | null>();
  return {
    resolve(name) {
      if (!name) return null;
      if (cache.has(name)) return cache.get(name) ?? null;
      const dataset = spec.datasets?.[name] ?? lookupDataset(name);
      const resolved = dataset ? { dataset, fingerprint: datasetFingerprint(dataset) } : null;
      cache.set(name, resolved);
      return resolved;
    }
  };
}
