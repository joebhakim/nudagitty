import { dot, solveNormalEquations } from "../stats/linalg";
import { evaluateExpression, expressionParameterIds } from "./expression";
import type { Expression, ModelData, ProbabilisticModel } from "./types";

/** Algebraic check: arbitrary fixed transformations of observed inputs, affine in free coefficients. */
export function affine(expression: Expression, free: Set<string>): boolean {
  const depends = (e: Expression) => [...expressionParameterIds(e)].some(id => free.has(id));
  if (!depends(expression)) return true;
  switch (expression.kind) {
    case "parameter": return !expression.index;
    case "add": return expression.values.every(e => affine(e, free));
    case "subtract": return affine(expression.left, free) && affine(expression.right, free);
    case "negate": return affine(expression.value, free);
    case "multiply": return expression.values.filter(depends).length <= 1 && expression.values.every(e => affine(e, free));
    case "divide": return !depends(expression.right) && affine(expression.left, free);
    default: return false;
  }
}

/** Exact Gaussian MLE (OLS and SSE/n), including nonlinear features and fixed offsets.
 * Unsupported objectives fall through to the existing optimizer; a singular OLS objective is refused. */
export function gaussianRegressionMle(model: ProbabilisticModel, data: ModelData): Record<string, number[]> | null {
  const observed = model.variables.filter(v => v.role === "observed");
  if (observed.length !== 1 || model.variables.some(v => v.role !== "input" && v.role !== "observed")) return null;
  const target = observed[0]!, d = target.distribution;
  if (d?.family !== "normal" || !target.observation) return null;
  const free = model.parameters.filter(p => p.fixed === undefined);
  if (free.some(p => (p.size ?? 1) !== 1)) return null;
  const freeIds = new Set(free.map(p => p.id));
  const locationIds = expressionParameterIds(d.location);
  const coefficients = free.filter(p => locationIds.has(p.id));
  const scaleId = d.scale.kind === "parameter" && !d.scale.index ? d.scale.parameterId : undefined;
  const scaleParameter = model.parameters.find(p => p.id === scaleId);
  const freeScale = scaleParameter?.fixed === undefined ? scaleParameter : undefined;
  if (coefficients.some(p => p.domain.kind !== "real") || !affine(d.location, freeIds) ||
      (freeScale && (freeScale.domain.kind !== "positive" || (freeScale.domain.lower ?? 0) !== 0 || locationIds.has(freeScale.id))) ||
      free.some(p => !coefficients.includes(p) && p !== freeScale) ||
      (d.scale.kind !== "constant" && !scaleParameter)) return null;
  const dataset = data[target.observation.datasetId];
  if (!dataset || model.variables.some(v => v.observation?.datasetId !== target.observation!.datasetId)) return null;
  const columns = model.variables.map(v => ({ id: v.id, index: dataset.columns.indexOf(v.observation!.column) }));
  if (columns.some(c => c.index < 0)) return null;
  const targetColumn = dataset.columns.indexOf(target.observation.column);
  const point = Object.fromEntries(model.parameters.map(p => [p.id, Array.isArray(p.fixed) ? p.fixed : [p.fixed ?? 0]]));
  if (!freeScale) {
    const scale = evaluateExpression(d.scale, { parameters: point, variables: {} });
    if (!(scale > 0) || !Number.isFinite(scale)) throw new Error("Gaussian SD must be positive and finite.");
  }
  const design: number[][] = [], response: number[] = [];
  for (const row of dataset.rows) {
    if (columns.some(c => !Number.isFinite(row[c.index]))) throw new Error("Gaussian MLE requires finite paired rows.");
    const variables = Object.fromEntries(columns.map(c => [c.id, row[c.index]!]));
    const offset = evaluateExpression(d.location, { parameters: point, variables });
    design.push(coefficients.map(p => evaluateExpression(d.location, { parameters: { ...point, [p.id]: [1] }, variables }) - offset));
    response.push(row[targetColumn]! - offset);
  }
  if (response.length <= coefficients.length) throw new Error("Not enough complete rows for this Gaussian model.");
  const beta = coefficients.length ? solveNormalEquations(design, response, response.map(() => 1), { ridge: 0 }) : [];
  if (!beta?.every(Number.isFinite)) throw new Error("The model is rank deficient: its coefficients are not uniquely identified. Remove redundant contributions or fix a coefficient.");
  coefficients.forEach((p, i) => { point[p.id] = [beta[i]!]; });
  if (freeScale) {
    const variance = response.reduce((sum, y, i) => sum + (y - dot(design[i]!, beta)) ** 2, 0) / response.length;
    if (!(variance > 0) || !Number.isFinite(variance)) throw new Error("The residual variance has no positive finite MLE.");
    point[freeScale.id] = [Math.sqrt(variance)];
  }
  return point;
}
