import { createModelDocument } from "../model/document";
import { estimateGaussian, gaussianExpectation } from "../fit/distributions";
import { createNode, edgeId } from "../graph/index";
import { modelParameterPoint } from "../model/workingModel";
import type { ModelDocument, ScenarioRunBinding, StatisticalModelIntent } from "../model/types";
import { compileGraphInference, datasetFor, statisticalCompatibilitySignature } from "./graphDocument";
import { fingerprint } from "./math";
import type { DistributionSpec, Expression, ParameterSpec } from "./types";
import type { GaussianComponent } from "../stats/multivariate";

export interface NormalMixtureGraph {
  observedId: string;
  latentId: string;
  factorIds: string[];
  parameterIds: string[];
  weightsId: string;
  meansId: string;
  scalesId: string;
}

export interface ManualEmState {
  nodeIds: string[];
  dataSignature: string;
  initialPoint: Record<string, number[]>;
  iteration: number;
  phase: "expectation" | "maximization";
  logLikelihood: number;
  change?: number;
  converged: boolean;
  lastE?: { iteration: number; weights: number[][]; masses: number[]; inputPoint: Record<string, number[]> };
}

const c = (value: number): Expression => ({ kind: "constant", value });
const p = (parameterId: string, index: Expression): Expression => ({ kind: "parameter", parameterId, index });

/** Recognize an editable two-category parent and a Normal response indexed by that parent. */
export function normalMixtureGraph(model: StatisticalModelIntent | undefined, observedId: string): NormalMixtureGraph | null {
  const factor = Object.values(model?.factors ?? {}).find(f => f.nodeId === observedId);
  const d = factor?.distribution;
  if (!factor || !model || d?.family !== "normal" || d.location.kind !== "parameter" || d.scale.kind !== "parameter") return null;
  const index = d.location.index;
  if (index?.kind !== "variable" || d.scale.index?.kind !== "variable" || d.scale.index.variableId !== index.variableId) return null;
  const latent = Object.values(model.factors).find(f => f.nodeId === index.variableId);
  if (latent?.distribution.family !== "categorical" || latent.conditionalOn.length || factor.conditionalOn.length !== 1) return null;
  const probabilities = latent.distribution.probabilities;
  if (probabilities.length !== 2 || probabilities[0]?.kind !== "parameter") return null;
  const weightsId = probabilities[0].parameterId;
  if (!probabilities.every((e, i) => e.kind === "parameter" && e.parameterId === weightsId && e.index?.kind === "constant" && e.index.value === i)) return null;
  const ids = [weightsId, d.location.parameterId, d.scale.parameterId];
  if (new Set(ids).size !== 3 || ids.some(id => model.parameters.find(p => p.id === id)?.size !== 2)) return null;
  return { observedId, latentId: latent.nodeId, factorIds: [latent.id, factor.id], parameterIds: ids,
    weightsId, meansId: d.location.parameterId, scalesId: d.scale.parameterId };
}

/** The same marginal law drives the likelihood and PDF; no second set of mixture parameters. */
export function normalMixtureMarginal(model: StatisticalModelIntent, nodeId: string): DistributionSpec | null {
  const spec = normalMixtureGraph(model, nodeId);
  if (!spec) return null;
  return { family: "mixture", weights: [p(spec.weightsId, c(0)), p(spec.weightsId, c(1))],
    components: [0, 1].map(k => ({ family: "normal", location: p(spec.meansId, c(k)), scale: p(spec.scalesId, c(k)) })) };
}

/** Reusable authoring action. It creates an explicit statistical selector, never a causal assertion. */
export function specifyNormalMixtureGraph(input: ModelDocument, observedId: string, latentId?: string): ModelDocument {
  const document = structuredClone(input);
  const node = document.graph.nodes.find(n => n.id === observedId);
  if (!node) throw new Error("Select an observed variable first.");
  const model = document.dgp.statisticalModel!;
  if (!model) throw new Error("Specify a probability model first.");
  let id = latentId ?? `${observedId}_component`;
  if (!latentId) {
    for (let i = 2; document.graph.nodes.some(n => n.id === id); i++) id = `${observedId}_component_${i}`;
    const latent = createNode(id, { x: node.position.x, y: node.position.y - 260 }, { latent: true });
    latent.label = "component";
    latent.variable.valueType = "categorical";
    latent.variable.categories = ["1", "2"];
    document.graph.nodes.push(latent);
    const bookkeeping = createModelDocument({ nodes: [latent] });
    Object.assign(document.dgp.nodeSources, bookkeeping.dgp.nodeSources);
    Object.assign(document.dgp.nodeEquations, bookkeeping.dgp.nodeEquations);
    Object.assign(document.scenario.nodeViews, bookkeeping.scenario.nodeViews);
  }
  const latent = document.graph.nodes.find(n => n.id === id);
  if (!latent || document.data.attachments.some(a => a.nodeId === id)) throw new Error("Choose an unobserved component variable.");
  if (document.graph.edges.some(e => e.target === id)) throw new Error("The component variable must have no parents.");
  if (document.graph.edges.some(e => e.target === observedId && e.source !== id && document.dgp.edgeRealizations[e.id]?.kind !== "source_relation")) throw new Error("Remove other parent contributions before choosing a component model.");
  latent.roles.latent = true;
  latent.variable.valueType = "categorical";
  latent.variable.categories = ["1", "2"];
  const relationId = edgeId(id, observedId, "directed");
  if (!document.graph.edges.some(e => e.id === relationId)) document.graph.edges.push({ id: relationId, source: id, target: observedId, kind: "directed" });
  delete document.metadata.causal.edgeAssertions[relationId];
  const weightsId = `factor:${id}:weights`, meansId = `factor:${observedId}:component-means`, scalesId = `factor:${observedId}:component-sds`;
  const old = Object.values(model.factors).find(f => f.nodeId === observedId);
  const previous = modelParameterPoint(document);
  const oldForm = old?.form?.kind === "normal_mixture" ? old.form : null;
  const previousValues = (id: string) => {
    const parameter = model.parameters.find(p => p.id === id);
    const value = previous[id] ?? parameter?.fixed ?? parameter?.initial;
    return Array.isArray(value) ? value : value === undefined ? undefined : [value];
  };
  const initialWeight = oldForm ? previousValues(oldForm.weightParameterId)?.[0] : undefined;
  const specifications: ParameterSpec[] = [
    { id: weightsId, label: "Component weights", domain: { kind: "simplex" }, size: 2, initial: initialWeight === undefined ? [.5, .5] : [initialWeight, 1 - initialWeight] },
    { id: meansId, label: "Component means", domain: { kind: "real" }, size: 2, initial: oldForm ? previousValues(oldForm.meansParameterId) ?? [-1, 1] : [-1, 1] },
    { id: scalesId, label: "Component SDs", domain: { kind: "positive" }, size: 2, initial: oldForm ? previousValues(oldForm.scalesParameterId) ?? [1, 1] : [1, 1] }
  ];
  if (oldForm) {
    const oldWeight = model.parameters.find(p => p.id === oldForm.weightParameterId);
    if (oldWeight?.prior) throw new Error("Converting a mixture-weight prior to a categorical prior is not implemented. Remove that prior before exposing the component variable.");
    if (oldWeight?.fixed !== undefined) specifications[0]!.fixed = [initialWeight!, 1 - initialWeight!];
    for (const [i, oldId] of [[1, oldForm.meansParameterId], [2, oldForm.scalesParameterId]] as const) {
      const oldParameter = model.parameters.find(p => p.id === oldId);
      if (oldParameter?.fixed !== undefined) specifications[i]!.fixed = oldParameter.fixed;
      if (oldParameter?.prior) specifications[i]!.prior = oldParameter.prior;
    }
  }
  const oldLatent = Object.values(model.factors).find(f => f.nodeId === id);
  if (oldLatent?.distribution.family === "categorical") {
    const probabilities = oldLatent.distribution.probabilities;
    const first = probabilities[0];
    if (first?.kind === "parameter" && probabilities.length === 2) {
      const original = model.parameters.find(p => p.id === first.parameterId);
      if (original?.size === 2) specifications[0] = { ...original, id: weightsId, initial: previousValues(original.id) ?? original.initial };
    } else if (probabilities.length === 2 && probabilities.every(e => e.kind === "constant")) {
      specifications[0]!.fixed = probabilities.map(e => e.kind === "constant" ? e.value : 0);
    }
  }
  model.parameters = [...model.parameters.filter(p => !specifications.some(s => s.id === p.id)), ...specifications];
  const latentFactorId = `factor:${id}`, responseFactorId = old?.id ?? `factor:${observedId}`;
  if (old) for (const edge of old.relationIds) delete model.relations?.[edge];
  model.factors[latentFactorId] = { id: latentFactorId, nodeId: id, conditionalOn: [], relationIds: [],
    distribution: { family: "categorical", probabilities: [p(weightsId, c(0)), p(weightsId, c(1))] } };
  model.factors[responseFactorId] = { id: responseFactorId, nodeId: observedId, conditionalOn: [id], relationIds: [relationId],
    ...(old?.plateId ? { plateId: old.plateId } : {}), distribution: { family: "normal", location: p(meansId, { kind: "variable", variableId: id }), scale: p(scalesId, { kind: "variable", variableId: id }) } };
  document.analystNodeIds = [...new Set([...(document.analystNodeIds ?? document.graph.nodes.map(n => n.id)), id])];
  document.scenario.valueSources ??= {};
  document.scenario.valueSources[id] = { kind: "unassigned" };
  document.scenario.runBindings = document.scenario.runBindings?.filter(b => !b.factorIds.some(f => f === latentFactorId || f === responseFactorId));
  return document.data.attachments.some(a => a.nodeId === observedId) ? stepManualEm(document, [id, observedId], "initialize") : document;
}

function components(spec: NormalMixtureGraph, point: Record<string, number[]>): GaussianComponent[] {
  const weights = point[spec.weightsId], means = point[spec.meansId], scales = point[spec.scalesId];
  if (!weights || !means || !scales || [...weights, ...means, ...scales].some(v => !Number.isFinite(v)) ||
      weights.length !== 2 || means.length !== 2 || scales.length !== 2 || weights.some(w => w <= 0) || scales.some(s => s <= 0) || Math.abs(weights[0]! + weights[1]! - 1) > 1e-10) {
    throw new Error("Supply two finite means, positive SDs, and positive weights summing to 1.");
  }
  return [0, 1].map(k => ({ weight: weights[k]!, mean: [means[k]!], covariance: [[scales[k]! ** 2]] }));
}

function emInputs(document: ModelDocument, nodeIds: string[]) {
  const spec = nodeIds.map(id => normalMixtureGraph(document.dgp.statisticalModel, id)).find(Boolean);
  if (!spec) throw new Error("Manual EM supports a two-category latent parent and one Normal observation with category-specific mean and SD.");
  if (!document.graph.edges.some(e => e.kind === "directed" && e.source === spec.latentId && e.target === spec.observedId)) throw new Error("Restore the component → observation connection or change the distribution.");
  if (nodeIds.length !== 2 || !nodeIds.includes(spec.latentId)) throw new Error(`Select ${spec.latentId} and ${spec.observedId} together for EM.`);
  if (document.data.attachments.some(a => a.nodeId === spec.latentId)) throw new Error("Manual EM requires unobserved component membership.");
  const compilation = compileGraphInference(document, nodeIds);
  if (compilation.selection.factorIds.length !== 2 || compilation.selection.parameterIds.some(id => !spec.parameterIds.includes(id))) throw new Error("Manual EM is not implemented for additional factors or shared parameters.");
  const observation = compilation.model.variables.find(v => v.id === spec.observedId)!.observation!;
  const dataset = compilation.data[observation.datasetId]!;
  const column = dataset.columns.indexOf(observation.column);
  const rows = dataset.rows.map(row => [row[column]!]);
  if (rows.length < 2) throw new Error("At least two complete observations are required.");
  const original = datasetFor(document, observation.datasetId);
  const originalColumn = original?.columns.indexOf(observation.column) ?? -1;
  const rowIndexes = original ? original.rows.flatMap((row, i) => Number.isFinite(row[originalColumn]) ? [i] : []) : rows.map((_, i) => i);
  const dataSignature = fingerprint({ observation, rows, rowIndexes, excluded: compilation.selection.excludedRows, attachments: compilation.selection.attachmentIds });
  return { spec, compilation, rows, rowIndexes, dataSignature };
}

export function inspectManualEm(document: ModelDocument, nodeIds: string[]) {
  try {
    const input = emInputs(document, nodeIds);
    const binding = document.scenario.runBindings?.find(b => b.em && b.factorIds.includes(input.spec.factorIds[1]!));
    const valid = binding && !binding.stale && binding.compatibilitySignature === input.compilation.compatibilitySignature && binding.em!.dataSignature === input.dataSignature;
    const supplied = modelParameterPoint(document);
    const point = Object.fromEntries(input.spec.parameterIds.map(id => {
      const parameter = document.dgp.statisticalModel!.parameters.find(p => p.id === id)!;
      const value = parameter.fixed ?? supplied[id] ?? parameter.initial;
      return [id, Array.isArray(value) ? value.slice() : [value as number]];
    }));
    const score = gaussianExpectation(input.rows, components(input.spec, point)).logLikelihood;
    const state: ManualEmState = valid ? binding.em! : { nodeIds: nodeIds.slice(), dataSignature: input.dataSignature, initialPoint: structuredClone(point), iteration: 0, phase: "expectation", logLikelihood: score, converged: false };
    return { ...input, point, state, binding, error: null };
  } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
}

function installPoint(document: ModelDocument, input: Exclude<ReturnType<typeof inspectManualEm>, { error: string }>, point: Record<string, number[]>, state: ManualEmState): ModelDocument {
  const next = structuredClone(document), { spec, compilation } = input;
  const binding: ScenarioRunBinding = { id: `manual-em:${spec.observedId}`, runId: `manual-em:${spec.observedId}`,
    artifactHash: `em-${fingerprint({ point, state })}`, factorIds: spec.factorIds, parameterIds: spec.parameterIds,
    compatibilitySignature: compilation.compatibilitySignature, realization: "point", point: structuredClone(point), em: structuredClone(state) };
  next.scenario.runBindings = [...(next.scenario.runBindings ?? []).filter(b => !b.parameterIds.some(id => spec.parameterIds.includes(id)) && !b.factorIds.some(id => spec.factorIds.includes(id))), binding];
  next.scenario.valueSources ??= {};
  for (const nodeId of state.nodeIds) {
    const source = next.scenario.valueSources[nodeId];
    if ((!source || source.kind === "unassigned") && !next.data.attachments.some(a => a.nodeId === nodeId) || source?.kind === "statistical_model" || source?.kind === "fitted_model") {
      next.scenario.valueSources[nodeId] = { kind: "fitted_model", factorId: Object.values(next.dgp.statisticalModel!.factors).find(f => f.nodeId === nodeId)!.id };
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

/** One explicit click, one scientific transaction. Never recomputes a hidden E-step after M. */
export function stepManualEm(document: ModelDocument, nodeIds: string[], action: "expectation" | "maximization" | "reset" | "initialize"): ModelDocument {
  const input = inspectManualEm(document, nodeIds);
  if (input.error !== null) throw new Error(input.error);
  const state = structuredClone(input.state), point = structuredClone(input.point);
  if (action === "initialize") return installPoint(document, input, point, state);
  if (action === "reset") {
    const initial = structuredClone(state.initialPoint);
    return installPoint(document, input, initial, { ...state, iteration: 0, phase: "expectation", lastE: undefined, change: undefined, converged: false,
      logLikelihood: gaussianExpectation(input.rows, components(input.spec, initial)).logLikelihood });
  }
  if (action !== state.phase) throw new Error(`Run the ${state.phase === "expectation" ? "E" : "M"}-step first.`);
  if (action === "expectation") {
    const e = gaussianExpectation(input.rows, components(input.spec, point));
    state.lastE = { iteration: state.iteration, weights: e.weights, masses: [0, 1].map(k => e.weights.reduce((sum, r) => sum + r[k]!, 0)), inputPoint: structuredClone(point) };
    state.phase = "maximization";
  } else {
    const e = state.lastE!;
    const fixed = (id: string) => document.dgp.statisticalModel!.parameters.find(p => p.id === id)!.fixed !== undefined;
    const updated = [0, 1].map(k => estimateGaussian(input.rows, e.weights.map(r => r[k]!), 0, fixed(input.spec.meansId) ? [point[input.spec.meansId]![k]!] : undefined));
    if (!fixed(input.spec.weightsId)) point[input.spec.weightsId] = updated.map(c => c.weight);
    if (!fixed(input.spec.meansId)) point[input.spec.meansId] = updated.map(c => c.mean[0]!);
    if (!fixed(input.spec.scalesId)) point[input.spec.scalesId] = updated.map(c => Math.sqrt(c.covariance[0]![0]!));
    const score = gaussianExpectation(input.rows, components(input.spec, point)).logLikelihood;
    const change = score - state.logLikelihood;
    if (change < -1e-10) throw new Error("The update decreased the observed likelihood. Previous parameters were kept.");
    Object.assign(state, { phase: "expectation", iteration: state.iteration + 1, logLikelihood: score, change, converged: Math.abs(change) < 1e-10 });
  }
  return installPoint(document, input, point, state);
}

export function editManualEmParameter(document: ModelDocument, nodeIds: string[], parameterId: string, values: number[]): ModelDocument {
  const input = inspectManualEm(document, nodeIds);
  if (input.error !== null) throw new Error(input.error);
  if (!input.spec.parameterIds.includes(parameterId)) throw new Error("Parameter is outside this EM model.");
  const next = structuredClone(document);
  const parameter = next.dgp.statisticalModel!.parameters.find(p => p.id === parameterId)!;
  if (parameter.fixed !== undefined) parameter.fixed = values;
  else parameter.initial = values;
  next.scenario.runBindings = next.scenario.runBindings?.filter(b => !b.factorIds.some(id => input.spec.factorIds.includes(id)));
  for (const id of input.spec.parameterIds) {
    const p = next.dgp.statisticalModel!.parameters.find(p => p.id === id)!;
    if (p.fixed === undefined) p.initial = id === parameterId ? values : input.point[id];
  }
  return stepManualEm(next, nodeIds, "initialize");
}
