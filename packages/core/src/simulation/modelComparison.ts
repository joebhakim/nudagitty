import { documentObservedData } from "../data/observedData";
import { modelFacetDocument } from "../model/modelFacets";
import { unspecifiedFactorParents } from "../model/statisticalModel";
import type { ModelDocument, ModelFacet } from "../model/types";
import { distributionExpressions } from "../probabilistic/distributions";
import { expressionParameterIds, expressionVariableIds } from "../probabilistic/expression";
import { distributionMoments } from "./factorDistributions";
import { suppliedModelParameters } from "./referenceDgp";

export interface ModelPredictionComparison {
  nodeId: string;
  rows: number;
  excludedRows: number;
  values: Array<{ observed: number; predictions: Partial<Record<ModelFacet, number>> }>;
  models: Record<ModelFacet, { reason: string | null; stale?: boolean; rmse?: number; rSquared?: number; meanResidual?: number }>;
}

/** Compare conditional means at the same recorded inputs. No resampling, bins, or refitting. */
export function modelPredictionComparison(document: ModelDocument, nodeId: string): ModelPredictionComparison {
  const observed = documentObservedData(document);
  const target = observed.column(nodeId);
  const asset = target ? observed.resolve(target) : null;
  const models: ModelPredictionComparison["models"] = { dgp: { reason: null }, analyst: { reason: null } };
  const candidates = (["dgp", "analyst"] as const).flatMap(facet => {
    const view = modelFacetDocument(document, facet);
    const factor = Object.values(view.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === nodeId);
    const fail = (reason: string) => { models[facet] = { reason }; return []; };
    if (!factor || facet === "dgp" && !document.referenceDgp) return fail("No model specified.");
    if (view.scenario.runBindings?.some(b => b.stale && b.factorIds.includes(factor.id))) models[facet].stale = true;
    const unspecified = unspecifiedFactorParents(view, factor);
    if (unspecified.length) return fail(`Specify contributions for ${unspecified.join(", ")} or remove their arrows.`);
    if (!target || !asset) return fail("No observed outcome column.");
    const expressions = distributionExpressions(factor.distribution), parameters = suppliedModelParameters(view);
    if (expressions.some(e => [...expressionParameterIds(e)].some(id => !parameters[id]))) {
      if (view.scenario.runBindings?.some(binding => binding.factorIds.includes(factor.id) && !binding.point)) return fail("Posterior-draw comparisons are not implemented here; use a point fit or fixed parameters.");
      return fail(facet === "analyst" ? "Fit this specification to compare its predictions." : "Supply all reference parameters.");
    }
    const parentIds = [...new Set(expressions.flatMap(e => [...expressionVariableIds(e)]))];
    const parents = parentIds.map(id => observed.column(id));
    if (parents.some(p => !p || p.datasetId !== target.datasetId) || view.graph.nodes.some(n => parentIds.includes(n.id) && n.roles.latent)) return fail("Aligned observed inputs are required; latent-input prediction is not implemented here.");
    return [{ facet, factor, parameters, parents, parentIds }];
  });
  const values: ModelPredictionComparison["values"] = [];
  for (const row of asset?.dataset.rows ?? []) {
    if (!Number.isFinite(row[target!.dataColumn]) || candidates.some(c => c.parents.some(p => !Number.isFinite(row[p!.dataColumn])))) continue;
    const predictions: Partial<Record<ModelFacet, number>> = {};
    for (const candidate of candidates) {
      try {
        const variables = Object.fromEntries(candidate.parentIds.map((id, i) => [id, row[candidate.parents[i]!.dataColumn]!]));
        const moments = distributionMoments(candidate.factor.distribution, { variables, parameters: candidate.parameters });
        if (!moments || !Number.isFinite(moments.mean)) models[candidate.facet] = { reason: "This distribution has no finite supported mean." };
        else predictions[candidate.facet] = moments.mean;
      } catch { models[candidate.facet] = { reason: "Cannot evaluate this model on the recorded inputs." }; }
    }
    values.push({ observed: row[target!.dataColumn]!, predictions });
  }
  const mean = values.reduce((sum, v) => sum + v.observed, 0) / values.length;
  const tss = values.reduce((sum, v) => sum + (v.observed - mean) ** 2, 0);
  for (const facet of ["dgp", "analyst"] as const) {
    if (!models[facet].reason && values.length && values.every(v => v.predictions[facet] !== undefined)) {
      const residuals = values.map(v => v.observed - v.predictions[facet]!);
      const sse = residuals.reduce((sum, r) => sum + r * r, 0);
      models[facet] = { ...models[facet], reason: null, rmse: Math.sqrt(sse / values.length), ...(tss > 0 ? { rSquared: 1 - sse / tss } : {}), meanResidual: residuals.reduce((a, b) => a + b, 0) / values.length };
    } else if (!values.length && !models[facet].reason) models[facet] = { reason: "No complete rows." };
  }
  return { nodeId, rows: values.length, excludedRows: (asset?.dataset.rows.length ?? 0) - values.length, values, models };
}
