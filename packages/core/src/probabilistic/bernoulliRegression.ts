import { fitGlm } from "../fit/glm";
import { evaluateExpression, expressionParameterIds } from "./expression";
import { affine } from "./gaussianRegression";
import type { ModelData, ProbabilisticModel } from "./types";

/** The canvas logit model uses the same unpenalized likelihood and failure rules as analysis GLMs. */
export function bernoulliRegressionMle(model: ProbabilisticModel, data: ModelData): Record<string, number[]> | null {
  const observed = model.variables.filter(v => v.role === "observed");
  if (observed.length !== 1 || model.variables.some(v => v.role !== "observed" && v.role !== "input")) return null;
  const target = observed[0]!, d = target.distribution;
  if (d?.family !== "bernoulli" || d.probability.kind !== "sigmoid" || !target.observation) return null;
  const eta = d.probability.value, coefficients = model.parameters.filter(p => p.fixed === undefined);
  const ids = new Set(coefficients.map(p => p.id));
  if (!coefficients.length || coefficients.some(p => (p.size ?? 1) !== 1 || p.domain.kind !== "real" || !expressionParameterIds(eta).has(p.id)) || !affine(eta, ids)) return null;
  const dataset = data[target.observation.datasetId];
  if (!dataset || model.variables.some(v => v.observation?.datasetId !== target.observation!.datasetId)) return null;
  const columns = model.variables.map(v => ({ id: v.id, index: dataset.columns.indexOf(v.observation!.column) }));
  if (columns.some(c => c.index < 0)) return null;
  const point = Object.fromEntries(model.parameters.map(p => [p.id, Array.isArray(p.fixed) ? p.fixed : [p.fixed ?? 0]]));
  const design: number[][] = [], offsets: number[] = [], response: number[] = [];
  for (const row of dataset.rows) {
    const variables = Object.fromEntries(columns.map(c => [c.id, row[c.index]!]));
    const offset = evaluateExpression(eta, { parameters: point, variables });
    offsets.push(offset);
    design.push(coefficients.map(p => evaluateExpression(eta, { parameters: { ...point, [p.id]: [1] }, variables }) - offset));
    response.push(variables[target.id]!);
  }
  const fit = fitGlm(design, response, response.map(() => 1), "bernoulli", offsets);
  if (!fit.ok) throw new Error(fit.reason);
  coefficients.forEach((p, i) => { point[p.id] = [fit.coefficients[i]!]; });
  return point;
}
