import type { ModelDocument } from "../../model/types";
import { unspecifiedFactorParents } from "../../model/statisticalModel";
import { distributionExpressions } from "../../probabilistic/distributions";
import { expressionParameterIds, expressionVariableIds } from "../../probabilistic/expression";
import { distributionMoments } from "../../simulation/factorDistributions";
import { suppliedModelParameters } from "../../simulation/referenceDgp";
import type { EstimationModels, ModelInput } from "./models";

/** Point predictions from the authored canvas factors. Starting values are never estimates. */
export function canvasEstimationModels(document: ModelDocument, treatments: string[], outcome: string): EstimationModels {
  const parameters = suppliedModelParameters(document);
  const treatment = treatments[0];
  const descendants = new Set(treatments);
  let changed = true;
  while (changed) { changed = false; for (const e of document.graph.edges) if (e.kind === "directed" && descendants.has(e.source) && !descendants.has(e.target)) { descendants.add(e.target); changed = true; } }
  const resolve = (id: string, propensity: boolean): ModelInput<{ predict(row: Record<string, number>, assignment: Map<string, number> | null): number }> => {
    const factor = Object.values(document.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === id);
    const expressions = factor ? distributionExpressions(factor.distribution) : [];
    const parents = [...new Set(expressions.flatMap(e => [...expressionVariableIds(e)]))];
    const specification = factor ? { nodeId: id, inputs: parents } : undefined;
    const fail = (reason: string) => ({ ok: false as const, reason: `${id}: ${reason}`, specification });
    if (!factor) return fail("Specify a model on this variable first.");
    const unspecified = unspecifiedFactorParents(document, factor);
    if (unspecified.length) return fail(`Specify contributions for ${unspecified.join(", ")} or remove their arrows.`);
    if (propensity && factor.distribution.family !== "bernoulli") return fail("The treatment model must be Bernoulli for binary weighting.");
    if (parents.some(p => p === id || p === outcome || document.graph.nodes.find(n => n.id === p)?.roles.latent || descendants.has(p) && p !== treatment)) return fail("Only observed baseline inputs are supported for this analysis; mediation, latent inputs and sequential treatments need separate estimators.");
    if (expressions.some(e => [...expressionParameterIds(e)].some(p => !parameters[p]))) return fail("Fit the current specification or supply fixed parameter values. Starting values and stale fits are not used.");
    return { ok: true, specification, description: `Canvas ${id}: ${factor.form?.kind === "linear_response" ? factor.form.family : factor.distribution.family}; fixed or active fitted parameters.`, model: {
      predict: (row, assignment) => {
        const variables = { ...row, ...Object.fromEntries(assignment ?? []) };
        if (parents.some(p => !Number.isFinite(variables[p]))) return NaN;
        try { return distributionMoments(factor.distribution, { variables, parameters })?.mean ?? NaN; } catch { return NaN; }
      }
    } };
  };
  const p = treatments.length === 1 && treatment ? resolve(treatment, true) : { ok: false as const, reason: "Canvas weighting requires one binary treatment." };
  return { source: "canvas", outcome: resolve(outcome, false), propensity: p.ok
    ? { ok: true, specification: p.specification, description: p.description, model: { probability: (id, row) => id === treatment ? p.model.predict(row, null) : NaN } } : p };
}
