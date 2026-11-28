import { suppliedModelParameters, normalMixtureGraph } from "@nudagitty/core";
import type { ModelDocument, StatisticalJointTermIntent } from "@nudagitty/core";

export const jointFunctionLabel = (term: StatisticalJointTermIntent) => term.form === "sine_product"
  ? `sin(π·${term.sourceNodeIds.join("·")})` : term.sourceNodeIds.join("·");

export function modelSummary(document: ModelDocument, nodeId: string) {
  const model = document.dgp.statisticalModel;
  const factor = Object.values(model?.factors ?? {}).find(f => f.nodeId === nodeId);
  if (!model || !factor) return null;
  const point = suppliedModelParameters(document);
  const value = (id: string | undefined) => id && point[id]?.length === 1 ? Number(point[id]![0]!.toPrecision(4)).toString() : "?";
  const form = factor.form;
  const family = factor.distribution.family.replaceAll("_", " ");
  const link = form?.kind !== "linear_response" ? "—" : ["bernoulli_logit", "beta_logit_mean"].includes(form.family) ? "logistic"
    : ["poisson_log", "gamma_log_mean", "exponential_log_mean"].includes(form.family) ? "exp"
    : form.locationTransform ?? (form.family === "lognormal" ? "log location" : "identity");
  const relations = factor.omitParents ? [] : Object.values(model.relations ?? {}).filter(r => r.factorId === factor.id);
  const terms = relations.map(r => {
    const x = r.basis.center === 0 ? r.sourceNodeId : `(${r.sourceNodeId} − ${r.basis.center})`;
    const expression = r.coefficientParameterIds.map((id, i) => r.basis.kind === "indicator" ? `${value(id)}·I(${r.sourceNodeId} = ${r.basis.levels[i]})` : `${value(id)}·${x}${r.basis.kind === "square" || i === 1 ? "²" : ""}`).join(" + ");
    return { id: r.edgeId, expression };
  });
  const joints = (factor.omitParents ? [] : factor.jointTerms ?? []).map(t => ({ id: t.id, expression: `${value(t.coefficientParameterId)}·${jointFunctionLabel(t)}` }));
  const noise = form?.kind !== "linear_response" ? family === "uniform" ? "range" : "distribution"
    : form.scaleParameterId ? `σ ${factor.scaleRelations?.length ? "f(parents)" : form.scaleTransform ? `exp(${value(form.scaleParameterId)})` : value(form.scaleParameterId)}`
    : form.shapeParameterId ? `shape ${value(form.shapeParameterId)}`
    : form.precisionParameterId ? `precision ${value(form.precisionParameterId)}` : family;
  const intercept = form?.kind === "linear_response" && !form.omitIntercept ? value(form.interceptParameterId) : null;
  return { factor, form, family, link, noise, terms, joints, intercept,
    expression: [intercept, ...terms.map(t => t.expression), ...joints.map(t => t.expression)].filter(Boolean).join(" + ").replaceAll("+ -", "− ") || (form?.kind === "linear_response" && form.omitIntercept ? "0" : "") };
}

export function modelEdgeLabel(document: ModelDocument, edgeId: string): string {
  const edge = document.graph.edges.find(e => e.id === edgeId);
  if (!edge) return "";
  const mixture = normalMixtureGraph(document.dgp.statisticalModel, edge.target);
  if (mixture?.latentId === edge.source) return `μ[${edge.source}], σ[${edge.source}]`;
  const summary = modelSummary(document, edge.target);
  if (summary?.factor.omitParents) return "not used";
  const term = document.dgp.statisticalModel?.relations?.[edgeId];
  const scale = summary?.factor.scaleRelations?.find(r => r.edgeId === edgeId);
  const joint = summary?.factor.jointTerms?.find(t => t.sourceNodeIds.includes(edge.source));
  const point = suppliedModelParameters(document);
  if (scale) return [term && `μ ${term.coefficientParameterIds.map(id => point[id] ? Number(point[id]![0]!.toPrecision(3)) : "?").join(", ")}`, `σ ${scale.coefficientParameterIds.map(id => point[id] ? Number(point[id]![0]!.toPrecision(3)) : "?").join(", ")}`].filter(Boolean).join(" · ");
  if (term) return `${term.coefficientParameterIds.map(id => point[id] ? Number(point[id]![0]!.toPrecision(3)) : "?").join(", ")}${term.basis.kind === "square" ? " · x²" : term.basis.kind === "quadratic" ? " · x,x²" : ""}`;
  return joint ? "joint ↳" : "?";
}

/** Legacy equation-only models keep their existing SEM geometry and controls. */
export function hasModelJunction(document: ModelDocument, nodeId: string): boolean {
  if (normalMixtureGraph(document.dgp.statisticalModel, nodeId)) return false;
  return Boolean(document.referenceDgp || Object.values(document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === nodeId) ||
    ["unassigned", "preserve_rows", "resample_rows"].includes(document.scenario.valueSources?.[nodeId]?.kind ?? "") ||
    document.dgp.nodeSources[nodeId]?.kind === "empirical");
}
