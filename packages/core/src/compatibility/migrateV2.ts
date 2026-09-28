import type { CovariateDataset } from "../data/dataset";
import { datasetFingerprint, type DatasetAccess } from "../data/identity";
import { DATASETS } from "../data/registry";
import { edgeKey, interceptKey, noiseKey } from "../fit/keys";
import {
  cloneGraph,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  normalizeSelectionCondition,
  normalizeVariableModel
} from "../graph/index";
import { imposedEffectEdge } from "../imposedEffect/query";
import { analysisIntentFromLegacyGraph, stripLegacyAnalysisRoles } from "../model/analysisPlan";
import { copulaBlockStatuses } from "../model/sources/copulaPolicy";
import type {
  DatasetDescriptor,
  DgpConstraint,
  EdgeRealizationIntent,
  EquationFitFamily,
  EquationFitSpec,
  FitSpec,
  MaterializedArtifact,
  MaterializedParameter,
  ModelDocument,
  ParameterAuthority,
  ParameterIntent,
  ParameterRef,
  ResolutionStatus,
  ResolutionUnitMaterialization
} from "../model/types";
import { parameterRefKey } from "../model/types";
import { constraintDependencySignature, fitDependencySignature } from "../resolution/dependencies";
import type { EdgeMechanism, NodeDistribution, NodeMechanism, NodeResponseLaw } from "../simulation/types";
import type { LegacyGraphDocument } from "./types";
import { projectLegacyData, type LegacyLookupBinding } from "./dataProjection";

export type V2MigrationWarningCode =
  | "active_unowned_parameter"
  | "ambiguous_lookup_bindings"
  | "inert_or_conflicting_copula_source"
  | "legacy_materialization_without_fingerprint"
  | "legacy_fitted_copula_frozen"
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
  document: ModelDocument;
  warnings: V2MigrationWarning[];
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
  input: LegacyGraphDocument,
  access: DatasetAccess = persistedDatasetAccess(input)
): V2MigrationResult {
  const projectedData = projectLegacyData(input.graph, input.simulation, access);
  const warnings: V2MigrationWarning[] = [...projectedData.warnings];
  const { bindings, empiricalBlocks } = projectedData;
  const { datasets } = projectedData.data;

  const nodeMechanisms = Object.fromEntries(input.graph.nodes.map((node) => [
    node.id,
    normalizeNodeMechanism(input.simulation.nodes[node.id])
  ])) as Record<string, NodeMechanism>;

  const nodeSources: ModelDocument["dgp"]["nodeSources"] = Object.fromEntries(
    input.graph.nodes.map((node) => [node.id, { kind: "equation" as const }])
  );
  for (const [nodeId, blockId] of Object.entries(projectedData.empiricalSourceByNode)) {
    nodeSources[nodeId] = { kind: "empirical", blockId };
  }
  applyCopulaSources(input, nodeSources, warnings);

  const nodeEquations = Object.fromEntries(input.graph.nodes.map((node) => [node.id, {
    nodeId: node.id,
    template: nodeMechanisms[node.id]!
  }]));
  const copulaConstruction = reconstructCopulaIntents(input, datasets, warnings);
  const edgeRealizations = reconstructEdgeRealizations(input, bindings, nodeSources, empiricalBlocks);

  const parameterCandidates = collectParameterCandidates(input, nodeMechanisms, edgeRealizations);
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
  const document: ModelDocument = {
      schemaVersion: 3,
      id: input.id,
      title: input.title,
      graph: stripLegacyAnalysisRoles(cloneGraph(input.graph)),
      data: projectedData.data,
      dgp: {
        nodeSources,
        nodeEquations,
        edgeRealizations,
        empiricalBlocks,
        copulaBlocks: copulaConstruction.blocks,
        parameters,
        fits: [...fitConstruction.fits, ...copulaConstruction.fits],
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
      analysis: analysisIntentFromLegacyGraph(input.graph),
      materialization: { status: "current", parameters: [], artifacts: [], fits: {}, constraints: {} },
      metadata: {
        longitudinal: deepClone(input.metadata.longitudinal),
        sources: deepClone(input.metadata.sources),
        causal: deepClone(input.metadata.causal)
      },
      updatedAt: input.updatedAt
  };
  document.materialization = materializeLegacyResolution(
    document,
    parameterCandidates,
    constraintConstruction.conflictedConstraintIds,
    copulaConstruction.artifacts,
    warnings
  );
  return { document, warnings };
}

/** The deterministic persisted-data boundary; callers may explicitly supply session assets when desired. */
function persistedDatasetAccess(document: LegacyGraphDocument): DatasetAccess {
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

interface LegacyCopulaArtifact {
  fitId: string;
  block: import("../stats/copula/types").CopulaBlock;
}

function reconstructCopulaIntents(
  document: LegacyGraphDocument,
  datasets: Record<string, DatasetDescriptor>,
  warnings: V2MigrationWarning[]
): {
  blocks: ModelDocument["dgp"]["copulaBlocks"];
  fits: FitSpec[];
  artifacts: LegacyCopulaArtifact[];
} {
  const fits: FitSpec[] = [];
  const artifacts: LegacyCopulaArtifact[] = [];
  const blocks = (document.simulation.copulaBlocks ?? []).map((source) => {
    const block = deepClone(source);
    if (block.provenance?.kind !== "fitted") {
      return { id: block.id, nodes: [...block.nodes], ...(block.source ? { source: block.source } : {}), authority: { kind: "authored" as const, value: block } };
    }
    const fittedDataset = block.provenance.dataset;
    const fitId = `legacy-fit:copula:${encodeURIComponent(block.id)}`;
    const datasetId = Object.values(datasets).find((descriptor) =>
      (descriptor.legacyName ?? descriptor.name) === fittedDataset)?.id;
    fits.push({
      kind: "legacy_frozen",
      id: fitId,
      artifact: { kind: "copula_block", blockId: block.id },
      ...(datasetId ? { datasetId } : {}),
      reason: "Schema v2 retained the fitted copula and dataset name, but not its member-to-column recipe."
    });
    artifacts.push({ fitId, block });
    warnings.push({
      code: "legacy_fitted_copula_frozen",
      blockId: block.id,
      dataset: fittedDataset,
      message: `Fitted copula ${block.id} was retained as an executable detached snapshot because v2 did not persist its column mapping.`
    });
    return {
      id: block.id,
      nodes: [...block.nodes],
      ...(block.source ? { source: block.source } : {}),
      authority: { kind: "fitted" as const, fitId }
    };
  });
  return { blocks, fits, artifacts };
}

function reconstructEdgeRealizations(
  document: LegacyGraphDocument,
  bindings: LegacyLookupBinding[],
  nodeSources: ModelDocument["dgp"]["nodeSources"],
  empiricalBlocks: ModelDocument["dgp"]["empiricalBlocks"]
): Record<string, EdgeRealizationIntent> {
  const bindingByEdge = new Map(bindings.map((binding) => [binding.edge.id, binding]));
  const copulaBlocks = document.simulation.copulaBlocks ?? [];
  return Object.fromEntries(document.graph.edges.map((edge): [string, EdgeRealizationIntent] => {
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    if (edge.kind !== "directed") {
      return [edge.id, { kind: "legacy_noop", edgeId: edge.id, reason: "non_directed" }];
    }
    const empiricalSource = nodeSources[edge.target];
    const empiricalBlock = empiricalSource?.kind === "empirical"
      ? empiricalBlocks[empiricalSource.blockId]
      : undefined;
    if (empiricalBlock?.sourceNodeId === edge.source &&
      empiricalBlock.members.some((member) => member.nodeId === edge.target)) {
      return [edge.id, {
        kind: "source_relation",
        edgeId: edge.id,
        blockKind: "empirical",
        blockId: empiricalBlock.id
      }];
    }
    const copula = copulaBlocks.find((block) =>
      block.source === edge.source && block.nodes.includes(edge.target));
    if (copula) {
      return [edge.id, { kind: "source_relation", edgeId: edge.id, blockKind: "copula", blockId: copula.id }];
    }
    if (mechanism.kind === "table_lookup") {
      const binding = bindingByEdge.get(edge.id);
      const interactions = normalizeNodeMechanism(document.simulation.nodes[edge.target]).interactions;
      if (mechanism.enabled && binding && interactions.length > 0) {
        return [edge.id, {
          kind: "legacy_observed_term",
          edgeId: edge.id,
          attachmentId: binding.attachment.id
        }];
      }
      return [edge.id, {
        kind: "legacy_noop",
        edgeId: edge.id,
        reason: mechanism.enabled ? "attachment_only" : "disabled"
      }];
    }
    if (mechanism.kind === "copula_draw") {
      return [edge.id, { kind: "legacy_noop", edgeId: edge.id, reason: "attachment_only" }];
    }
    if (!mechanism.enabled) {
      const assertion = document.metadata?.causal?.edgeAssertions?.[edge.id];
      return assertion
        ? [edge.id, { kind: "structural_only", edgeId: edge.id }]
        : [edge.id, { kind: "legacy_noop", edgeId: edge.id, reason: "disabled" }];
    }
    return [edge.id, { kind: "equation", edgeId: edge.id, template: { ...mechanism, enabled: true } }];
  }));
}

function applyCopulaSources(
  document: LegacyGraphDocument,
  nodeSources: ModelDocument["dgp"]["nodeSources"],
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
  document: LegacyGraphDocument,
  nodeMechanisms: Record<string, NodeMechanism>,
  edgeRealizations: Record<string, EdgeRealizationIntent>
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
        ref: { kind: "node_response", nodeId: node.id, parameter: parameter === "scale" ? "multiplierScale" : parameter },
        value,
        nodeId: node.id,
        legacyKey: noiseKey(node.id)
      });
    }
    const existingResponseParameters = new Set(out.filter((candidate) => candidate.nodeId === node.id && candidate.ref.kind === "node_response")
      .map((candidate) => candidate.ref.kind === "node_response" ? candidate.ref.parameter : ""));
    for (const [parameter, value] of ownableLawValues(mechanism.response)) {
      if (existingResponseParameters.has(parameter)) continue;
      out.push({ ref: { kind: "node_response", nodeId: node.id, parameter }, value, nodeId: node.id, legacyKey: noiseKey(node.id) });
    }
    const gate = mechanism.response?.kind === "two_part" ? mechanism.response.gate : mechanism.gate;
    if (gate) {
      out.push({ ref: { kind: "gate_intercept", nodeId: node.id }, value: gate.intercept, nodeId: node.id });
      for (const [sourceId, value] of Object.entries(gate.coefficients)) {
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
    if (edgeRealizations[edge.id]?.kind !== "equation") continue;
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

function ownableLawValues(law: NodeResponseLaw | undefined): Array<[Extract<ParameterRef, { kind: "node_response" }>["parameter"], number]> {
  if (!law) return [];
  if (law.kind === "normal") return [["sd", law.sd]];
  if (law.kind === "student_t") return [["scale", law.scale], ["df", law.df]];
  if (law.kind === "laplace") return [["scale", law.scale]];
  if (law.kind === "uniform") return [["halfWidth", law.halfWidth]];
  if (law.kind === "lognormal") return [["logSd", law.logSd]];
  if (law.kind === "gamma") return [["shape", law.shape]];
  if (law.kind === "softplus_normal" || law.kind === "logistic_normal") return [["latentSd", law.latentSd]];
  if (law.kind === "beta") return [["precision", law.precision]];
  if (law.kind === "two_part") return law.amount.kind === "lognormal"
    ? [["logSd", law.amount.logSd]]
    : [["shape", law.amount.shape], ["multiplierScale", law.amount.multiplierScale]];
  return [];
}

function reconstructFits(
  document: LegacyGraphDocument,
  bindings: LegacyLookupBinding[],
  candidates: ParameterCandidate[],
  pins: Set<string>,
  warnings: V2MigrationWarning[]
): { fits: EquationFitSpec[]; fitIdByParameter: Map<string, string> } {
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
  const fits: EquationFitSpec[] = [];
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
    const drawn = legacyDrawnDataParents(document, nodeId, bindings);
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
      return parentBinding ? [{
        nodeId: sourceId,
        attachmentId: parentBinding.attachment.id,
        edgeIds: drawn.filter((edge) => edge.source === sourceId).map((edge) => edge.id)
      }] : [];
    });

    // A semicontinuous legacy fit also solves its extensive-margin intercept and pinned parent slopes.
    if (node && normalizeVariableModel(node.variable).valueType === "semicontinuous" && refs.length) {
      const gate = mechanism.response?.kind === "two_part" ? mechanism.response.gate : mechanism.gate;
      const gateIntercept: ParameterRef = { kind: "gate_intercept", nodeId };
      if (gate) refs.push(gateIntercept);
      for (const edge of drawn) {
        if (!pins.has(edgeKey(edge.id)) || !gate || !Object.hasOwn(gate.coefficients, edge.source)) continue;
        refs.push({ kind: "gate_coefficient", nodeId, sourceId: edge.source });
      }
    }
    const uniqueRefs = dedupeRefs(refs);
    for (const ref of uniqueRefs) fitIdByParameter.set(parameterRefKey(ref), fitId);
    fits.push({
      kind: "equation",
      id: fitId,
      nodeId,
      datasetId: binding?.datasetId ?? "",
      outcome: { nodeId, attachmentId: binding?.attachment.id ?? "" },
      predictors,
      outputs: uniqueRefs,
      family: legacyEquationFitFamily(node ? normalizeVariableModel(node.variable).valueType : "continuous", mechanism)
    });
  }
  return { fits, fitIdByParameter };
}

function legacyEquationFitFamily(valueType: string, mechanism: NodeMechanism): EquationFitFamily {
  if (valueType === "binary") return "binary_logit";
  if (valueType === "positive") return "positive_log";
  if (valueType === "proportion") return "proportion_logit";
  if (valueType === "semicontinuous") {
    return mechanism.combiner === "positive_softplus" ? "two_part_identity" : "two_part_log";
  }
  return "continuous_identity";
}

function reconstructConstraints(
  document: LegacyGraphDocument,
  bindings: LegacyLookupBinding[],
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
        outputs: []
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
      outputs: parameters
    }],
    constraintIdByParameter,
    conflictedConstraintIds: new Set(conflict ? [id] : [])
  };
}

function assignAuthorities(
  candidates: ParameterCandidate[],
  nodeSources: ModelDocument["dgp"]["nodeSources"],
  bindings: LegacyLookupBinding[],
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
  document: ModelDocument,
  candidates: ParameterCandidate[],
  conflictedConstraintIds: Set<string>,
  legacyCopulaArtifacts: LegacyCopulaArtifact[],
  warnings: V2MigrationWarning[]
): ModelDocument["materialization"] {
  const valueByKey = new Map(candidates.map((candidate) => [parameterRefKey(candidate.ref), candidate.value]));
  const fitUnits: Record<string, ResolutionUnitMaterialization> = {};
  const constraintUnits: Record<string, ResolutionUnitMaterialization> = {};
  const signatureByFit = new Map<string, string>();
  const signatureByConstraint = new Map<string, string>();
  let overall: ResolutionStatus = "current";

  for (const fit of document.dgp.fits) {
    const descriptor = fit.kind === "equation" || fit.kind === "copula"
      ? document.data.datasets[fit.datasetId]
      : fit.datasetId ? document.data.datasets[fit.datasetId] : undefined;
    const attachmentIds = fit.kind === "equation"
      ? [fit.outcome.attachmentId, ...fit.predictors.map((predictor) => predictor.attachmentId)]
      : fit.kind === "copula" ? fit.members.map((member) => member.attachmentId) : [];
    const missingSelectedIdentity = attachmentIds.some((id) => {
      const attachment = document.data.attachments.find((candidate) => candidate.id === id);
      return !attachment || !document.data.datasets[attachment.datasetId]?.columnFingerprints[attachment.column];
    });
    const signature = fitDependencySignature(document, fit, valueByKey);
    const status: ResolutionStatus = fit.kind === "legacy_frozen"
      ? "detached"
      : !descriptor?.fingerprint
        ? "detached"
        : missingSelectedIdentity ? "unresolved" : "current";
    fitUnits[fit.id] = {
      status,
      dependencySignature: signature,
      ...(status !== "current" ? { diagnostics: [{
        code: status === "unresolved" ? "missing_column" : "missing_asset",
        severity: "warning",
        unitId: fit.id,
        ...(descriptor ? { datasetId: descriptor.id } : {}),
        message: fit.kind === "legacy_frozen"
          ? fit.reason
          : status === "unresolved"
            ? "At least one fitted outcome or predictor column is absent from the recovered dataset."
            : "The v2 source dataset was unavailable, so this saved fit cannot be verified or recomputed."
      } as const] } : {})
    };
    signatureByFit.set(fit.id, signature);
    overall = worseStatus(overall, status);
    if (status === "detached" && fit.kind !== "legacy_frozen") {
      warnings.push({
        code: "legacy_materialization_without_fingerprint",
        nodeId: fit.kind === "equation" ? fit.nodeId : undefined,
        dataset: descriptor?.legacyName,
        message: `Saved fit ${fit.id} has concrete v2 values but no recoverable dataset fingerprint; it was marked detached.`
      });
    }
  }

  for (const constraint of document.dgp.constraints) {
    const conflicted = conflictedConstraintIds.has(constraint.id);
    const descriptor = constraint.kind === "imposed_effect" && constraint.datasetId !== undefined
      ? document.data.datasets[constraint.datasetId]
      : undefined;
    const missingDependency = constraint.kind === "imposed_effect" && constraint.datasetId !== undefined && !descriptor?.fingerprint;
    const signature = constraintDependencySignature(document, constraint, valueByKey);
    const status: ResolutionStatus = conflicted
      ? "failed"
      : !constraint.outputs.length
        ? "unresolved"
        : missingDependency
          ? "detached"
          : "current";
    constraintUnits[constraint.id] = {
      status,
      dependencySignature: signature,
      ...(status !== "current" ? { diagnostics: [{
        code: conflicted ? "ownership_conflict" : !constraint.outputs.length ? "unresolved_parameter" : "missing_asset",
        severity: conflicted ? "error" : "warning",
        unitId: constraint.id,
        message: conflicted
          ? "The legacy fit and imposed effect both own the same parameter."
          : !constraint.outputs.length
            ? "The imposed effect has no resolvable structural edge."
            : "The observed distribution required by this saved constraint is unavailable."
      } as const] } : {})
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
  for (const parameter of document.dgp.parameters) {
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
        ? signatureByFit.get(parameter.authority.fitId) ?? "missing-fit-signature"
        : signatureByConstraint.get(parameter.authority.constraintId) ?? "missing-constraint-signature"
    });
  }
  const artifacts: MaterializedArtifact[] = legacyCopulaArtifacts.map(({ fitId, block }) => ({
    ref: { kind: "copula_block", blockId: block.id },
    value: deepClone(block),
    dependencySignature: signatureByFit.get(fitId) ?? "missing-fit-signature"
  }));
  return { status: overall, parameters: materialized, artifacts, fits: fitUnits, constraints: constraintUnits };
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

function legacyDrawnDataParents(
  document: LegacyGraphDocument,
  nodeId: string,
  bindings: LegacyLookupBinding[]
): LegacyGraphDocument["graph"]["edges"] {
  const attached = new Set(bindings.map((binding) => binding.edge.target));
  return document.graph.edges.filter((edge) =>
    edge.kind === "directed" &&
    edge.target === nodeId &&
    attached.has(edge.source) &&
    normalizeEdgeMechanism(document.simulation.edges[edge.id]).kind !== "table_lookup"
  );
}

function firstBy<T>(values: T[], key: (value: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const value of values) if (!out.has(key(value))) out.set(key(value), value);
  return out;
}

function worseStatus(left: ResolutionStatus, right: ResolutionStatus): ResolutionStatus {
  const rank: Record<ResolutionStatus, number> = { current: 0, detached: 1, stale: 2, unresolved: 3, failed: 4 };
  return rank[right] > rank[left] ? right : left;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
