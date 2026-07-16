import type { CovariateDataset } from "../data/dataset";
import { DATASETS } from "../datasets";
import type { DatasetAccess } from "../fit/datasetAccess";
import { datasetFingerprint } from "../fit/datasetAccess";
import { normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph";
import type { EdgeMechanism, GraphEdge, GraphModel, NodeMechanism, SimulationSpec } from "../types";
import type {
  ColumnAttachment,
  ColumnDerivation,
  DataIntent,
  DatasetDescriptor,
  EmpiricalSourceBlock
} from "./schemaV3";

export type LegacyDataWarningCode =
  | "ambiguous_lookup_bindings"
  | "lookup_interaction_equation"
  | "missing_dataset_asset"
  | "missing_dataset_column";

export interface LegacyDataWarning {
  code: LegacyDataWarningCode;
  message: string;
  nodeId?: string;
  edgeId?: string;
  dataset?: string;
}

/** Compatibility facts retained only at the v2 projection boundary. */
export interface LegacyLookupBinding {
  edge: GraphEdge;
  mechanism: EdgeMechanism;
  datasetName: string;
  datasetId: string;
  column: string;
  attachment: ColumnAttachment;
}

export interface LegacyDataProjection {
  data: DataIntent;
  bindings: LegacyLookupBinding[];
  empiricalBlocks: Record<string, EmpiricalSourceBlock>;
  empiricalSourceByNode: Record<string, string>;
  warnings: LegacyDataWarning[];
}

/**
 * The one compatibility projection allowed to interpret v2 table-lookup mechanisms.
 *
 * Downstream fitting, diagnostics, data UI, and simulation consume attachments/blocks from this result;
 * they do not rediscover columns or replay state from simulation edges themselves.
 */
export function projectLegacyData(
  graph: GraphModel,
  spec: SimulationSpec,
  access: DatasetAccess
): LegacyDataProjection {
  const warnings: LegacyDataWarning[] = [];
  const datasetNames = legacyDatasetNames(graph, spec);
  const resolvedDatasets = new Map<string, CovariateDataset>();
  const datasetIdByName = new Map<string, string>();
  const datasets: Record<string, DatasetDescriptor> = {};

  for (const name of datasetNames) {
    const resolved = access.resolve(name);
    if (resolved) resolvedDatasets.set(name, resolved.dataset);
    const id = legacyDatasetId(name);
    datasetIdByName.set(name, id);
    datasets[id] = describeDataset(spec, name, resolved?.dataset ?? null, resolved?.fingerprint ?? null);
    if (!resolved) {
      warnings.push({
        code: "missing_dataset_asset",
        dataset: name,
        message: `Legacy dataset “${name}” is referenced but unavailable; its attachment and source intent were retained.`
      });
    }
  }

  const bindings = collectLookupBindings(graph, spec, datasetIdByName, resolvedDatasets, warnings);
  warnAboutAmbiguousBindings(bindings, warnings);
  const nodeMechanisms = Object.fromEntries(graph.nodes.map((node) => [
    node.id,
    normalizeNodeMechanism(spec.nodes[node.id])
  ])) as Record<string, NodeMechanism>;
  const { blocks: empiricalBlocks, sourceByNode: empiricalSourceByNode } = buildEmpiricalBlocks(
    graph,
    spec,
    bindings,
    nodeMechanisms,
    resolvedDatasets,
    warnings
  );
  const attachments = bindings.map((binding) => binding.attachment);
  return {
    data: {
      datasets,
      attachments,
      derivations: inferColumnDerivations(attachments, resolvedDatasets, datasetIdByName)
    },
    bindings,
    empiricalBlocks,
    empiricalSourceByNode,
    warnings
  };
}

export function legacyDatasetId(name: string): string {
  return `legacy-dataset:${encodeURIComponent(name)}`;
}

function legacyDatasetNames(graph: GraphModel, spec: SimulationSpec): string[] {
  const names = new Set<string>();
  for (const edge of graph.edges) {
    const mechanism = normalizeEdgeMechanism(spec.edges[edge.id]);
    if (mechanism.kind === "table_lookup") names.add(legacyLookupDatasetName(edge.id, mechanism));
  }
  for (const name of Object.keys(spec.datasets ?? {})) names.add(name);
  return [...names].sort();
}

function legacyLookupDatasetName(edgeId: string, mechanism: EdgeMechanism): string {
  return mechanism.dataset ?? `missing-dataset-for:${edgeId}`;
}

function describeDataset(
  spec: SimulationSpec,
  name: string,
  dataset: CovariateDataset | null,
  fingerprint: string | null
): DatasetDescriptor {
  const carried = Object.hasOwn(spec.datasets ?? {}, name);
  const builtin = Object.hasOwn(DATASETS, name);
  return {
    id: legacyDatasetId(name),
    legacyName: name,
    storage: carried ? "carried" : builtin ? "builtin" : "session",
    fingerprint,
    rowOrderFingerprint: dataset ? rowOrderFingerprint(dataset) : null,
    columnFingerprints: dataset ? Object.fromEntries(dataset.columns.map((column, index) => [
      column,
      columnFingerprint(dataset, column, index)
    ])) : {},
    ...(carried && dataset ? { data: deepClone(dataset) } : {})
  };
}

function rowOrderFingerprint(dataset: CovariateDataset): string {
  return datasetFingerprint({
    name: "__row_order__",
    source: "schema-v3 identity",
    columns: dataset.columns,
    rows: dataset.rows,
    covariates: []
  });
}

function columnFingerprint(dataset: CovariateDataset, column: string, index: number): string {
  return datasetFingerprint({
    name: "__column__",
    source: "schema-v3 identity",
    columns: [column],
    rows: dataset.rows.map((row) => [row[index] ?? Number.NaN]),
    covariates: []
  });
}

function collectLookupBindings(
  graph: GraphModel,
  spec: SimulationSpec,
  datasetIdByName: Map<string, string>,
  resolvedDatasets: Map<string, CovariateDataset>,
  warnings: LegacyDataWarning[]
): LegacyLookupBinding[] {
  const out: LegacyLookupBinding[] = [];
  for (const edge of graph.edges) {
    const mechanism = normalizeEdgeMechanism(spec.edges[edge.id]);
    if (mechanism.kind !== "table_lookup") continue;
    const datasetName = legacyLookupDatasetName(edge.id, mechanism);
    const index = mechanism.dataColumn ?? 0;
    const dataset = resolvedDatasets.get(datasetName);
    const column = dataset?.columns[index] ?? `column ${index}`;
    if (dataset && !dataset.columns[index]) {
      warnings.push({
        code: "missing_dataset_column",
        nodeId: edge.target,
        edgeId: edge.id,
        dataset: datasetName,
        message: `Lookup ${edge.id} points outside dataset “${datasetName}”; numeric column ${index} was retained as a placeholder.`
      });
    }
    const datasetId = datasetIdByName.get(datasetName) ?? legacyDatasetId(datasetName);
    out.push({
      edge,
      mechanism,
      datasetName,
      datasetId,
      column,
      attachment: {
        id: `legacy-attachment:${edge.id}`,
        nodeId: edge.target,
        datasetId,
        column,
        legacyLookupEdgeId: edge.id
      }
    });
  }
  return out;
}

function warnAboutAmbiguousBindings(bindings: LegacyLookupBinding[], warnings: LegacyDataWarning[]): void {
  const byNode = groupBy(bindings, (binding) => binding.edge.target);
  for (const [nodeId, nodeBindings] of byNode) {
    if (nodeBindings.length < 2) continue;
    warnings.push({
      code: "ambiguous_lookup_bindings",
      nodeId,
      message: `Node ${nodeId} has ${nodeBindings.length} legacy lookup bindings. All became attachments; source migration follows the simulator's effective enabled-edge order.`
    });
  }
}

function buildEmpiricalBlocks(
  graph: GraphModel,
  spec: SimulationSpec,
  bindings: LegacyLookupBinding[],
  nodeMechanisms: Record<string, NodeMechanism>,
  datasets: Map<string, CovariateDataset>,
  warnings: LegacyDataWarning[]
): { blocks: Record<string, EmpiricalSourceBlock>; sourceByNode: Record<string, string> } {
  const selected = new Map<string, LegacyLookupBinding>();
  const bindingByEdgeId = new Map(bindings.map((binding) => [binding.edge.id, binding]));
  for (const binding of bindings) {
    if (binding.edge.kind !== "directed" || !binding.mechanism.enabled) continue;
    const mechanism = nodeMechanisms[binding.edge.target];
    if (mechanism?.interactions.length) {
      warnings.push({
        code: "lookup_interaction_equation",
        nodeId: binding.edge.target,
        edgeId: binding.edge.id,
        dataset: binding.datasetName,
        message: `Node ${binding.edge.target} has an enabled lookup plus interactions; v3 records an equation source to preserve its v2 structural behavior.`
      });
    }
  }
  const activeEdges = graph.edges.filter((edge) =>
    edge.kind === "directed" && normalizeEdgeMechanism(spec.edges[edge.id]).enabled);
  for (const node of graph.nodes) {
    if (nodeMechanisms[node.id]?.interactions.length) continue;
    const parentIds = activeEdges.filter((edge) => edge.target === node.id).map((edge) => edge.source);
    for (const parentId of parentIds) {
      // Match prepareDgp's legacy parallel-edge rule exactly: each parent occurrence resolves to the first
      // enabled edge with those endpoints, so a later parallel lookup may be an attachment but not a source.
      const effectiveEdge = activeEdges.find((edge) => edge.source === parentId && edge.target === node.id);
      const binding = effectiveEdge ? bindingByEdgeId.get(effectiveEdge.id) : undefined;
      if (binding) selected.set(node.id, binding);
    }
  }

  const families = groupBy([...selected.values()], (binding) => JSON.stringify([binding.edge.source, binding.datasetId]));
  const blocks: Record<string, EmpiricalSourceBlock> = {};
  const sourceByNode: Record<string, string> = {};
  for (const family of families.values()) {
    const first = family[0]!;
    const id = `legacy-empirical:${encodeURIComponent(first.edge.source)}:${encodeURIComponent(first.datasetId)}`;
    const block: EmpiricalSourceBlock = {
      id,
      datasetId: first.datasetId,
      sourceFingerprint: selectedColumnsFingerprint(datasets.get(first.datasetName), family),
      members: family.map((binding) => ({
        nodeId: binding.edge.target,
        column: binding.column,
        attachmentId: binding.attachment.id
      })),
      sampling: family.length > 1 ? "joint_rows" : "independent_rows",
      // Retain even for one-member migrated blocks so execution can consume the legacy row-source draw and
      // preserve its RNG stream. Native v3 one-member blocks need no latent source.
      sourceNodeId: first.edge.source
    };
    blocks[id] = block;
    for (const member of block.members) sourceByNode[member.nodeId] = id;
  }
  return { blocks, sourceByNode };
}

function selectedColumnsFingerprint(
  dataset: CovariateDataset | undefined,
  bindings: LegacyLookupBinding[]
): string | null {
  if (!dataset) return null;
  const columns = bindings.map((binding) => binding.column);
  const indices = columns.map((column) => dataset.columns.indexOf(column));
  if (indices.some((index) => index < 0)) return null;
  return datasetFingerprint({
    name: "__empirical_source__",
    source: "schema-v3 selected columns",
    columns,
    rows: dataset.rows.map((row) => indices.map((index) => row[index] ?? Number.NaN)),
    covariates: []
  });
}

function inferColumnDerivations(
  attachments: ColumnAttachment[],
  datasets: Map<string, CovariateDataset>,
  datasetIdByName: Map<string, string>
): ColumnDerivation[] {
  const nameByDatasetId = new Map([...datasetIdByName].map(([name, id]) => [id, name]));
  const firstAttachmentByNode = firstBy(attachments, (attachment) => attachment.nodeId);
  const out: ColumnDerivation[] = [];
  for (const attachment of attachments) {
    const candidates = [...firstAttachmentByNode.values()]
      .filter((source) => source.datasetId === attachment.datasetId && attachment.nodeId.startsWith(`${source.nodeId}_is_`))
      .sort((left, right) => right.nodeId.length - left.nodeId.length);
    const source = candidates[0];
    if (!source) continue;
    const datasetName = nameByDatasetId.get(attachment.datasetId);
    const dataset = datasetName ? datasets.get(datasetName) : undefined;
    if (!dataset) continue;
    const sourceIndex = dataset.columns.indexOf(source.column);
    const outputIndex = dataset.columns.indexOf(attachment.column);
    if (sourceIndex < 0 || outputIndex < 0) continue;
    const suffix = attachment.nodeId.slice(`${source.nodeId}_is_`.length);
    const level = suffix === "zero" ? 0 : Number(suffix);
    if (!Number.isFinite(level)) continue;
    const valid = dataset.rows.every((row) => (row[outputIndex] ?? Number.NaN) === (row[sourceIndex] === level ? 1 : 0));
    if (!valid) continue;
    out.push(suffix === "zero" ? {
      id: `legacy-derivation:${attachment.nodeId}`,
      kind: "point_mass_indicator",
      datasetId: attachment.datasetId,
      sourceNodeId: source.nodeId,
      sourceColumn: source.column,
      nodeId: attachment.nodeId,
      outputColumn: attachment.column,
      at: 0
    } : {
      id: `legacy-derivation:${attachment.nodeId}`,
      kind: "category_indicator",
      datasetId: attachment.datasetId,
      sourceNodeId: source.nodeId,
      sourceColumn: source.column,
      nodeId: attachment.nodeId,
      outputColumn: attachment.column,
      level
    });
  }
  return out;
}

function firstBy<T>(values: T[], key: (value: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const value of values) if (!out.has(key(value))) out.set(key(value), value);
  return out;
}

function groupBy<T>(values: T[], key: (value: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const value of values) {
    const id = key(value);
    const group = out.get(id) ?? [];
    group.push(value);
    out.set(id, group);
  }
  return out;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
