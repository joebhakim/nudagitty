import { evaluateExpression, expressionParameterIds } from "./expression";
import type { Expression, LatentEstimate, ModelData, ProbabilisticModel } from "./types";

type Parameters = Record<string, number[]>;
type Affine = { offset: number; loading: number };

/** Recognize a fixed affine expression structurally; free loadings are deliberately excluded. */
function fixedAffine(expression: Expression, latentId: string, fixed: Parameters): Affine | null {
  switch (expression.kind) {
    case "constant": return { offset: expression.value, loading: 0 };
    case "parameter": return !expression.index && fixed[expression.parameterId]?.length === 1
      ? { offset: fixed[expression.parameterId]![0]!, loading: 0 } : null;
    case "variable": return expression.variableId === latentId ? { offset: 0, loading: 1 } : null;
    case "negate": {
      const term = fixedAffine(expression.value, latentId, fixed);
      return term && { offset: -term.offset, loading: -term.loading };
    }
    case "subtract": {
      const a = fixedAffine(expression.left, latentId, fixed), b = fixedAffine(expression.right, latentId, fixed);
      return a && b && { offset: a.offset - b.offset, loading: a.loading - b.loading };
    }
    case "add": case "multiply": {
      let result: Affine = { offset: expression.kind === "add" ? 0 : 1, loading: 0 };
      for (const value of expression.values) {
        const term = fixedAffine(value, latentId, fixed);
        if (!term) return null;
        if (expression.kind === "add") result = { offset: result.offset + term.offset, loading: result.loading + term.loading };
        else {
          if (result.loading !== 0 && term.loading !== 0) return null;
          result = { offset: result.offset * term.offset, loading: result.loading * term.offset + term.loading * result.offset };
        }
      }
      return result;
    }
    default: return null;
  }
}

/**
 * Marginal likelihood for one Normal latent measured by >=2 independent Normal
 * instruments with known affine calibrations. This does not claim to identify a
 * general two-indicator factor model. All rows must belong to the same data plate.
 */
export function gaussianMeasurementLikelihood(model: ProbabilisticModel, data: ModelData) {
  const latents = model.variables.filter(v => v.role === "latent");
  const observed = model.variables.filter(v => v.role === "observed");
  if (latents.length !== 1 || observed.length < 2 || model.variables.length !== observed.length + 1) return null;
  const latent = latents[0]!;
  const root = latent.distribution;
  if (root?.family !== "normal" || latent.conditionalOn?.length) return null;
  const fixed: Parameters = Object.fromEntries(model.parameters.flatMap(p => p.fixed === undefined ? [] : [[p.id, Array.isArray(p.fixed) ? p.fixed : [p.fixed]]]));
  const scalar = (e: Expression) => e.kind === "constant" || (e.kind === "parameter" && !e.index && model.parameters.some(p => p.id === e.parameterId && (p.size ?? 1) === 1));
  if (!scalar(root.location) || !scalar(root.scale)) return null;
  const datasetId = observed[0]!.observation?.datasetId;
  const dataset = datasetId ? data[datasetId] : undefined;
  if (!dataset || !dataset.rows.length) return null;
  const instruments = observed.map(variable => {
    const d = variable.distribution;
    if (d?.family !== "normal" || !scalar(d.scale) || variable.observation?.datasetId !== datasetId || variable.conditionalOn?.some(id => id !== latent.id)) return null;
    const affine = fixedAffine(d.location, latent.id, fixed);
    const column = dataset.columns.indexOf(variable.observation!.column);
    if (!affine || !Number.isFinite(affine.offset) || !Number.isFinite(affine.loading) || affine.loading === 0 || column < 0) return null;
    return { ...affine, variableId: variable.id, column, scale: d.scale, location: d.location };
  });
  if (new Set(observed.map(v => v.observation?.column)).size !== observed.length || instruments.some(i => !i)) return null;
  const sensors = instruments.flatMap(i => i ? [i] : []);
  // Each free scalar must have one identifiable role, with no unused parameters.
  const slots = [root.location, root.scale, ...sensors.map(i => i.scale)];
  const used = new Set([...slots, ...sensors.map(i => i.location)].flatMap(e => [...expressionParameterIds(e)]));
  if (model.parameters.some(p => !used.has(p.id) || (p.fixed === undefined && slots.filter(e => e.kind === "parameter" && e.parameterId === p.id).length !== 1))) return null;
  if (dataset.rows.some(row => sensors.some(s => !Number.isFinite(row[s.column])))) return null;

  const evaluate = (parameters: Parameters) => {
    const context = { parameters, variables: {} };
    const mean = evaluateExpression(root.location, context), sd = evaluateExpression(root.scale, context);
    const noise = sensors.map(s => evaluateExpression(s.scale, context));
    if (!Number.isFinite(mean) || !Number.isFinite(sd) || sd <= 0 || noise.some(s => !Number.isFinite(s) || s <= 0)) return null;
    const variance = sd * sd;
    const precision = sensors.reduce((sum, s, j) => sum + s.loading ** 2 / noise[j]! ** 2, 0);
    const posteriorVariance = 1 / (1 / variance + precision);
    const logDeterminant = noise.reduce((sum, s) => sum + 2 * Math.log(s), 0) + Math.log1p(variance * precision);
    return { mean, variance, noise, posteriorVariance, logDeterminant };
  };
  const rowState = (row: number[], state: NonNullable<ReturnType<typeof evaluate>>) => {
    const residuals = sensors.map(s => row[s.column]! - s.offset - s.loading * state.mean);
    const shift = state.posteriorVariance * sensors.reduce((sum, s, j) => sum + s.loading * residuals[j]! / state.noise[j]! ** 2, 0);
    // Equivalent to r' Sigma^-1 r without subtracting two large quantities.
    const quadratic = sensors.reduce((sum, s, j) => sum + ((residuals[j]! - s.loading * shift) / state.noise[j]!) ** 2, shift ** 2 / state.variance);
    return { shift, quadratic };
  };
  return {
    latentId: latent.id,
    logLikelihood(parameters: Parameters): number {
      const state = evaluate(parameters);
      if (!state) return -Infinity;
      const normalizer = sensors.length * Math.log(2 * Math.PI) + state.logDeterminant;
      return dataset.rows.reduce((sum, row) => sum - 0.5 * (normalizer + rowState(row, state).quadratic), 0);
    },
    latentSummaries(parameters: Parameters): LatentEstimate[] {
      const state = evaluate(parameters);
      if (!state) return [];
      const standardDeviation = Math.sqrt(state.posteriorVariance);
      return dataset.rows.map((values, row) => {
        const mean = state.mean + rowState(values, state).shift;
        return { variableId: latent.id, row, mean, standardDeviation, lower90: mean - 1.6448536269514722 * standardDeviation, upper90: mean + 1.6448536269514722 * standardDeviation };
      });
    }
  };
}
