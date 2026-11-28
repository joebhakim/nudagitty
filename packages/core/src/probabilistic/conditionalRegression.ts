import { gaussianRegressionMle } from "./gaussianRegression";
import { bernoulliRegressionMle } from "./bernoulliRegression";
import { distributionExpressions } from "./distributions";
import { expressionParameterIds, expressionVariableIds } from "./expression";
import type { ModelData, ProbabilisticModel } from "./types";

/** Independent conditional likelihoods factorize even when observed responses are one another's parents. */
export function conditionalRegressionMle(model: ProbabilisticModel, data: ModelData): Record<string, number[]> | null {
  if (model.variables.some(v => v.role === "latent")) return null;
  const point: Record<string, number[]> = {}, used = new Set<string>();
  for (const target of model.variables.filter(v => v.role === "observed")) {
    if (!target.distribution) return null;
    const expressions = distributionExpressions(target.distribution);
    const ids = new Set(expressions.flatMap(e => [...expressionParameterIds(e)]));
    const parameters = model.parameters.filter(p => ids.has(p.id));
    if (parameters.some(p => p.fixed === undefined && used.has(p.id))) return null;
    const inputs = new Set(expressions.flatMap(e => [...expressionVariableIds(e)]));
    const part: ProbabilisticModel = { ...model, parameters, variables: model.variables.flatMap(v => v.id === target.id ? [v] : inputs.has(v.id) ? [{ ...v, role: "input" as const, distribution: undefined, conditionalOn: [] }] : []) };
    const fit = gaussianRegressionMle(part, data) ?? bernoulliRegressionMle(part, data);
    if (!fit) return null;
    Object.assign(point, fit);
    parameters.forEach(p => used.add(p.id));
  }
  if (model.parameters.some(p => p.fixed === undefined && !used.has(p.id))) return null;
  return Object.keys(point).length ? point : null;
}
