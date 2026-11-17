import { describeDatasetAsset } from "../data/assets";
import { lookupDataset } from "../data/registry";
import { createNode, edgeId, normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import { createModelDocument } from "../model/document";
import { materializeStatisticalModel, migrateStatisticalModelToV2, unspecifiedFactorParents, defaultStatisticalBasis, replaceStatisticalRelationBasis } from "../model/statisticalModel";
import type {
  ModelDocument,
  ParameterRealizationPolicy,
  ScenarioRunBinding,
  StatisticalFactorFormIntent,
  StatisticalFactorIntent,
  StatisticalModelIntent,
  StatisticalRelationIntent
} from "../model/types";
import { parameterRefKey } from "../model/types";
import { materializeEquations } from "../resolution/parameterSlots";
import type { GraphEdge, GraphModel, VariableValueType } from "../graph/types";
import { distributionExpressions } from "./distributions";
import { expressionParameterIds, expressionVariableIds } from "./expression";
import { fingerprint } from "./math";
import type {
  InferenceRun,
  InferenceRunArtifact,
  InferenceSelectionSnapshot,
  ModelData as InputModelData,
  ModelData,
  ParameterSpec,
  ProbabilisticModel,
  RandomVariableSpec
} from "./types";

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
): ModelDocument {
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
  const document = createModelDocument(graph, model.title);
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

function factorMap(document: ModelDocument): Record<string, StatisticalFactorIntent> {
  return document.dgp.statisticalModel?.factors ?? {};
}

const c = (value: number) => ({ kind: "constant" as const, value });
const p = (parameterId: string) => ({ kind: "parameter" as const, parameterId });
const v = (variableId: string) => ({ kind: "variable" as const, variableId });

/**
 * Promote the ordinary equation editor's common SEM surface into fit-ready probability factors.
 * Unsupported conditional response forms are refused explicitly and remain available
 * through the complete probability-contract editor.
 */
export function statisticalModelFromEquationDgp(
  document: ModelDocument,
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
    if (response.kind === "categorical_softmax") {
      if (parents.length) throw new Error(`${node.label}: fitting a categorical response with parents is not implemented in this editor.`);
      const levels = Math.max(2, node.variable.categories.length || response.baselines.length);
      const probabilitiesId = `sem:${node.id}:probabilities`;
      // Imported category labels define the support, not the unused equation's default three levels.
      // A simplex supplies K probabilities with K - 1 free parameters and no prior/pseudocounts.
      parameters.splice(parameters.findIndex(parameter => parameter.id === interceptId), 1);
      parameters.push({ id: probabilitiesId, label: `${node.label} probabilities`, domain: { kind: "simplex" },
        size: levels, initial: Array.from({ length: levels }, () => 1 / levels) });
      distribution = { family: "categorical", probabilities: Array.from({ length: levels }, (_, index) =>
        ({ kind: "parameter", parameterId: probabilitiesId, index: c(index) })) };
    } else if (response.kind === "normal") {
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
  let model = materializeStatisticalModel({
    schemaVersion: 2,
    parameters,
    factors,
    plates: [...plates.values()],
    relations
  });
  for (const relation of Object.values(relations)) {
    const source = document.graph.nodes.find(n => n.id === relation.sourceNodeId);
    if (defaultStatisticalBasis(source).kind === "indicator") model = replaceStatisticalRelationBasis(model, relation.edgeId, "indicator", "linear_predictor", source);
  }
  return model;
}

function attachmentByNode(document: ModelDocument) {
  // First attachment is the explicitly selected recorded table, as in documentObservedData.
  return new Map([...document.data.attachments].reverse().map((attachment) => [attachment.nodeId, attachment]));
}

export function factorParameterIds(factor: StatisticalFactorIntent): Set<string> {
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

export function datasetFor(document: ModelDocument, datasetId: string) {
  const descriptor = document.data.datasets[datasetId];
  return descriptor?.data ?? lookupDataset(descriptor?.legacyName ?? datasetId);
}

/** Compile selected graph factors into the backend-neutral probability IR. */
export function compileGraphInference(
  document: ModelDocument,
  selectedNodeIds: string[]
): GraphInferenceCompilation {
  const factors = factorMap(document);
  const factorByNode = new Map(Object.values(factors).map((factor) => [factor.nodeId, factor]));
  const attachments = attachmentByNode(document);
  const selected = new Set(selectedNodeIds);
  const includedFactors = new Map<string, StatisticalFactorIntent>();
  const requiredNodes = new Set<string>();

  const include = (nodeId: string) => {
    const factor = factorByNode.get(nodeId);
    if (!factor) throw new Error(`${nodeId}: distribution missing.`);
    const unspecified = unspecifiedFactorParents(document, factor);
    if (unspecified.length) throw new Error(`${nodeId}: specify contributions for ${unspecified.join(", ")} or remove their arrows before fitting.`);
    if (includedFactors.has(factor.id)) return;
    includedFactors.set(factor.id, factor);
    requiredNodes.add(nodeId);
    for (const parentId of factorVariableIds(factor)) {
      requiredNodes.add(parentId);
      if (!attachments.has(parentId)) include(parentId);
    }
  };
  for (const nodeId of selected) include(nodeId);
  if (includedFactors.size === 0) throw new Error("Select variables to fit.");
  const allParameters = document.dgp.statisticalModel?.parameters ?? [];
  for (const factor of includedFactors.values()) {
    if (selected.has(factor.nodeId) || attachments.has(factor.nodeId)) continue;
    const dependencies = parameterClosure(allParameters, factorParameterIds(factor));
    if (dependencies.some(parameter => parameter.fixed === undefined)) {
      throw new Error(`${factor.nodeId}: select this latent variable to estimate its parameters.`);
    }
  }
  const observedTargets = [...selected].filter(id => attachments.has(id));
  if (!observedTargets.length) throw new Error("Select observed variables to fit alongside the latent variables.");
  // Every selected latent must contribute to a selected observation. Otherwise its
  // population parameters have no likelihood, even if another selected node has data.
  const ancestors = new Set<string>();
  const visit = (id: string) => {
    if (ancestors.has(id)) return;
    ancestors.add(id);
    const factor = factorByNode.get(id);
    if (factor) for (const parent of factorVariableIds(factor)) visit(parent);
  };
  observedTargets.forEach(visit);
  for (const id of selected) if (!attachments.has(id) && !ancestors.has(id)) {
    throw new Error(`${id}: no selected observation model uses this latent variable.`);
  }

  const datasetIds = new Set<string>();
  for (const nodeId of requiredNodes) {
    const attachment = attachments.get(nodeId);
    if (attachment) datasetIds.add(attachment.datasetId);
  }
  if (datasetIds.size !== 1) {
    throw new Error(datasetIds.size === 0
      ? "The selected likelihood has no attached row plate."
      : "Observations span multiple datasets. Choose matching tables in Data and histogram."
        + (document.referenceDgp ? " To generate paired data, select the inputs and outputs together in Generator." : " Fitting needs paired rows in one table."));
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
  const free = new Set(parameters.filter(p => p.fixed === undefined).map(p => p.id));
  const shared = Object.values(factors).find(factor => !includedFactors.has(factor.id) && [...factorParameterIds(factor)].some(id => free.has(id)));
  if (shared) throw new Error(`${shared.nodeId}: select this variable too; its model shares estimated parameters.`);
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
  document: ModelDocument,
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
  document: ModelDocument;
  conflict?: string;
}

export function createInferenceRunArtifact(
  run: InferenceRun,
  latentTrajectories?: Record<string, number[][]>
): InferenceRunArtifact {
  const hash = `artifact-${fingerprint({ run, latentTrajectories: latentTrajectories ?? null })}`;
  return { schemaVersion: 1, hash, run: structuredClone(run), ...(latentTrajectories ? { latentTrajectories: structuredClone(latentTrajectories) } : {}) };
}

/** Install fitted parameters without changing an explicitly chosen source of node values. */
export function bindInferenceRun(
  input: ModelDocument,
  run: InferenceRun,
  selection: InferenceSelectionSnapshot,
  compatibilitySignature: string,
  artifactHash: string,
  realization: ParameterRealizationPolicy = run.draws.length > 0 ? "posterior_draw_per_dataset" : "point"
): BindRunResult {
  if (run.status !== "completed" || run.diagnostics.converged === false) return { ok: false, document: input, conflict: "Only a completed, converged fit can supply parameters." };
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
  const shared = Object.values(factorMap(input)).find(factor => !selection.factorIds.includes(factor.id) &&
    [...factorParameterIds(factor)].some(id => selection.parameterIds.includes(id) &&
      input.dgp.statisticalModel?.parameters.find(parameter => parameter.id === id)?.fixed === undefined));
  if (shared) return { ok: false, document: input, conflict: `Select ${shared.nodeId} too: its model shares estimated parameters.` };
  const document = structuredClone(input);
  const binding: ScenarioRunBinding = {
    id: `binding:${run.id}`,
    runId: run.id,
    artifactHash,
    factorIds: selection.factorIds.slice(),
    parameterIds: selection.parameterIds.slice(),
    compatibilitySignature,
    realization,
    ...(run.draws.length === 0 ? { point: structuredClone(run.point) } : { summaryPoint: structuredClone(run.point) })
  };
  document.scenario.runBindings = [...existing.filter((candidate) => !overlaps.includes(candidate) && candidate.runId !== run.id), binding];
  document.scenario.valueSources ??= {};
  const factors = factorMap(document);
  // Retire each overlapping run in full, including members outside this refit.
  // Their specifications survive, but their old parameter vector is no longer active.
  const retired = new Set(overlaps.flatMap(previous => previous.factorIds));
  for (const [nodeId, source] of Object.entries(document.scenario.valueSources)) {
    if (source.kind !== "fitted_model" || !retired.has(source.factorId)) continue;
    const attachment = document.data.attachments.find(item => item.nodeId === nodeId);
    document.scenario.valueSources[nodeId] = attachment
      ? { kind: "preserve_rows", attachmentId: attachment.id } : { kind: "unassigned" };
  }
  for (const factorId of selection.factorIds) {
    const factor = factors[factorId];
    if (factor) {
      const previous = input.scenario.valueSources?.[factor.nodeId];
      const observed = document.data.attachments.find(a => a.nodeId === factor.nodeId);
      document.scenario.valueSources[factor.nodeId] = previous?.kind === "preserve_rows" || previous?.kind === "resample_rows" ? previous
        : previous?.kind === "statistical_model" || previous?.kind === "fitted_model" || !observed
          ? { kind: "fitted_model", factorId } : { kind: "preserve_rows", attachmentId: observed.id };
    }
  }
  document.updatedAt = new Date().toISOString();
  return { ok: true, document };
}
