import { applyDgpCommand } from "../model/commands";
import { mergeStatisticalModels, replaceStatisticalFactorFamily } from "../model/statisticalModel";
import type { EditableStatisticalFamily } from "../model/statisticalModel";
import type { ModelDocument, StatisticalModelIntent } from "../model/types";
import type { VariableValueType } from "../graph/types";
import { compileProbabilisticModel } from "./compiler";
import { distributionExpressions } from "./distributions";
import { evaluateExpression, expressionParameterIds, expressionVariableIds } from "./expression";
import { bindInferenceRun, compileGraphInference, datasetFor } from "./graphDocument";
import { fingerprint, mean, quantile } from "./math";
import type { DistributionSpec, InferenceRun, ParameterSpec } from "./types";

export const MARGINAL_FAMILY_LABELS: Record<EditableStatisticalFamily, string> = {
  normal: "Normal", student_t: "Student t", laplace: "Laplace", lognormal: "Lognormal",
  bernoulli_logit: "Bernoulli", poisson_log: "Poisson", gamma_log_mean: "Gamma",
  exponential_log_mean: "Exponential", beta_logit_mean: "Beta", normal_mixture: "Two-component Normal mixture"
};

export function marginalFamilies(kind: VariableValueType): EditableStatisticalFamily[] {
  switch (kind) {
    case "continuous": return ["normal", "student_t", "laplace", "normal_mixture"];
    case "binary": return ["bernoulli_logit"];
    case "count": return ["poisson_log"];
    case "positive": return ["lognormal", "gamma_log_mean", "exponential_log_mean"];
    case "proportion": return ["beta_logit_mean"];
    default: return [];
  }
}

function parameterIds(model: StatisticalModelIntent | undefined, distribution: DistributionSpec | undefined): Set<string> {
  const ids = new Set(distribution ? distributionExpressions(distribution).flatMap(e => [...expressionParameterIds(e)]) : []);
  for (const id of ids) {
    const prior = model?.parameters.find(p => p.id === id)?.prior;
    if (prior) for (const e of distributionExpressions(prior.distribution)) for (const parent of expressionParameterIds(e)) ids.add(parent);
  }
  return ids;
}

/** Read-only eligibility and a fingerprint of the target's inputs, excluding unrelated layout/edits. */
export function inspectMarginalModel(document: ModelDocument, nodeId: string) {
  const node = document.graph.nodes.find(n => n.id === nodeId);
  const attachment = document.data.attachments.find(a => a.nodeId === nodeId);
  const dataset = attachment ? datasetFor(document, attachment.datasetId) : undefined;
  const column = attachment && dataset ? dataset.columns.indexOf(attachment.column) : -1;
  const raw = dataset && column >= 0 ? dataset.rows.map(row => row[column]!) : [];
  const values = raw.filter(Number.isFinite);
  const model = document.dgp.statisticalModel;
  const factor = Object.values(model?.factors ?? {}).find(f => f.nodeId === nodeId);
  const ids = parameterIds(model, factor?.distribution);
  const parameters = model?.parameters.filter(p => ids.has(p.id)) ?? [];
  const source = document.scenario.valueSources?.[nodeId];
  const bindings = (document.scenario.runBindings ?? []).filter(b => b.factorIds.includes(factor?.id ?? "") || b.parameterIds.some(id => ids.has(id)));
  const parentEdges = document.graph.edges.filter(e => e.target === nodeId && e.kind === "directed" && document.dgp.edgeRealizations[e.id]?.kind === "equation");
  const families = node ? marginalFamilies(node.variable.valueType) : [];
  let reason: string | null = null;
  if (!node || node.roles.latent || !attachment) reason = "Select an observed variable with an attached column.";
  else if (parentEdges.length || factor?.conditionalOn.length || factor && distributionExpressions(factor.distribution).some(e => expressionVariableIds(e).size > 0)) reason = "This variable has model parents. Use Fit model for conditional fitting.";
  else if (source?.kind === "distribution_source" || (!source && document.dgp.nodeSources[nodeId]?.kind === "copula")) reason = "This variable belongs to a joint source. Edit it in Distribution sources.";
  else if (bindings.some(b => b.factorIds.some(id => id !== factor?.id)) || Object.values(model?.factors ?? {}).some(f => f.nodeId !== nodeId && [...parameterIds(model, f.distribution)].some(id => ids.has(id)))) reason = "This law shares a fit or parameters with other variables. Use Fit model to edit them together.";
  else if (factor && !factor.form) reason = "This variable has a custom probability law. Edit it in Fit model.";
  else if (!families.length) reason = "Use the existing model editor for this variable kind.";
  const signature = fingerprint({ documentId: document.id, nodeId, kind: node?.variable.valueType, latent: node?.roles.latent,
    attachment, dataset, factor, parameters, parentEdges, source, bindings, nodeSource: document.dgp.nodeSources[nodeId],
    equation: document.dgp.nodeEquations[nodeId] });
  const currentModel: StatisticalModelIntent | null = factor && model ? {
    schemaVersion: 2, parameters: structuredClone(parameters), factors: { [factor.id]: structuredClone(factor) },
    plates: structuredClone(model.plates.filter(p => p.id === factor.plateId)), relations: {}
  } : null;
  return { node, attachment, factor, currentModel, families, values, excluded: raw.length - values.length, reason, signature, binding: bindings[0] };
}

export interface MarginalModelDraft {
  nodeId: string;
  baselineSignature: string;
  model: StatisticalModelIntent;
}

export function createMarginalDraft(document: ModelDocument, nodeId: string, family?: EditableStatisticalFamily): MarginalModelDraft {
  const info = inspectMarginalModel(document, nodeId);
  if (info.reason) throw new Error(info.reason);
  const currentFamily = info.factor?.form?.kind === "normal_mixture" ? "normal_mixture" : info.factor?.form?.family;
  if ((!family || family === currentFamily) && info.currentModel) {
    const model = structuredClone(info.currentModel);
    // Refit from the active point, without turning estimates into fixed parameters.
    for (const p of model.parameters) if (p.fixed === undefined && info.binding?.point?.[p.id]) {
      p.initial = (p.size ?? 1) === 1 ? info.binding.point[p.id]![0] : [...info.binding.point[p.id]!];
    }
    return { nodeId, baselineSignature: info.signature, model };
  }
  if (!family || !info.families.includes(family)) throw new Error("Choose a distribution compatible with this variable.");
  const x = info.values, average = x.length ? mean(x) : 0;
  const variance = x.length ? mean(x.map(v => (v - average) ** 2)) : 1;
  const sd = Math.sqrt(variance) || 1;
  const logValues = x.filter(v => v > 0).map(Math.log);
  const logMean = logValues.length ? mean(logValues) : 0;
  const logSd = logValues.length ? Math.sqrt(mean(logValues.map(v => (v - logMean) ** 2))) || 1 : 1;
  const probability = Math.min(1 - 0.5 / Math.max(1, x.length), Math.max(0.5 / Math.max(1, x.length), average));
  const location = family === "lognormal" ? logMean : family === "laplace" ? (x.length ? quantile([...x].sort((a, b) => a - b), 0.5) : 0)
    : family === "bernoulli_logit" || family === "beta_logit_mean" ? Math.log(probability / (1 - probability))
    : ["poisson_log", "gamma_log_mean", "exponential_log_mean"].includes(family) ? Math.log(Math.max(average, 0.5 / Math.max(1, x.length))) : average;
  const scale = family === "lognormal" ? logSd : family === "student_t" ? sd * Math.sqrt(3 / 5)
    : family === "laplace" && x.length ? mean(x.map(v => Math.abs(v - location))) || 1 : sd;
  const locationId = `marginal:${nodeId}:location`, scaleId = `marginal:${nodeId}:scale`;
  const p = (parameterId: string) => ({ kind: "parameter" as const, parameterId });
  const factorId = info.factor?.id ?? `factor:${nodeId}`, plateId = `plate:${info.attachment!.datasetId}`;
  const locationLabel = family === "normal" ? "Mean" : family === "lognormal" ? "Log mean"
    : ["bernoulli_logit", "beta_logit_mean"].includes(family) ? "Log odds"
    : ["poisson_log", "gamma_log_mean", "exponential_log_mean"].includes(family) ? "Log mean" : "Location";
  const base: StatisticalModelIntent = { schemaVersion: 2, relations: {}, plates: [{ id: plateId, kind: "iid_rows", datasetId: info.attachment!.datasetId }],
    parameters: [
      { id: locationId, label: locationLabel, domain: { kind: "real" }, initial: location },
      { id: scaleId, label: family === "normal" ? "SD" : family === "lognormal" ? "Log SD" : "Scale", domain: { kind: "positive" }, initial: scale }
    ],
    factors: { [factorId]: { id: factorId, nodeId, plateId, conditionalOn: [], relationIds: [],
      form: { kind: "linear_response", family: "normal", interceptParameterId: locationId, scaleParameterId: scaleId },
      distribution: { family: "normal", location: p(locationId), scale: p(scaleId) } } }
  };
  const model = replaceStatisticalFactorFamily(base, nodeId, family, { mean: average, sd });
  const used = parameterIds(model, model.factors[factorId]!.distribution);
  model.parameters = model.parameters.filter(parameter => used.has(parameter.id));
  const form = model.factors[factorId]!.form;
  if (form?.kind === "linear_response") {
    const initialize = (id: string | undefined, label: string, value: number) => {
      const parameter = model.parameters.find(p => p.id === id);
      if (parameter) { parameter.label = label; parameter.initial = value; }
    };
    initialize(form.shapeParameterId, "Shape", variance > 0 ? Math.max(0.1, average ** 2 / variance) : 2);
    initialize(form.precisionParameterId, "Precision", variance > 0 ? Math.max(0.1, probability * (1 - probability) / variance - 1) : 4);
    initialize(form.degreesOfFreedomParameterId, "Degrees of freedom", 5);
  } else if (form?.kind === "normal_mixture") {
    for (const [id, label] of [[form.weightParameterId, "Component 1 weight"], [form.meansParameterId, "Component means"], [form.scalesParameterId, "Component SDs"]]) model.parameters.find(p => p.id === id)!.label = label;
  }
  return { nodeId, baselineSignature: info.signature, model };
}

/** Build a provisional document, or rebase an accepted draft onto the latest unrelated edits. */
export function prepareMarginalDocument(document: ModelDocument, draft: MarginalModelDraft): ModelDocument {
  const info = inspectMarginalModel(document, draft.nodeId);
  if (info.reason) throw new Error(info.reason);
  if (info.signature !== draft.baselineSignature) throw new Error("This variable or its data changed. Discard the draft and try again.");
  const base: StatisticalModelIntent = structuredClone(document.dgp.statisticalModel ?? { schemaVersion: 2, factors: {}, parameters: [], plates: [], relations: {} });
  const oldIds = parameterIds(base, info.factor?.distribution);
  base.parameters = base.parameters.filter(p => !oldIds.has(p.id));
  if (info.factor) delete base.factors[info.factor.id];
  const result = applyDgpCommand(document, { kind: "set_statistical_model", model: mergeStatisticalModels(base, draft.model) });
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}

export function validateMarginalData(document: ModelDocument, draft: MarginalModelDraft, estimating = true): void {
  const { values } = inspectMarginalModel(document, draft.nodeId);
  if (!values.length) throw new Error("No finite observations are available to fit.");
  const factor = Object.values(draft.model.factors)[0]!;
  const family = factor.distribution.family;
  if (["lognormal", "gamma", "exponential"].includes(family) && values.some(v => v <= 0)) throw new Error("This distribution needs strictly positive observations.");
  if (family === "beta" && values.some(v => v <= 0 || v >= 1)) throw new Error("Beta needs observations strictly between 0 and 1.");
  if (family === "bernoulli" && values.some(v => v !== 0 && v !== 1)) throw new Error("Bernoulli needs observations equal to 0 or 1.");
  if (family === "poisson" && values.some(v => v < 0 || !Number.isInteger(v))) throw new Error("Poisson needs nonnegative integer observations.");
  if (estimating && !["bernoulli", "poisson", "exponential"].includes(family) && values.every(v => v === values[0]) && draft.model.parameters.some(p => p.fixed === undefined && p.domain.kind === "positive")) throw new Error("Identical observations do not identify a finite spread for this fit. Fix the spread in Parameters or choose another law.");
}

export function acceptMarginalModel(document: ModelDocument, draft: MarginalModelDraft, run?: InferenceRun, artifactHash?: string): ModelDocument {
  validateMarginalData(document, draft, Boolean(run));
  const prepared = prepareMarginalDocument(document, draft);
  const compilation = compileGraphInference(prepared, [draft.nodeId]);
  const compiled = compileProbabilisticModel(compilation.model, compilation.data);
  if (run) {
    if (!run.diagnostics.converged || run.status !== "completed" || !Number.isFinite(compiled.logLikelihood(run.point))) throw new Error("The fit did not converge to valid parameters. The current model is unchanged.");
    if (run.compatibilitySignature !== compilation.compatibilitySignature || run.dataFingerprint !== compiled.dataFingerprint || !artifactHash) throw new Error("The fit no longer matches this model or its data. Fit again.");
    const distribution = Object.values(draft.model.factors)[0]!.distribution;
    if (distribution.family === "mixture") {
      const x = inspectMarginalModel(document, draft.nodeId).values, center = mean(x);
      const tolerance = Math.sqrt(Number.EPSILON * mean(x.map(v => (v - center) ** 2)));
      if (distribution.components.some(c => c.family === "normal" && evaluateExpression(c.scale, { parameters: run.point, variables: {} }) <= tolerance)) throw new Error("A mixture component collapsed to a point. Fix its SD in Parameters before fitting again.");
    }
    const bound = bindInferenceRun(prepared, run, compilation.selection, compilation.compatibilitySignature, artifactHash, "point");
    if (!bound.ok) throw new Error(bound.conflict);
    return bound.document;
  }
  if (compilation.model.parameters.some(p => p.fixed === undefined)) throw new Error("Fit the free parameters before applying this model.");
  const parameters = compiled.constrain(compiled.initialUnconstrained);
  if (!Number.isFinite(compiled.logLikelihood(parameters))) throw new Error("These parameters do not define a valid law for the observations.");
  prepared.scenario.valueSources ??= {};
  prepared.scenario.valueSources[draft.nodeId] = { kind: "statistical_model", factorId: compilation.selection.factorIds[0]! };
  return prepared;
}

/** Display distribution parameters in their natural units, rather than backend predictor coordinates. */
export function marginalParameterSummary(distribution: DistributionSpec, parameters: Record<string, number[]>): Array<{ label: string; value: number }> {
  const e = (expression: Parameters<typeof evaluateExpression>[0]) => evaluateExpression(expression, { parameters, variables: {} });
  const entries = (pairs: Array<[string, number]>) => pairs.map(([label, value]) => ({ label, value }));
  switch (distribution.family) {
    case "normal": return entries([["Mean", e(distribution.location)], ["SD", e(distribution.scale)]]);
    case "student_t": return entries([["Location", e(distribution.location)], ["Scale", e(distribution.scale)], ["Degrees of freedom", e(distribution.degreesOfFreedom)]]);
    case "laplace": return entries([["Location", e(distribution.location)], ["Scale", e(distribution.scale)]]);
    case "lognormal": return entries([["Log mean", e(distribution.logLocation)], ["Log SD", e(distribution.logScale)]]);
    case "bernoulli": return entries([["Probability", e(distribution.probability)]]);
    case "poisson": case "exponential": return entries([["Rate", e(distribution.rate)]]);
    case "gamma": return entries([["Shape", e(distribution.shape)], ["Rate", e(distribution.rate)]]);
    case "beta": return entries([["Alpha", e(distribution.alpha)], ["Beta", e(distribution.beta)]]);
    case "mixture": return distribution.components.flatMap((component, i) => [
      { label: `Component ${i + 1} weight`, value: e(distribution.weights[i]!) },
      ...marginalParameterSummary(component, parameters).map(entry => ({ ...entry, label: `Component ${i + 1} ${entry.label.toLowerCase()}` }))
    ]);
    default: return [];
  }
}

export function fixedOrInitialParameters(parameters: ParameterSpec[]): Record<string, number[]> {
  return Object.fromEntries(parameters.map(p => [p.id, Array.isArray(p.fixed ?? p.initial) ? (p.fixed ?? p.initial) as number[] : [Number(p.fixed ?? p.initial)]]));
}
