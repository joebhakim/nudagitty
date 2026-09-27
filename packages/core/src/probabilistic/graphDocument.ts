import { createDistributionSourceProvider } from "../distributionSource";
import { lookupDataset } from "../datasets";
import { createNode, edgeId, normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph";
import { createGraphDocumentV3 } from "../resolution/examplesV3";
import { describeDatasetAsset } from "../resolution/datasetAssets";
import type { GraphEdge, GraphModel, VariableValueType } from "../types";
import type { RootValueProvider } from "../simulation/evaluator";
import type {
  GraphDocumentV3,
  ParameterRealizationPolicy,
  ScenarioRunBinding,
  StatisticalFactorFormIntent,
  StatisticalFactorIntent,
  StatisticalModelIntent,
  StatisticalRelationIntent
} from "../resolution/schemaV3";
import { parameterRefKey } from "../resolution/schemaV3";
import { distributionExpressions, sampleDistribution } from "./distributions";
import { expressionParameterIds, expressionVariableIds } from "./expression";
import { createRandomSource, fingerprint } from "./math";
import type {
  InferenceRun,
  InferenceRunArtifact,
  InferenceSelectionSnapshot,
  ModelData,
  ParameterSpec,
  ProbabilisticModel,
  RandomVariableSpec
} from "./types";
import type { ModelData as InputModelData } from "./types";
import { materializeEquations } from "../resolution/parameterSlots";
import { materializeStatisticalModel, migrateStatisticalModelToV2 } from "../resolution/statisticalModel";

export interface GraphInferenceCompilation {
  model: ProbabilisticModel;
  data: ModelData;
  selection: InferenceSelectionSnapshot;
  compatibilitySignature: string;
}

function valueTypeFor(variable: RandomVariableSpec): VariableValueType {
  switch (variable.distribution?.family) {
    case "bernoulli": return "binary";
    case "poisson": return "count";
    case "categorical": return "categorical";
    case "lognormal":
    case "gamma":
    case "exponential": return "positive";
    case "beta": return "proportion";
    default: return "continuous";
  }
}

/** Migration/fixture adapter: one authored graph document, never a linked peer model. */
export function probabilisticModelToGraphDocument(
  model: ProbabilisticModel,
  data: InputModelData
): GraphDocumentV3 {
  const nodes = model.variables.map((variable, index) => {
    const node = createNode(variable.id, { x: 150 + (index % 3) * 230, y: 120 + Math.floor(index / 3) * 180 }, {
      latent: variable.role === "latent"
    });
    node.label = variable.label ?? variable.id;
    node.variable.description = variable.description ?? "";
    node.variable.valueType = valueTypeFor(variable);
    node.variable.simulation.sampleSize = model.defaultRows ?? 1_000;
    if (node.variable.valueType === "binary") node.variable.categories = ["0", "1"];
    return node;
  });
  const edges: GraphEdge[] = model.variables.flatMap((variable) => (variable.conditionalOn ?? []).map((parent) => ({
    id: edgeId(parent, variable.id, "directed"),
    source: parent,
    target: variable.id,
    kind: "directed" as const
  })));
  const graph: GraphModel = { kind: "dag", nodes, edges };
  const document = createGraphDocumentV3(graph, model.title);
  document.id = model.id;
  document.scenario.generatedRows = model.defaultRows ?? 1_000;
  document.dgp.statisticalModel = migrateStatisticalModelToV2({
    schemaVersion: 1,
    parameters: structuredClone(model.parameters),
    plates: model.defaultDatasetId ? [{ id: `plate:${model.defaultDatasetId}`, kind: "iid_rows", datasetId: model.defaultDatasetId }] : [],
    factors: Object.fromEntries(model.variables.flatMap((variable) => variable.distribution ? [[`factor:${variable.id}`, {
      id: `factor:${variable.id}`,
      nodeId: variable.id,
      distribution: structuredClone(variable.distribution),
      ...(model.defaultDatasetId ? { plateId: `plate:${model.defaultDatasetId}` } : {}),
      conditionalOn: [...(variable.conditionalOn ?? [])],
      relationIds: (variable.conditionalOn ?? []).map((parent) => edgeId(parent, variable.id, "directed")),
      ...(variable.description ? { description: variable.description } : {})
    }]] : []))
  }, graph);
  for (const [datasetId, dataset] of Object.entries(data)) {
    const asset = describeDatasetAsset(datasetId, dataset);
    document.data.datasets[datasetId] = {
      id: datasetId,
      name: dataset.name,
      storage: "carried",
      fingerprint: asset.fingerprint,
      rowOrderFingerprint: asset.rowOrderFingerprint,
      columnFingerprints: asset.columnFingerprints,
      data: structuredClone(dataset)
    };
  }
  for (const variable of model.variables) {
    if (variable.observation) {
      const attachment = {
        id: `attachment:${variable.id}`,
        nodeId: variable.id,
        datasetId: variable.observation.datasetId,
        column: variable.observation.column
      };
      document.data.attachments.push(attachment);
      if (!variable.distribution) document.scenario.valueSources![variable.id] = { kind: "preserve_rows", attachmentId: attachment.id };
    }
    if (variable.distribution) {
      document.scenario.valueSources![variable.id] = { kind: "statistical_model", factorId: `factor:${variable.id}` };
    }
  }
  document.metadata.causal.edgeAssertions = Object.fromEntries((model.causalAssertions ?? [])
    .filter((assertion) => assertion.status !== "rejected")
    .map((assertion) => [edgeId(assertion.cause, assertion.effect, "directed"), {
      origin: "analyst_authored" as const,
      support: assertion.status === "asserted" ? "explicit" as const : "interpretive" as const,
      certainty: "asserted" as const,
      sourceIds: [],
      ...(assertion.justification ? { note: assertion.justification } : {})
    }]));
  return document;
}

function factorMap(document: GraphDocumentV3): Record<string, StatisticalFactorIntent> {
  return document.dgp.statisticalModel?.factors ?? {};
}

const c = (value: number) => ({ kind: "constant" as const, value });
const p = (parameterId: string) => ({ kind: "parameter" as const, parameterId });
const v = (variableId: string) => ({ kind: "variable" as const, variableId });

/**
 * Promote the ordinary equation editor's common SEM surface into fit-ready probability factors.
 * Unsupported nonlinear/categorical response forms are refused explicitly and remain available
 * through the complete probability-contract editor.
 */
export function statisticalModelFromEquationDgp(
  document: GraphDocumentV3,
  requestedNodeIds: string[] = document.graph.nodes.map((node) => node.id)
): StatisticalModelIntent {
  const requested = new Set(requestedNodeIds);
  const equations = materializeEquations(document.dgp, new Map(document.materialization.parameters.map((entry) => [
    parameterRefKey(entry.ref), entry.value
  ])));
  const parameters: ParameterSpec[] = [];
  const factors: Record<string, StatisticalFactorIntent> = {};
  const relations: Record<string, StatisticalRelationIntent> = {};
  const plates = new Map<string, { id: string; kind: "iid_rows"; datasetId?: string }>();

  for (const node of document.graph.nodes) {
    if (!requested.has(node.id)) continue;
    const mechanism = normalizeNodeMechanism(equations.nodes[node.id]);
    const parents = document.graph.edges.filter((edge) => {
      const realization = document.dgp.edgeRealizations[edge.id];
      return edge.kind === "directed" && edge.target === node.id && realization?.kind === "equation";
    });
    for (const edge of parents) {
      if (normalizeEdgeMechanism(equations.edges[edge.id]).kind !== "linear") {
        throw new Error(`${node.label}: ${edge.source} → ${edge.target} is not linear; author its probability expression in JSON.`);
      }
    }
    if (mechanism.interactions.length > 0) {
      throw new Error(`${node.label}: equation interactions need an explicit probability expression.`);
    }
    const interceptId = `sem:${node.id}:intercept`;
    parameters.push({ id: interceptId, label: `${node.label} intercept`, domain: { kind: "real" }, initial: mechanism.intercept });
    const terms = parents.map((edge) => {
      const edgeMechanism = normalizeEdgeMechanism(equations.edges[edge.id]);
      const parameterId = `sem:${edge.id}:coefficient`;
      parameters.push({ id: parameterId, label: `${edge.source} → ${node.label}`, domain: { kind: "real" }, initial: edgeMechanism.coefficient });
      relations[edge.id] = {
        edgeId: edge.id,
        factorId: `factor:${node.id}`,
        sourceNodeId: edge.source,
        targetNodeId: edge.target,
        target: "linear_predictor",
        basis: { kind: "linear", center: 0 },
        coefficientParameterIds: [parameterId]
      };
      return { kind: "multiply" as const, values: [p(parameterId), v(edge.source)] };
    });
    const eta = terms.length === 0 ? p(interceptId) : { kind: "add" as const, values: [p(interceptId), ...terms] };
    const response = mechanism.response ?? { kind: "deterministic" as const };
    let distribution: import("./types").DistributionSpec;
    let form: StatisticalFactorFormIntent | undefined;
    if (response.kind === "normal") {
      const scaleId = `sem:${node.id}:sd`;
      parameters.push({ id: scaleId, label: `${node.label} SD`, domain: { kind: "positive" }, initial: response.sd });
      distribution = { family: "normal", location: eta, scale: p(scaleId) };
      form = { kind: "linear_response", family: "normal", interceptParameterId: interceptId, scaleParameterId: scaleId };
    } else if (response.kind === "student_t") {
      const scaleId = `sem:${node.id}:scale`, dfId = `sem:${node.id}:df`;
      parameters.push({ id: scaleId, label: `${node.label} scale`, domain: { kind: "positive" }, initial: response.scale });
      parameters.push({ id: dfId, label: `${node.label} degrees of freedom`, domain: { kind: "positive", lower: 2 }, initial: response.df });
      distribution = { family: "student_t", degreesOfFreedom: p(dfId), location: eta, scale: p(scaleId) };
      form = { kind: "linear_response", family: "student_t", interceptParameterId: interceptId, scaleParameterId: scaleId, degreesOfFreedomParameterId: dfId };
    } else if (response.kind === "laplace") {
      const scaleId = `sem:${node.id}:scale`;
      parameters.push({ id: scaleId, label: `${node.label} scale`, domain: { kind: "positive" }, initial: response.scale });
      distribution = { family: "laplace", location: eta, scale: p(scaleId) };
      form = { kind: "linear_response", family: "laplace", interceptParameterId: interceptId, scaleParameterId: scaleId };
    } else if (response.kind === "uniform") {
      const widthId = `sem:${node.id}:half-width`;
      parameters.push({ id: widthId, label: `${node.label} half-width`, domain: { kind: "positive" }, initial: response.halfWidth });
      distribution = { family: "uniform", lower: { kind: "subtract", left: eta, right: p(widthId) }, upper: { kind: "add", values: [eta, p(widthId)] } };
    } else if (response.kind === "lognormal") {
      const scaleId = `sem:${node.id}:log-sd`;
      parameters.push({ id: scaleId, label: `${node.label} log SD`, domain: { kind: "positive" }, initial: response.logSd });
      distribution = { family: "lognormal", logLocation: eta, logScale: p(scaleId) };
      form = { kind: "linear_response", family: "lognormal", interceptParameterId: interceptId, scaleParameterId: scaleId };
    } else if (response.kind === "bernoulli" && response.probability === "logit") {
      distribution = { family: "bernoulli", probability: { kind: "sigmoid", value: eta } };
      form = { kind: "linear_response", family: "bernoulli_logit", interceptParameterId: interceptId };
    } else if (response.kind === "poisson") {
      distribution = { family: "poisson", rate: { kind: "exp", value: eta } };
      form = { kind: "linear_response", family: "poisson_log", interceptParameterId: interceptId };
    } else if (response.kind === "gamma") {
      const shapeId = `sem:${node.id}:shape`;
      parameters.push({ id: shapeId, label: `${node.label} shape`, domain: { kind: "positive" }, initial: response.shape });
      distribution = { family: "gamma", shape: p(shapeId), rate: { kind: "divide", left: p(shapeId), right: { kind: "exp", value: eta } } };
      form = { kind: "linear_response", family: "gamma_log_mean", interceptParameterId: interceptId, shapeParameterId: shapeId };
    } else if (response.kind === "exponential") {
      distribution = { family: "exponential", rate: { kind: "exp", value: { kind: "negate", value: eta } } };
      form = { kind: "linear_response", family: "exponential_log_mean", interceptParameterId: interceptId };
    } else if (response.kind === "beta") {
      const precisionId = `sem:${node.id}:precision`;
      const mean = { kind: "sigmoid" as const, value: eta };
      parameters.push({ id: precisionId, label: `${node.label} precision`, domain: { kind: "positive" }, initial: response.precision });
      distribution = {
        family: "beta",
        alpha: { kind: "multiply", values: [mean, p(precisionId)] },
        beta: { kind: "multiply", values: [{ kind: "subtract", left: c(1), right: mean }, p(precisionId)] }
      };
      form = { kind: "linear_response", family: "beta_logit_mean", interceptParameterId: interceptId, precisionParameterId: precisionId };
    } else if (response.kind === "deterministic") {
      const scaleId = `sem:${node.id}:sd`;
      parameters.push({ id: scaleId, label: `${node.label} SD`, domain: { kind: "positive" }, initial: 1 });
      distribution = { family: "normal", location: eta, scale: p(scaleId) };
      form = { kind: "linear_response", family: "normal", interceptParameterId: interceptId, scaleParameterId: scaleId };
    } else {
      throw new Error(`${node.label}: ${response.kind} is not yet promotable; define this factor in the complete JSON editor.`);
    }
    const attachment = document.data.attachments.find((candidate) => candidate.nodeId === node.id);
    const plateId = attachment ? `plate:${attachment.datasetId}` : undefined;
    if (attachment) plates.set(plateId!, { id: plateId!, kind: "iid_rows", datasetId: attachment.datasetId });
    const factorId = `factor:${node.id}`;
    factors[factorId] = {
      id: factorId,
      nodeId: node.id,
      ...(form ? { form } : {}),
      distribution,
      ...(plateId ? { plateId } : {}),
      conditionalOn: parents.map((edge) => edge.source),
      relationIds: parents.map((edge) => edge.id),
      description: "Promoted from the graph SEM; parameter priors remain explicit and initially unspecified."
    };
  }
  return materializeStatisticalModel({
    schemaVersion: 2,
    parameters,
    factors,
    plates: [...plates.values()],
    relations
  });
}

function attachmentByNode(document: GraphDocumentV3) {
  return new Map(document.data.attachments.map((attachment) => [attachment.nodeId, attachment]));
}

function factorParameterIds(factor: StatisticalFactorIntent): Set<string> {
  const ids = new Set<string>();
  for (const expression of distributionExpressions(factor.distribution)) {
    for (const id of expressionParameterIds(expression)) ids.add(id);
  }
  return ids;
}

function factorVariableIds(factor: StatisticalFactorIntent): Set<string> {
  const ids = new Set(factor.conditionalOn);
  for (const expression of distributionExpressions(factor.distribution)) {
    for (const id of expressionVariableIds(expression)) ids.add(id);
  }
  return ids;
}

function parameterClosure(all: ParameterSpec[], initial: Set<string>): ParameterSpec[] {
  const byId = new Map(all.map((parameter) => [parameter.id, parameter]));
  const ids = new Set(initial);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...ids]) {
      const prior = byId.get(id)?.prior;
      if (!prior) continue;
      for (const expression of distributionExpressions(prior.distribution)) {
        for (const dependency of expressionParameterIds(expression)) {
          if (!ids.has(dependency)) { ids.add(dependency); changed = true; }
        }
      }
    }
  }
  return all.filter((parameter) => ids.has(parameter.id));
}

function datasetFor(document: GraphDocumentV3, datasetId: string) {
  const descriptor = document.data.datasets[datasetId];
  return descriptor?.data ?? lookupDataset(descriptor?.legacyName ?? datasetId);
}

/** Compile selected graph factors into the backend-neutral probability IR. */
export function compileGraphInference(
  document: GraphDocumentV3,
  selectedNodeIds: string[]
): GraphInferenceCompilation {
  const factors = factorMap(document);
  const factorByNode = new Map(Object.values(factors).map((factor) => [factor.nodeId, factor]));
  const attachments = attachmentByNode(document);
  const selected = new Set(selectedNodeIds);
  const includedFactors = new Map<string, StatisticalFactorIntent>();
  const requiredNodes = new Set<string>();

  const include = (nodeId: string, explicitlySelected: boolean) => {
    const factor = factorByNode.get(nodeId);
    if (!factor) throw new Error(`Variable ${nodeId} has no probability factor to fit.`);
    if (explicitlySelected && !attachments.has(nodeId)) {
      throw new Error(`Selected variable ${nodeId} has no observed column; select an observed descendant whose likelihood identifies it.`);
    }
    if (includedFactors.has(factor.id)) return;
    includedFactors.set(factor.id, factor);
    requiredNodes.add(nodeId);
    for (const parentId of factorVariableIds(factor)) {
      requiredNodes.add(parentId);
      if (!attachments.has(parentId)) include(parentId, false);
    }
  };
  for (const nodeId of selected) include(nodeId, true);
  if (includedFactors.size === 0) throw new Error("Select at least one modeled variable before fitting.");

  const datasetIds = new Set<string>();
  for (const nodeId of requiredNodes) {
    const attachment = attachments.get(nodeId);
    if (attachment) datasetIds.add(attachment.datasetId);
  }
  if (datasetIds.size !== 1) {
    throw new Error(datasetIds.size === 0
      ? "The selected likelihood has no attached row plate."
      : "The selected likelihood spans multiple datasets; an explicit join or grouped plate is required.");
  }
  const datasetId = [...datasetIds][0]!;
  const sourceDataset = datasetFor(document, datasetId);
  if (!sourceDataset) throw new Error(`Dataset ${datasetId} is unavailable.`);
  const requiredColumns = [...requiredNodes].flatMap((nodeId) => {
    const attachment = attachments.get(nodeId);
    return attachment?.datasetId === datasetId ? [attachment.column] : [];
  });
  const indexes = requiredColumns.map((column) => sourceDataset.columns.indexOf(column));
  if (indexes.some((index) => index < 0)) throw new Error("At least one selected attachment names a missing column.");
  const rows = sourceDataset.rows.filter((row) => indexes.every((index) => Number.isFinite(row[index])));
  if (rows.length === 0) throw new Error("No complete rows remain for the selected likelihood.");
  const data = { [datasetId]: { ...sourceDataset, rows: rows.map((row) => row.slice()) } };

  const usedParameterIds = new Set<string>();
  for (const factor of includedFactors.values()) for (const id of factorParameterIds(factor)) usedParameterIds.add(id);
  const parameters = parameterClosure(document.dgp.statisticalModel?.parameters ?? [], usedParameterIds);
  const variables: RandomVariableSpec[] = [...requiredNodes].map((nodeId) => {
    const node = document.graph.nodes.find((candidate) => candidate.id === nodeId);
    const factor = factorByNode.get(nodeId);
    const attachment = attachments.get(nodeId);
    const factorIncluded = factor ? includedFactors.has(factor.id) : false;
    if (factorIncluded && !attachment) {
      return {
        id: nodeId,
        label: node?.label ?? nodeId,
        role: "latent" as const,
        distribution: structuredClone(factor!.distribution),
        conditionalOn: [...factorVariableIds(factor!)]
      };
    }
    if (factorIncluded && selected.has(nodeId)) {
      return {
        id: nodeId,
        label: node?.label ?? nodeId,
        role: "observed" as const,
        observation: { datasetId, column: attachment!.column },
        distribution: structuredClone(factor!.distribution),
        conditionalOn: [...factorVariableIds(factor!)]
      };
    }
    return {
      id: nodeId,
      label: node?.label ?? nodeId,
      role: "input" as const,
      observation: { datasetId, column: attachment!.column }
    };
  });
  const factorIds = [...includedFactors.keys()].sort();
  const parameterIds = parameters.map((parameter) => parameter.id).sort();
  const compatibilitySignature = statisticalCompatibilitySignature(document, factorIds, parameterIds);
  const selection: InferenceSelectionSnapshot = {
    factorIds,
    nodeIds: [...selected].sort(),
    parameterIds,
    attachmentIds: [...requiredNodes].flatMap((id) => attachments.get(id)?.id ? [attachments.get(id)!.id] : []).sort(),
    includedRows: rows.length,
    excludedRows: sourceDataset.rows.length - rows.length
  };
  return {
    model: {
      schemaVersion: 1,
      id: `${document.id}:selection:${fingerprint(factorIds)}`,
      title: `${document.title} — selected likelihood`,
      description: "Compiled from graph-native factors; observation and generation policies remain outside the model.",
      defaultDatasetId: datasetId,
      parameters: structuredClone(parameters),
      variables,
      causalAssertions: [],
      metadata: { graphDocumentId: document.id }
    },
    data,
    selection,
    compatibilitySignature
  };
}

export function statisticalCompatibilitySignature(
  document: GraphDocumentV3,
  factorIds: string[],
  parameterIds: string[]
): string {
  const model = document.dgp.statisticalModel;
  return fingerprint({
    factors: factorIds.slice().sort().map((id) => model?.factors[id] ?? null),
    parameters: parameterIds.slice().sort().map((id) => model?.parameters.find((parameter) => parameter.id === id) ?? null)
  });
}

export interface BindRunResult {
  ok: boolean;
  document: GraphDocumentV3;
  conflict?: string;
}

export function createInferenceRunArtifact(
  run: InferenceRun,
  latentTrajectories?: Record<string, number[][]>
): InferenceRunArtifact {
  const hash = `artifact-${fingerprint({ run, latentTrajectories: latentTrajectories ?? null })}`;
  return { schemaVersion: 1, hash, run: structuredClone(run), ...(latentTrajectories ? { latentTrajectories: structuredClone(latentTrajectories) } : {}) };
}

/** Explicit activation is the only operation that lets an inference run affect generation. */
export function bindInferenceRun(
  input: GraphDocumentV3,
  run: InferenceRun,
  selection: InferenceSelectionSnapshot,
  compatibilitySignature: string,
  artifactHash: string,
  realization: ParameterRealizationPolicy = run.draws.length > 0 ? "posterior_draw_per_dataset" : "point"
): BindRunResult {
  if (selection.factorIds.some(id => {
    const nodeId = factorMap(input)[id]?.nodeId;
    return nodeId && input.scenario.valueSources?.[nodeId]?.kind === "distribution_source";
  })) return { ok: false, document: input, conflict: "Restore the previous source in Distribution sources before activating an advanced factor fit for these variables." };
  const existing = input.scenario.runBindings ?? [];
  const overlaps = existing.filter((binding) =>
    binding.parameterIds.some((id) => selection.parameterIds.includes(id)) ||
    binding.factorIds.some((id) => selection.factorIds.includes(id)));
  // Explicit activation replaces a previous fit of the same model. Keep joint
  // bindings indivisible so a partial refit cannot orphan other fitted factors
  // or mix parameter vectors from independently sampled posterior runs.
  const partial = overlaps.find((binding) =>
    !binding.factorIds.every((id) => selection.factorIds.includes(id)) ||
    !binding.parameterIds.every((id) => selection.parameterIds.includes(id)));
  if (partial) {
    return { ok: false, document: input, conflict: "The active fit also supplies other factors or parameters. Select all variables from that fit before replacing it." };
  }
  const document = structuredClone(input);
  const binding: ScenarioRunBinding = {
    id: `binding:${run.id}`,
    runId: run.id,
    artifactHash,
    factorIds: selection.factorIds.slice(),
    parameterIds: selection.parameterIds.slice(),
    compatibilitySignature,
    realization,
    ...(run.draws.length === 0 ? { point: structuredClone(run.point) } : {})
  };
  document.scenario.runBindings = [...existing.filter((candidate) => !overlaps.includes(candidate) && candidate.runId !== run.id), binding];
  document.scenario.valueSources ??= {};
  const factors = factorMap(document);
  for (const factorId of selection.factorIds) {
    const factor = factors[factorId];
    if (factor) document.scenario.valueSources[factor.nodeId] = { kind: "fitted_model", factorId };
  }
  document.updatedAt = new Date().toISOString();
  return { ok: true, document };
}

function valuesOf(value: number | number[] | undefined, size: number, fallback: number): number[] {
  if (Array.isArray(value)) return value.slice();
  return Array.from({ length: size }, () => value ?? fallback);
}

function workingParameters(parameters: ParameterSpec[]): Record<string, number[]> {
  return Object.fromEntries(parameters.map((parameter) => {
    const size = Math.max(1, Math.round(parameter.size ?? 1));
    const fallback = parameter.domain.kind === "unit_interval" ? 0.5
      : parameter.domain.kind === "positive" ? (parameter.domain.lower ?? 0) + 1
        : parameter.domain.kind === "bounded" ? (parameter.domain.lower + parameter.domain.upper) / 2
          : parameter.domain.kind === "simplex" ? 1 / size : 0;
    return [parameter.id, valuesOf(parameter.fixed ?? parameter.initial, size, fallback)];
  }));
}

export interface ScenarioProviderResult {
  provider?: RootValueProvider;
  diagnostics: string[];
  activeNodeIds: string[];
  blocked: boolean;
}

/** Build one coherent factor sampler for the current scenario. */
export function createScenarioValueProvider(
  document: GraphDocumentV3,
  artifacts: Readonly<Record<string, InferenceRunArtifact>> = {}
): ScenarioProviderResult {
  const model = document.dgp.statisticalModel;
  const sources = document.scenario.valueSources ?? {};
  const joint = createDistributionSourceProvider(document);
  if (!model || Object.keys(sources).length === 0) return { ...joint, activeNodeIds: Object.keys(sources) };
  const diagnostics: string[] = [...joint.diagnostics];
  const factors = model.factors;
  const bindings = document.scenario.runBindings ?? [];
  const valueRandom = createRandomSource((document.scenario.seed || 1) ^ 0x51f15e);
  const parameterRandom = createRandomSource((document.scenario.seed || 1) ^ 0x9e3779b9);
  const rowRandom = createRandomSource((document.scenario.seed || 1) ^ 0x7f4a7c15);
  const defaults = workingParameters(model.parameters);
  const rowCache = new Map<string, Map<number, Record<string, number[]>>>();
  const datasetCache = new Map<string, Record<string, number[]>>();
  const missing = new Set<string>();
  const artifactFor = (binding: ScenarioRunBinding): InferenceRunArtifact | undefined =>
    artifacts[binding.artifactHash] ?? artifacts[binding.runId];

  for (const [nodeId, source] of Object.entries(sources)) {
    if ((source.kind === "statistical_model" || source.kind === "fitted_model") &&
        (!factors[source.factorId] || factors[source.factorId]!.nodeId !== nodeId)) {
      diagnostics.push(`Scenario source ${source.factorId} does not define variable ${nodeId}.`);
      missing.add(`factor:${source.factorId}`);
      continue;
    }
    if (source.kind !== "fitted_model") continue;
    const binding = bindings.find((candidate) => candidate.factorIds.includes(source.factorId));
    if (!binding) {
      diagnostics.push(`Fitted factor ${source.factorId} for ${nodeId} has no active run binding.`);
      missing.add(`factor:${source.factorId}`);
      continue;
    }
    const artifact = artifactFor(binding);
    if (!binding.point && !artifact) {
      diagnostics.push(`Run artifact ${binding.runId} is unavailable; its fitted factors were not generated.`);
      missing.add(binding.runId);
      continue;
    }
    const currentSignature = statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds);
    if (currentSignature !== binding.compatibilitySignature) {
      diagnostics.push(`Run ${binding.runId} is incompatible with the current factor or parameter definitions.`);
      missing.add(binding.runId);
    }
  }

  const parametersFor = (binding: ScenarioRunBinding, row: number) => {
    if (binding.point) return binding.point;
    const artifact = artifactFor(binding);
    if (!artifact) {
      if (!missing.has(binding.runId)) {
        diagnostics.push(`Run artifact ${binding.runId} is unavailable; its fitted factors were not generated.`);
        missing.add(binding.runId);
      }
      return undefined;
    }
    const currentSignature = statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds);
    if (currentSignature !== binding.compatibilitySignature) {
      if (!missing.has(binding.runId)) {
        diagnostics.push(`Run ${binding.runId} is incompatible with the current factor or parameter definitions.`);
        missing.add(binding.runId);
      }
      return undefined;
    }
    const draws = artifact.run.draws;
    if (binding.realization === "point" || draws.length === 0) return artifact.run.point;
    if (binding.realization === "posterior_draw_per_dataset") {
      const known = datasetCache.get(binding.id);
      if (known) return known;
      const chosen = draws[Math.floor(parameterRandom.uniform() * draws.length)]!.values;
      datasetCache.set(binding.id, chosen);
      return chosen;
    }
    let rows = rowCache.get(binding.id);
    if (!rows) { rows = new Map(); rowCache.set(binding.id, rows); }
    const known = rows.get(row);
    if (known) return known;
    const chosen = draws[Math.floor(parameterRandom.uniform() * draws.length)]!.values;
    rows.set(row, chosen);
    return chosen;
  };

  const activeNodeIds = Object.entries(sources).flatMap(([nodeId, source]) =>
    source.kind === "equation" ? [] : [nodeId]);
  const preserved = new Map<string, { values: number[] }>();
  const resampled = new Map<string, { members: Map<string, number[]>; indexes: Map<number, number> }>();
  for (const [nodeId, source] of Object.entries(sources)) {
    if (source.kind === "preserve_rows") {
      const attachment = document.data.attachments.find((candidate) => candidate.id === source.attachmentId && candidate.nodeId === nodeId);
      const dataset = attachment ? datasetFor(document, attachment.datasetId) : undefined;
      const column = attachment && dataset ? dataset.columns.indexOf(attachment.column) : -1;
      if (!attachment || !dataset || column < 0) {
        diagnostics.push(`Preserved-row source for ${nodeId} has no available attached column.`);
        missing.add(`rows:${nodeId}`);
      } else {
        const values = dataset.rows.map((row) => row[column]!).filter(Number.isFinite);
        if (values.length === 0) {
          diagnostics.push(`Preserved-row source for ${nodeId} has no finite values.`);
          missing.add(`rows:${nodeId}`);
        } else preserved.set(nodeId, { values });
      }
    }
    if (source.kind === "resample_rows" && !resampled.has(source.blockId)) {
      const block = document.dgp.empiricalBlocks[source.blockId];
      const dataset = block ? datasetFor(document, block.datasetId) : undefined;
      const members = new Map<string, number[]>();
      if (block && dataset) {
        for (const member of block.members) {
          const column = dataset.columns.indexOf(member.column);
          if (column >= 0) members.set(member.nodeId, dataset.rows.map((row) => row[column]!));
        }
      }
      if (!block || !dataset || members.size === 0) {
        diagnostics.push(`Resampled-row block ${source.blockId} is unavailable.`);
        missing.add(`rows:${source.blockId}`);
      } else resampled.set(source.blockId, { members, indexes: new Map() });
    }
  }
  const provider: RootValueProvider = ({ nodeId, sampleIndex, values }) => {
    const source = sources[nodeId];
    if (!source || source.kind === "equation") return undefined;
    if (source.kind === "preserve_rows") {
      const rows = preserved.get(nodeId)?.values;
      return rows?.length ? rows[sampleIndex % rows.length] : undefined;
    }
    if (source.kind === "resample_rows") {
      const block = resampled.get(source.blockId);
      const rows = block?.members.get(nodeId);
      if (!block || !rows?.length) return undefined;
      let index = block.indexes.get(sampleIndex);
      if (index === undefined) {
        index = Math.floor(rowRandom.uniform() * rows.length);
        block.indexes.set(sampleIndex, index);
      }
      return rows[index % rows.length];
    }
    if (source.kind === "distribution_source") return joint.provider?.({ nodeId, sampleIndex, values, variable: document.graph.nodes.find(n => n.id === nodeId)!.variable });
    const factor = factors[source.factorId];
    if (!factor || factor.nodeId !== nodeId) return undefined;
    const parameters = structuredClone(defaults);
    if (source.kind === "fitted_model") {
      const binding = bindings.find((candidate) => candidate.factorIds.includes(source.factorId));
      if (!binding) return undefined;
      const fitted = parametersFor(binding, sampleIndex);
      if (!fitted) return undefined;
      for (const id of binding.parameterIds) if (fitted[id]) parameters[id] = fitted[id]!.slice();
    }
    try {
      return sampleDistribution(factor.distribution, { parameters, variables: { ...values } }, valueRandom);
    } catch (error) {
      const key = `factor:${factor.id}`;
      if (!missing.has(key)) {
        diagnostics.push(`Factor ${factor.id} could not generate ${nodeId}: ${error instanceof Error ? error.message : String(error)}`);
        missing.add(key);
      }
      return undefined;
    }
  };
  return { provider, diagnostics, activeNodeIds, blocked: joint.blocked || missing.size > 0 };
}
