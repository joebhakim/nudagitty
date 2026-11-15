import { documentObservedData } from "../data/observedData";
import type { ModelDocument } from "../model/types";
import { distributionExpressions } from "../probabilistic/distributions";
import { evaluateExpression, expressionParameterIds, expressionVariableIds } from "../probabilistic/expression";
import type { EvaluationContext } from "../probabilistic/expression";
import { statisticalCompatibilitySignature } from "../probabilistic/graphDocument";
import type { DistributionSpec } from "../probabilistic/types";
import type { NodeModelDistribution } from "./nodeDistributions";

type Moments = { mean: number; variance: number };
type Summary = { range: [number, number]; moments?: Moments; discrete: boolean };

/** Plot bounds and moments only; the PDF/PMF is evaluated by the likelihood kernel. */
function summarize(d: DistributionSpec, context: EvaluationContext): Summary {
  const e = (x: Parameters<typeof evaluateExpression>[0]) => evaluateExpression(x, context);
  const around = (mean: number, variance: number, lower = -Infinity, upper = Infinity, discrete = false): Summary => ({
    range: [Math.max(lower, mean - 4 * Math.sqrt(variance)), Math.min(upper, mean + 4 * Math.sqrt(variance))],
    moments: { mean, variance }, discrete
  });
  switch (d.family) {
    case "normal": return around(e(d.location), e(d.scale) ** 2);
    case "laplace": return around(e(d.location), 2 * e(d.scale) ** 2);
    case "student_t": {
      const mean = e(d.location), scale = e(d.scale), df = e(d.degreesOfFreedom);
      return df > 2 ? around(mean, scale ** 2 * df / (df - 2)) : { range: [mean - 10 * scale, mean + 10 * scale], discrete: false };
    }
    case "uniform": {
      const low = e(d.lower), high = e(d.upper);
      return { range: [low, high], moments: { mean: (low + high) / 2, variance: (high - low) ** 2 / 12 }, discrete: false };
    }
    case "lognormal": {
      const m = e(d.logLocation), s = e(d.logScale), mean = Math.exp(m + s * s / 2);
      return { range: [0, Math.exp(m + 4 * s)], moments: { mean, variance: Math.expm1(s * s) * mean * mean }, discrete: false };
    }
    case "gamma": return around(e(d.shape) / e(d.rate), e(d.shape) / e(d.rate) ** 2, 0);
    case "exponential": return around(1 / e(d.rate), 1 / e(d.rate) ** 2, 0);
    case "beta": {
      const a = e(d.alpha), b = e(d.beta);
      return { ...around(a / (a + b), a * b / ((a + b) ** 2 * (a + b + 1))), range: [0, 1] };
    }
    case "bernoulli": return { ...around(e(d.probability), e(d.probability) * (1 - e(d.probability)), 0, 1, true), range: [0, 1] };
    case "poisson": return around(e(d.rate), e(d.rate), 0, Infinity, true);
    case "categorical": {
      const weights = d.probabilities.map(e), total = weights.reduce((a, b) => a + b, 0);
      const mean = weights.reduce((sum, w, i) => sum + w * i / total, 0);
      return { range: [0, weights.length - 1], discrete: true,
        moments: { mean, variance: weights.reduce((sum, w, i) => sum + w * (i - mean) ** 2 / total, 0) } };
    }
    case "mixture": return combine(d.components.map(c => summarize(c, context)), d.weights.map(e));
  }
}

export function distributionMoments(distribution: DistributionSpec, context: EvaluationContext): Moments | null {
  return summarize(distribution, context).moments ?? null;
}

function combine(parts: Summary[], weights = parts.map(() => 1)): Summary {
  const total = weights.reduce((a, b) => a + b, 0);
  const mean = parts.reduce((sum, s, i) => sum + weights[i]! * (s.moments?.mean ?? 0) / total, 0);
  return {
    range: [Math.min(...parts.map(p => p.range[0])), Math.max(...parts.map(p => p.range[1]))],
    discrete: parts.every(p => p.discrete),
    ...(parts.every(p => p.moments) ? { moments: { mean,
      variance: parts.reduce((sum, s, i) => sum + weights[i]! * (s.moments!.variance + (s.moments!.mean - mean) ** 2) / total, 0)
    } } : {})
  };
}

/** A fitted reference law never depends on generated values or the scenario seed. */
export function factorDistribution(document: ModelDocument, nodeId: string): NodeModelDistribution | null {
  const model = document.dgp.statisticalModel;
  if (!model) return null;
  const parametersFor = (id: string) => {
    const source = document.scenario.valueSources?.[id];
    if (source?.kind !== "fitted_model" && source?.kind !== "statistical_model") return null;
    const factor = model.factors[source.factorId];
    if (!factor || factor.nodeId !== id) return null;
    const parameters: Record<string, number[]> = Object.fromEntries(model.parameters.flatMap(p =>
      p.fixed === undefined ? [] : [[p.id, Array.isArray(p.fixed) ? p.fixed : [p.fixed]]]));
    if (source.kind === "fitted_model") {
      const binding = document.scenario.runBindings?.find(b => b.factorIds.includes(factor.id));
      if (!binding?.point || binding.compatibilitySignature !== statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds)) return null;
      for (const id of binding.parameterIds) {
        if (!binding.point[id]) return null;
        parameters[id] = binding.point[id]!;
      }
    }
    const used = distributionExpressions(factor.distribution).flatMap(expression => [...expressionParameterIds(expression)]);
    if (used.some(id => !parameters[id] || parameters[id]!.length !== (model.parameters.find(p => p.id === id)?.size ?? 1)
      || !parameters[id]!.every(Number.isFinite))) return null;
    return { factor, parameters };
  };
  // Track shared innovations so two parents with a common ancestor retain their covariance.
  const gaussian = (id: string, visiting = new Set<string>()): { mean: number; innovations: Record<string, number> } | null => {
    if (visiting.has(id)) return null;
    const law = parametersFor(id);
    if (!law || law.factor.distribution.family !== "normal") return null;
    const { factor, parameters } = law, d = factor.distribution;
    if (d.family !== "normal") return null;
    const parents = [...new Set(distributionExpressions(d).flatMap(e => [...expressionVariableIds(e)]))];
    const form = factor.form;
    if (factor.scaleRelations?.length || factor.jointTerms?.length || form?.kind === "linear_response" && form.locationTransform) return null;
    if (parents.length && (form?.kind !== "linear_response" || factor.relationIds.some(edge => model.relations?.[edge]?.basis.kind !== "linear"))) return null;
    const next = new Set(visiting).add(id), variables: Record<string, number> = {}, innovations: Record<string, number> = {};
    for (const parentId of parents) {
      const parent = gaussian(parentId, next);
      if (!parent) return null;
      variables[parentId] = parent.mean;
      const relations = Object.values(model.relations ?? {}).filter(r => r.factorId === factor.id && r.sourceNodeId === parentId);
      if (!relations.length) return null;
      const beta = relations.reduce((sum, r) => sum + parameters[r.coefficientParameterIds[0]!]![0]!, 0);
      for (const [origin, loading] of Object.entries(parent.innovations)) innovations[origin] = (innovations[origin] ?? 0) + beta * loading;
    }
    const context = { parameters, variables }, sd = evaluateExpression(d.scale, context);
    if (!(sd > 0)) return null;
    innovations[id] = sd;
    return { mean: evaluateExpression(d.location, context), innovations };
  };
  try {
    const normal = gaussian(nodeId);
    if (normal) return { components: [{ weight: 1, mean: normal.mean, variance: Object.values(normal.innovations).reduce((sum, value) => sum + value * value, 0) }],
      samples: [], method: "density", context: "Model marginal density · before scenario" };
    const law = parametersFor(nodeId);
    if (!law) return null;
    const parents = [...new Set(distributionExpressions(law.factor.distribution).flatMap(e => [...expressionVariableIds(e)]))];
    const observed = documentObservedData(document), bindings = parents.map(id => observed.column(id)), first = bindings[0];
    const inputs = parents.length === 0 ? [{}] : first && bindings.every(b => b?.datasetId === first.datasetId)
      ? (observed.resolve(first)?.dataset.rows ?? []).flatMap(row => bindings.every(b => Number.isFinite(row[b!.dataColumn]))
        ? [Object.fromEntries(parents.map((id, i) => [id, row[bindings[i]!.dataColumn]!]))] : []) : [];
    if (!inputs.length) return null;
    const distribution = law.factor.distribution, parameters = law.parameters;
    const summary = combine(inputs.map(variables => summarize(distribution, { parameters, variables })));
    if (!summary.range.every(Number.isFinite)) return null;
    return { components: [], samples: [], density: { distribution, parameters, inputs, range: summary.range, discrete: summary.discrete },
      moments: summary.moments, method: summary.discrete ? "mass" : "density",
      context: parents.length ? `Model law averaged over ${inputs.length.toLocaleString()} recorded input rows` : "Model marginal · before scenario" };
  } catch { return null; }
}
