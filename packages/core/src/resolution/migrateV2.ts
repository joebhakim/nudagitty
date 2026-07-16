import type { CovariateDataset } from "../data/dataset";
import { copulaBlockStatuses } from "../copulaActivation";
import { DATASETS } from "../datasets";
import { drawnDataParents } from "../fit/dataBinding";
import { type DatasetAccess, datasetFingerprint } from "../fit/datasetAccess";
import { edgeKey, interceptKey, noiseKey } from "../fit/keys";
import {
  cloneGraph,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  normalizeSelectionCondition,
  normalizeVariableModel
} from "../graph";
import { imposedEffectEdge } from "../imposedEffect/query";
import type {
  EdgeMechanism,
  GraphDocument,
  GraphEdge,
  NodeDistribution,
  NodeMechanism
} from "../types";
import type {
  ColumnAttachment,
  ColumnDerivation,
  DatasetDescriptor,
  DgpConstraint,
  EmpiricalSourceBlock,
  FitSpec,
  GraphDocumentV3,
  MaterializedParameter,
  ParameterAuthority,
  ParameterIntent,
  ParameterRef,
  ResolutionStatus,
  ResolutionUnitMaterialization
} from "./schemaV3";
import { parameterRefKey } from "./schemaV3";

export type V2MigrationWarningCode =
  | "active_unowned_parameter"
  | "ambiguous_lookup_bindings"
  | "inert_or_conflicting_copula_source"
  | "legacy_materialization_without_fingerprint"
  | "lookup_interaction_equation"
  | "missing_dataset_asset"
  | "missing_dataset_column"
  | "orphan_fit_parameter"
  | "ownership_conflict"
  | "unresolved_imposed_effect"
  | "unsupported_pinned_parameter";

export interface V2MigrationWarning {
  code: V2MigrationWarningCode;
  message: string;
  nodeId?: string;
  edgeId?: string;
  blockId?: string;
  dataset?: string;
  parameter?: string;
}

export interface V2MigrationResult {
  document: GraphDocumentV3;
  warnings: V2MigrationWarning[];
}

interface LookupBinding {
  edge: GraphEdge;
  mechanism: EdgeMechanism;
  datasetName: string;
  datasetId: string;
  column: string;
  attachment: ColumnAttachment;
}

interface ParameterCandidate {
  ref: ParameterRef;
  value: number;
  nodeId: string;
  legacyKey?: string;
}

const FITTABLE_EDGE_KINDS = new Set<EdgeMechanism["kind"]>(["linear", "log_linear", "power_law"]);

/**
 * Deterministically reconstruct schema-v3 authoring intent from one schema-v2 document.
 *
 * This is a shadow migration: no current caller consumes its result, no solver runs, and the input document
 * is never mutated. Dataset access is explicit so tests and future hydration can freeze the migration's
 * external assets instead of depending on later registry changes.
 */
export function migrateGraphDocumentV2(
  input: GraphDocument,
  access: DatasetAccess = persistedDatasetAccess(input)
): V2MigrationResult {
  const warnings: V2MigrationWarning[] = [];
  const datasetNames = legacyDatasetNames(input);
  const resolvedDatasets = new Map<string, CovariateDataset>();
  const datasetIdByName = new Map<string, string>();
  const datasets: Record<string, DatasetDescriptor> = {};

  for (const name of datasetNames) {
    const resolved = access.resolve(name);
    if (resolved) resolvedDatasets.set(name, resolved.dataset);
    const id = legacyDatasetId(name);
    datasetIdByName.set(name, id);
    datasets[id] = describeDataset(input, name, resolved?.dataset ?? null, resolved?.fingerprint ?? null);
    if (!resolved) {
      warnings.push({
        code: "missing_dataset_asset",
        dataset: name,
        message: `Legacy dataset “${name}” is referenced but unavailable; its attachment and source intent were retained.`
      });
    }
  }

  const bindings = collectLookupBindings(input, datasetIdByName, resolvedDatasets, warnings);
  const attachments = bindings.map((binding) => binding.attachment);
  warnAboutAmbiguousBindings(bindings, warnings);

  const nodeMechanisms = Object.fromEntries(input.graph.nodes.map((node) => [
    node.id,
    normalizeNodeMechanism(input.simulation.nodes[node.id])
  ])) as Record<string, NodeMechanism>;

  const nodeSources: GraphDocumentV3["dgp"]["nodeSources"] = Object.fromEntries(
    input.graph.nodes.map((node) => [node.id, { kind: "equation" as const }])
  );
  const empiricalBlocks = buildEmpiricalBlocks(bindings, nodeMechanisms, nodeSources, warnings);
  applyCopulaSources(input, nodeSources, warnings);

  const nodeEquations = Object.fromEntries(input.graph.nodes.map((node) => [node.id, {
    nodeId: node.id,
    migrationTemplate: nodeMechanisms[node.id]!
  }]));
  const edgeEquations = Object.fromEntries(input.graph.edges.flatMap((edge) => {
    const mechanism = normalizeEdgeMechanism(input.simulation.edges[edge.id]);
    if (mechanism.kind === "table_lookup" || mechanism.kind === "copula_draw") return [];
    return [[edge.id, { edgeId: edge.id, migrationTemplate: mechanism }]];
  }));

  const parameterCandidates = collectParameterCandidates(input, nodeMechanisms);
  const pins = new Set(input.metadata.pins ?? []);
  const authored = new Set(input.metadata.authored ?? []);
  const fitConstruction = reconstructFits(input, bindings, parameterCandidates, pins, warnings);
  const constraintConstruction = reconstructConstraints(input, bindings, parameterCandidates, pins, warnings);
  const parameters = assignAuthorities(
    parameterCandidates,
    nodeSources,
    bindings,
    pins,
    authored,
    fitConstruction.fitIdByParameter,
    constraintConstruction.constraintIdByParameter,
    warnings
  );
  const materialization = materializeLegacyResolution(
    parameters,
    parameterCandidates,
    fitConstruction.fits,
    constraintConstruction.constraints,
    constraintConstruction.conflictedConstraintIds,
    datasets,
    warnings
  );

  const derivations = inferColumnDerivations(attachments, resolvedDatasets, datasetIdByName);
  const copulaBlocks = deepClone(input.simulation.copulaBlocks ?? []);

  return {
    document: {
      schemaVersion: 3,
      id: input.id,
      title: input.title,
      graph: cloneGraph(input.graph),
      data: { datasets, attachments, derivations },
      dgp: {
        nodeSources,
        nodeEquations,
        edgeEquations,
        empiricalBlocks,
        copulaBlocks,
        parameters,
        fits: fitConstruction.fits,
        constraints: constraintConstruction.constraints
      },
      scenario: {
        seed: input.simulation.seed ?? 1,
        overrides: { ...(input.simulation.overrides ?? {}) },
        selections: Object.fromEntries(Object.entries(input.simulation.selections ?? {}).map(
          ([nodeId, condition]) => [nodeId, normalizeSelectionCondition(condition)]
        )),
        nodeViews: Object.fromEntries(input.graph.nodes.map((node) => [
          node.id,
          { ...normalizeVariableModel(node.variable).simulation }
        ]))
      },
      materialization,
      metadata: {
        longitudinal: deepClone(input.metadata.longitudinal),
        sources: deepClone(input.metadata.sources)
      },
      updatedAt: input.updatedAt
    },
    warnings
  };
}

/** The deterministic persisted-data boundary; callers may explicitly supply session assets when desired. */
function persistedDatasetAccess(document: GraphDocument): DatasetAccess {
  const cache = new Map<string, { dataset: CovariateDataset; fingerprint: string } | null>();
  return {
    resolve(name) {
      if (!name) return null;
      if (cache.has(name)) return cache.get(name) ?? null;
      const dataset = document.simulation.datasets?.[name] ?? DATASETS[name];
      const resolved = dataset ? { dataset, fingerprint: datasetFingerprint(dataset) } : null;
      cache.set(name, resolved);
      return resolved;
    }
  };
}

function legacyDatasetNames(document: GraphDocument): string[] {
  const names = new Set<string>();
  for (const edge of document.graph.edges) {
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    if (mechanism.kind === "table_lookup") names.add(legacyLookupDatasetName(edge.id, mechanism));
  }
  for (const name of Object.keys(document.simulation.datasets ?? {})) names.add(name);
  return [...names].sort();
}

function legacyDatasetId(name: string): string {
  return `legacy-dataset:${encodeURIComponent(name)}`;
}

function legacyLookupDatasetName(edgeId: string, mechanism: EdgeMechanism): string {
  return mechanism.dataset ?? `missing-dataset-for:${edgeId}`;
}

function describeDataset(
  document: GraphDocument,
  name: string,
  dataset: CovariateDataset | null,
  fingerprint: string | null
): DatasetDescriptor {
  const carried = Object.hasOwn(document.simulation.datasets ?? {}, name);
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
    // There is no legacy row-id column, so the only recoverable row-order identity is the ordered row
    // content itself. Fit signatures below still use only selected column fingerprints, meaning an unrelated
    // added column does not invalidate a fit.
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
  document: GraphDocument,
  datasetIdByName: Map<string, string>,
  resolvedDatasets: Map<string, CovariateDataset>,
  warnings: V2MigrationWarning[]
): LookupBinding[] {
  const out: LookupBinding[] = [];
  for (const edge of document.graph.edges) {
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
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

function warnAboutAmbiguousBindings(bindings: LookupBinding[], warnings: V2MigrationWarning[]): void {
  const byNode = groupBy(bindings, (binding) => binding.edge.target);
  for (const [nodeId, nodeBindings] of byNode) {
    if (nodeBindings.length < 2) continue;
    warnings.push({
      code: "ambiguous_lookup_bindings",
      nodeId,
      message: `Node ${nodeId} has ${nodeBindings.length} legacy lookup bindings. All became attachments; source migration follows the last enabled lookup, matching simulation v2.`
    });
  }
}

function buildEmpiricalBlocks(
  bindings: LookupBinding[],
  nodeMechanisms: Record<string, NodeMechanism>,
  nodeSources: GraphDocumentV3["dgp"]["nodeSources"],
  warnings: V2MigrationWarning[]
): Record<string, EmpiricalSourceBlock> {
  const selected = new Map<string, LookupBinding>();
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
      continue;
    }
    selected.set(binding.edge.target, binding);
  }

  const families = groupBy([...selected.values()], (binding) => JSON.stringify([binding.edge.source, binding.datasetId]));
  const out: Record<string, EmpiricalSourceBlock> = {};
  for (const family of families.values()) {
    const first = family[0]!;
    const id = `legacy-empirical:${encodeURIComponent(first.edge.source)}:${encodeURIComponent(first.datasetId)}`;
    const block: EmpiricalSourceBlock = {
      id,
      datasetId: first.datasetId,
      members: family.map((binding) => ({
        nodeId: binding.edge.target,
        column: binding.column,
        attachmentId: binding.attachment.id
      })),
      sampling: family.length > 1 ? "joint_rows" : "independent_rows",
      ...(family.length > 1 ? { sourceNodeId: first.edge.source } : {})
    };
    out[id] = block;
    for (const member of block.members) nodeSources[member.nodeId] = { kind: "empirical", blockId: id };
  }
  return out;
}

function applyCopulaSources(
  document: GraphDocument,
  nodeSources: GraphDocumentV3["dgp"]["nodeSources"],
  warnings: V2MigrationWarning[]
): void {
  const membership = new Map<string, string[]>();
  for (const status of copulaBlockStatuses(document.graph, document.simulation)) {
    if (status.active) continue;
    warnings.push({
      code: "inert_or_conflicting_copula_source",
      blockId: status.block.id,
      message: status.degenerate
        ? `Copula block ${status.block.id} has fewer than two members; its source intent is retained but unresolved.`
        : `Copula block ${status.block.id} is inert in v2 because ${status.parented.join(", ")} acquired structural parents; its source intent is retained for v3 validation.`
    });
  }
  for (const block of document.simulation.copulaBlocks ?? []) {
    for (const nodeId of block.nodes) {
      if (!nodeSources[nodeId]) {
        warnings.push({
          code: "inert_or_conflicting_copula_source",
          blockId: block.id,
          nodeId,
          message: `Copula block ${block.id} names missing graph node ${nodeId}; the block is retained for v3 validation.`
        });
      }
      const existing = membership.get(nodeId) ?? [];
      existing.push(block.id);
      membership.set(nodeId, existing);
    }
  }
  for (const [nodeId, blocks] of membership) {
    if (!nodeSources[nodeId]) continue;
    if (blocks.length > 1 || nodeSources[nodeId]!.kind !== "equation") {
      warnings.push({
        code: "inert_or_conflicting_copula_source",
        blockId: blocks[0],
        nodeId,
        message: `Node ${nodeId} belongs to ${blocks.length > 1 ? "multiple copula blocks" : "both a copula and empirical source"}; the first copula membership is retained for v3 validation.`
      });
    }
    nodeSources[nodeId] = { kind: "copula", blockId: blocks[0]! };
  }
}

function collectParameterCandidates(
  document: GraphDocument,
  nodeMechanisms: Record<string, NodeMechanism>
): ParameterCandidate[] {
  const out: ParameterCandidate[] = [];
  for (const node of document.graph.nodes) {
    const mechanism = nodeMechanisms[node.id]!;
    out.push({
      ref: { kind: "node_intercept", nodeId: node.id },
      value: mechanism.intercept,
      nodeId: node.id,
      legacyKey: interceptKey(node.id)
    });
    for (const [parameter, value] of ownableNoiseValues(mechanism.noise)) {
      out.push({
        ref: { kind: "node_noise", nodeId: node.id, parameter },
        value,
        nodeId: node.id,
        legacyKey: noiseKey(node.id)
      });
    }
    if (mechanism.gate) {
      out.push({ ref: { kind: "gate_intercept", nodeId: node.id }, value: mechanism.gate.intercept, nodeId: node.id });
      for (const [sourceId, value] of Object.entries(mechanism.gate.coefficients)) {
        const edge = document.graph.edges.find((candidate) =>
          candidate.kind === "directed" && candidate.source === sourceId && candidate.target === node.id);
        out.push({
          ref: { kind: "gate_coefficient", nodeId: node.id, sourceId },
          value,
          nodeId: node.id,
          ...(edge ? { legacyKey: edgeKey(edge.id) } : {})
        });
      }
    }
    for (const interaction of mechanism.interactions) {
      out.push({
        ref: { kind: "interaction_coefficient", nodeId: node.id, interactionId: interaction.id },
        value: interaction.coefficient,
        nodeId: node.id
      });
    }
  }
  for (const edge of document.graph.edges) {
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    if (!FITTABLE_EDGE_KINDS.has(mechanism.kind)) continue;
    out.push({
      ref: { kind: "edge_coefficient", edgeId: edge.id },
      value: mechanism.coefficient,
      nodeId: edge.target,
      legacyKey: edgeKey(edge.id)
    });
  }
  return out;
}

function ownableNoiseValues(noise: NodeDistribution): Array<["sd" | "shape" | "scale", number]> {
  if (noise.kind === "normal") return [["sd", noise.sd]];
  if (noise.kind === "gamma") return [["shape", noise.shape], ["scale", noise.scale]];
  return [];
}

function reconstructFits(
  document: GraphDocument,
  bindings: LookupBinding[],
  candidates: ParameterCandidate[],
  pins: Set<string>,
  warnings: V2MigrationWarning[]
): { fits: FitSpec[]; fitIdByParameter: Map<string, string> } {
  const byLegacyKey = new Map<string, ParameterCandidate[]>();
  for (const candidate of candidates) {
    if (!candidate.legacyKey) continue;
    const values = byLegacyKey.get(candidate.legacyKey) ?? [];
    values.push(candidate);
    byLegacyKey.set(candidate.legacyKey, values);
  }
  const candidatePinsByNode = new Map<string, ParameterCandidate[]>();
  for (const pin of pins) {
    const found = byLegacyKey.get(pin) ?? [];
    if (!found.length) {
      warnings.push({
        code: pin.startsWith("e:") ? "unsupported_pinned_parameter" : "orphan_fit_parameter",
        parameter: pin,
        message: `Legacy pin ${pin} does not address a solver-owned v3 scalar and could not become a fit output.`
      });
      continue;
    }
    for (const candidate of found) {
      const entries = candidatePinsByNode.get(candidate.nodeId) ?? [];
      entries.push(candidate);
      candidatePinsByNode.set(candidate.nodeId, entries);
    }
  }

  const bindingByNode = firstBy(bindings, (binding) => binding.edge.target);
  const fitIdByParameter = new Map<string, string>();
  const fits: FitSpec[] = [];
  for (const [nodeId, nodeCandidates] of candidatePinsByNode) {
    const binding = bindingByNode.get(nodeId);
    if (!binding) {
      warnings.push({
        code: "orphan_fit_parameter",
        nodeId,
        message: `Legacy fitted parameters for ${nodeId} have no observed outcome attachment; their recipe is retained as unresolved.`
      });
    }
    const fitId = `legacy-fit:${encodeURIComponent(nodeId)}`;
    const refs = dedupeRefs(nodeCandidates.map((candidate) => candidate.ref));
    const node = document.graph.nodes.find((candidate) => candidate.id === nodeId);
    const mechanism = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
    const drawn = drawnDataParents(document, nodeId);
    const predictorNodeIds = new Set(drawn.map((edge) => edge.source));
    for (const interaction of mechanism.interactions) {
      if (interaction.kind === "product") {
        predictorNodeIds.add(interaction.left);
        predictorNodeIds.add(interaction.right);
      } else {
        predictorNodeIds.add(interaction.source);
        predictorNodeIds.add(interaction.gate);
      }
    }
    const predictors = [...predictorNodeIds].flatMap((sourceId) => {
      const parentBinding = bindingByNode.get(sourceId);
      return parentBinding ? [parentBinding.column] : [];
    });

    // A semicontinuous legacy fit also solves its extensive-margin intercept and pinned parent slopes.
    if (node && normalizeVariableModel(node.variable).valueType === "semicontinuous" && refs.length) {
      const gateIntercept: ParameterRef = { kind: "gate_intercept", nodeId };
      if (mechanism.gate) refs.push(gateIntercept);
      for (const edge of drawn) {
        if (!pins.has(edgeKey(edge.id)) || !mechanism.gate || !Object.hasOwn(mechanism.gate.coefficients, edge.source)) continue;
        refs.push({ kind: "gate_coefficient", nodeId, sourceId: edge.source });
      }
    }
    const uniqueRefs = dedupeRefs(refs);
    for (const ref of uniqueRefs) fitIdByParameter.set(parameterRefKey(ref), fitId);
    fits.push({
      id: fitId,
      nodeId,
      datasetId: binding?.datasetId ?? "",
      outcome: binding?.column ?? "",
      predictors: [...new Set(predictors)],
      parameters: uniqueRefs,
      family: `${node ? normalizeVariableModel(node.variable).valueType : "unknown"}:${mechanism.combiner}`,
      policy: {
        intercept: pins.has(interceptKey(nodeId)),
        noise: pins.has(noiseKey(nodeId)),
        gate: Boolean(node && normalizeVariableModel(node.variable).valueType === "semicontinuous" && uniqueRefs.length)
      }
    });
  }
  return { fits, fitIdByParameter };
}

function reconstructConstraints(
  document: GraphDocument,
  bindings: LookupBinding[],
  candidates: ParameterCandidate[],
  pins: Set<string>,
  warnings: V2MigrationWarning[]
): {
  constraints: DgpConstraint[];
  constraintIdByParameter: Map<string, string>;
  conflictedConstraintIds: Set<string>;
} {
  const imposed = document.metadata.imposedEffect;
  if (!imposed) return { constraints: [], constraintIdByParameter: new Map(), conflictedConstraintIds: new Set() };
  const id = "legacy-constraint:imposed-effect";
  const resolved = imposedEffectEdge(document);
  if (!resolved) {
    warnings.push({
      code: "unresolved_imposed_effect",
      message: "Legacy imposed-effect metadata does not resolve to a directed exposure→outcome edge; the constraint remains unresolved."
    });
    return {
      constraints: [{
        id,
        kind: "imposed_effect",
        exposure: imposed.exposure ?? "",
        outcome: imposed.outcome ?? "",
        target: imposed.target,
        ...(imposed.extensiveShare !== undefined ? { extensiveShare: imposed.extensiveShare } : {}),
        parameters: []
      }],
      constraintIdByParameter: new Map(),
      conflictedConstraintIds: new Set()
    };
  }

  const effectCandidate = candidates.find((candidate) =>
    candidate.ref.kind === "edge_coefficient" && candidate.ref.edgeId === resolved.edgeId);
  const parameters: ParameterRef[] = effectCandidate ? [effectCandidate.ref] : [];
  if (!effectCandidate) {
    warnings.push({
      code: "unresolved_imposed_effect",
      edgeId: resolved.edgeId,
      message: `Imposed effect edge ${resolved.edgeId} has no solver-owned coefficient slot in its legacy mechanism form.`
    });
  }
  const gateCandidate = candidates.find((candidate) => candidate.ref.kind === "gate_coefficient" &&
    candidate.ref.nodeId === resolved.outcome && candidate.ref.sourceId === resolved.exposure);
  if (effectCandidate && gateCandidate) parameters.push(gateCandidate.ref);
  const outcomeNode = document.graph.nodes.find((node) => node.id === resolved.outcome);
  const outcomeMechanism = normalizeNodeMechanism(document.simulation.nodes[resolved.outcome]);
  const requiresData = Boolean(outcomeNode && (
    normalizeVariableModel(outcomeNode.variable).valueType === "positive" ||
    normalizeVariableModel(outcomeNode.variable).valueType === "semicontinuous" ||
    outcomeMechanism.interactions.length > 0
  ));
  const dependencyBinding = requiresData
    ? bindings.find((binding) => binding.edge.target === resolved.outcome)
    : undefined;
  if (requiresData && !dependencyBinding) {
    warnings.push({
      code: "unresolved_imposed_effect",
      nodeId: resolved.outcome,
      message: `Imposed effect for ${resolved.outcome} requires an observed covariate distribution, but v2 has no outcome attachment.`
    });
  }
  const conflict = pins.has(edgeKey(resolved.edgeId));
  if (conflict) {
    warnings.push({
      code: "ownership_conflict",
      edgeId: resolved.edgeId,
      parameter: edgeKey(resolved.edgeId),
      message: `Legacy imposed effect and fit both claim ${resolved.edgeId}; fitted authority is retained to match v2 and the constraint is marked failed.`
    });
  }
  const constraintIdByParameter = new Map<string, string>();
  if (!conflict) for (const ref of parameters) constraintIdByParameter.set(parameterRefKey(ref), id);
  return {
    constraints: [{
      id,
      kind: "imposed_effect",
      exposure: resolved.exposure,
      outcome: resolved.outcome,
      target: imposed.target,
      ...(imposed.extensiveShare !== undefined ? { extensiveShare: imposed.extensiveShare } : {}),
      ...(requiresData ? { datasetId: dependencyBinding?.datasetId ?? "" } : {}),
      parameters
    }],
    constraintIdByParameter,
    conflictedConstraintIds: new Set(conflict ? [id] : [])
  };
}

function assignAuthorities(
  candidates: ParameterCandidate[],
  nodeSources: GraphDocumentV3["dgp"]["nodeSources"],
  bindings: LookupBinding[],
  pins: Set<string>,
  authored: Set<string>,
  fitIdByParameter: Map<string, string>,
  constraintIdByParameter: Map<string, string>,
  warnings: V2MigrationWarning[]
): ParameterIntent[] {
  const attachedNodes = new Set(bindings.map((binding) => binding.edge.target));
  const warnedNodes = new Set<string>();
  return candidates.map((candidate) => {
    const key = parameterRefKey(candidate.ref);
    const fitId = fitIdByParameter.get(key);
    const constraintId = constraintIdByParameter.get(key);
    let authority: ParameterAuthority;
    if (fitId) authority = { kind: "fitted", fitId };
    else if (constraintId) authority = { kind: "derived", constraintId };
    else if (candidate.legacyKey && authored.has(candidate.legacyKey)) authority = { kind: "authored", value: candidate.value };
    else if (candidate.ref.kind === "interaction_coefficient" && nodeSources[candidate.nodeId]?.kind === "equation") {
      authority = { kind: "authored", value: candidate.value };
    } else if (nodeSources[candidate.nodeId]?.kind !== "equation") authority = { kind: "unset" };
    else {
      authority = { kind: "authored", value: candidate.value };
      if (attachedNodes.has(candidate.nodeId) && !warnedNodes.has(candidate.nodeId)) {
        warnedNodes.add(candidate.nodeId);
        warnings.push({
          code: "active_unowned_parameter",
          nodeId: candidate.nodeId,
          message: `Equation source ${candidate.nodeId} has active v2 values outside pins/authored; migration made them explicit authored values.`
        });
      }
    }
    // A malformed pin which could not join a recipe must not masquerade as authored merely because active.
    if (candidate.legacyKey && pins.has(candidate.legacyKey) && !fitId) authority = { kind: "unset" };
    return { ref: candidate.ref, authority };
  });
}

function materializeLegacyResolution(
  parameters: ParameterIntent[],
  candidates: ParameterCandidate[],
  fits: FitSpec[],
  constraints: DgpConstraint[],
  conflictedConstraintIds: Set<string>,
  datasets: Record<string, DatasetDescriptor>,
  warnings: V2MigrationWarning[]
): GraphDocumentV3["materialization"] {
  const valueByKey = new Map(candidates.map((candidate) => [parameterRefKey(candidate.ref), candidate.value]));
  const intentByKey = new Map(parameters.map((parameter) => [parameterRefKey(parameter.ref), parameter]));
  const fitUnits: Record<string, ResolutionUnitMaterialization> = {};
  const constraintUnits: Record<string, ResolutionUnitMaterialization> = {};
  const signatureByFit = new Map<string, string>();
  const signatureByConstraint = new Map<string, string>();
  let overall: ResolutionStatus = "current";

  for (const fit of fits) {
    const descriptor = datasets[fit.datasetId];
    const fingerprint = descriptor?.fingerprint ?? null;
    const selectedColumns = [...new Set([fit.outcome, ...fit.predictors].filter(Boolean))];
    const selectedIdentities = selectedColumns.map((column) => [column, descriptor?.columnFingerprints[column] ?? null] as const);
    const authoredInputs = candidates
      .filter((candidate) => candidate.nodeId === fit.nodeId && intentByKey.get(parameterRefKey(candidate.ref))?.authority.kind === "authored")
      .map((candidate) => [parameterRefKey(candidate.ref), candidate.value] as const);
    const missingSelectedIdentity = selectedIdentities.some(([, identity]) => !identity);
    const signature = fingerprint
      ? `legacy-fit|${JSON.stringify(fit)}|inputs:${JSON.stringify(authoredInputs)}|columns:${JSON.stringify(selectedIdentities)}`
      : `legacy-fit|${JSON.stringify(fit)}|unfingerprinted`;
    const status: ResolutionStatus = !fingerprint ? "detached" : missingSelectedIdentity ? "unresolved" : "current";
    fitUnits[fit.id] = {
      status,
      dependencySignature: signature,
      ...(!fingerprint ? { diagnostic: "The v2 source dataset was unavailable, so this saved fit cannot be verified or recomputed." } : {}),
      ...(fingerprint && missingSelectedIdentity ? { diagnostic: "At least one fitted outcome or predictor column is absent from the recovered dataset." } : {})
    };
    signatureByFit.set(fit.id, signature);
    overall = worseStatus(overall, status);
    if (!fingerprint) {
      warnings.push({
        code: "legacy_materialization_without_fingerprint",
        nodeId: fit.nodeId,
        dataset: descriptor?.legacyName,
        message: `Saved fit ${fit.id} has concrete v2 values but no recoverable dataset fingerprint; it was marked detached.`
      });
    }
  }

  for (const constraint of constraints) {
    const conflicted = conflictedConstraintIds.has(constraint.id);
    const ownedKeys = new Set(constraint.parameters.map(parameterRefKey));
    const inputValues = constraint.kind === "imposed_effect"
      ? candidates
        .filter((candidate) => candidate.nodeId === constraint.outcome && !ownedKeys.has(parameterRefKey(candidate.ref)))
        .map((candidate) => [parameterRefKey(candidate.ref), candidate.value] as const)
      : [];
    const descriptor = constraint.kind === "imposed_effect" && constraint.datasetId !== undefined
      ? datasets[constraint.datasetId]
      : undefined;
    const missingDependency = constraint.kind === "imposed_effect" && constraint.datasetId !== undefined && !descriptor?.fingerprint;
    const signature = `legacy-constraint|${JSON.stringify(constraint)}|inputs:${JSON.stringify(inputValues)}|dataset:${descriptor?.fingerprint ?? (constraint.kind === "imposed_effect" && constraint.datasetId !== undefined ? "unfingerprinted" : "none")}`;
    const status: ResolutionStatus = conflicted
      ? "failed"
      : !constraint.parameters.length
        ? "unresolved"
        : missingDependency
          ? "detached"
          : "current";
    constraintUnits[constraint.id] = {
      status,
      dependencySignature: signature,
      ...(conflicted ? { diagnostic: "The legacy fit and imposed effect both own the same parameter." } : {}),
      ...(!conflicted && !constraint.parameters.length ? { diagnostic: "The imposed effect has no resolvable structural edge." } : {}),
      ...(!conflicted && constraint.parameters.length && missingDependency
        ? { diagnostic: "The observed distribution required by this saved constraint is unavailable." }
        : {})
    };
    signatureByConstraint.set(constraint.id, signature);
    overall = worseStatus(overall, status);
    if (missingDependency) {
      warnings.push({
        code: "legacy_materialization_without_fingerprint",
        nodeId: constraint.kind === "imposed_effect" ? constraint.outcome : undefined,
        dataset: descriptor?.legacyName,
        message: `Saved constraint ${constraint.id} has concrete v2 values but no recoverable dependency fingerprint; it was marked detached.`
      });
    }
  }

  const materialized: MaterializedParameter[] = [];
  for (const parameter of parameters) {
    if (parameter.authority.kind !== "fitted" && parameter.authority.kind !== "derived") continue;
    const value = valueByKey.get(parameterRefKey(parameter.ref));
    if (value === undefined || !Number.isFinite(value)) {
      overall = worseStatus(overall, "unresolved");
      continue;
    }
    materialized.push({
      ref: parameter.ref,
      value,
      dependencySignature: parameter.authority.kind === "fitted"
        ? signatureByFit.get(parameter.authority.fitId) ?? `legacy-fit|${parameter.authority.fitId}|unresolved`
        : signatureByConstraint.get(parameter.authority.constraintId) ?? `legacy-constraint|${parameter.authority.constraintId}|unresolved`
    });
  }
  return { status: overall, parameters: materialized, fits: fitUnits, constraints: constraintUnits };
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

function dedupeRefs(refs: ParameterRef[]): ParameterRef[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = parameterRefKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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

function worseStatus(left: ResolutionStatus, right: ResolutionStatus): ResolutionStatus {
  const rank: Record<ResolutionStatus, number> = { current: 0, detached: 1, stale: 2, unresolved: 3, failed: 4 };
  return rank[right] > rank[left] ? right : left;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
