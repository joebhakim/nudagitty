import { evaluateExpression, expressionVariableIds } from "../probabilistic/expression";
import type { DistributionSpec, Expression } from "../probabilistic/types";
import type { PreparedNode } from "./prepare";
import { standardNormalCdf, standardNormalPdf, inverseStandardNormalCdf } from "./math";

export type QueryLaw = { kind: "moments"; mean: number; variance: number } | { kind: "normal"; mean: number; sd: number } | { kind: "point"; value: number }
  | { kind: "uniform"; lower: number; upper: number } | { kind: "mixture"; parts: WeightedLaw[] };
export type WeightedLaw = { weight: number; law: QueryLaw };
export type Affine = { intercept: number; coefficients: Record<string, number> };

/** Symbolic affine classification; numerical probing can mistake a nonlinear law for a line. */
export function affineExpression(e: Expression, parameters: Record<string, number[]>): Affine | null {
  if (!expressionVariableIds(e).size) {
    const value = evaluateExpression(e, { variables: {}, parameters });
    return Number.isFinite(value) ? { intercept: value, coefficients: {} } : null;
  }
  if (e.kind === "variable") return { intercept: 0, coefficients: { [e.variableId]: 1 } };
  const scale = (a: Affine, k: number): Affine => ({ intercept: a.intercept * k, coefficients: Object.fromEntries(Object.entries(a.coefficients).map(([id, b]) => [id, b * k])) });
  const plus = (a: Affine, b: Affine): Affine => {
    const coefficients = { ...a.coefficients };
    for (const [id, v] of Object.entries(b.coefficients)) coefficients[id] = (coefficients[id] ?? 0) + v;
    return { intercept: a.intercept + b.intercept, coefficients };
  };
  if (e.kind === "negate") { const a = affineExpression(e.value, parameters); return a && scale(a, -1); }
  if (e.kind === "add" || e.kind === "multiply") {
    let result: Affine = { intercept: e.kind === "add" ? 0 : 1, coefficients: {} };
    for (const item of e.values) {
      const next = affineExpression(item, parameters); if (!next) return null;
      if (e.kind === "add") result = plus(result, next);
      else if (!Object.keys(next.coefficients).length) result = scale(result, next.intercept);
      else if (!Object.keys(result.coefficients).length) result = scale(next, result.intercept);
      else return null;
    }
    return result;
  }
  if (e.kind === "subtract" || e.kind === "divide") {
    const a = affineExpression(e.left, parameters), b = affineExpression(e.right, parameters);
    if (!a || !b) return null;
    return e.kind === "subtract" ? plus(a, scale(b, -1)) : !Object.keys(b.coefficients).length && b.intercept !== 0 ? scale(a, 1 / b.intercept) : null;
  }
  return null;
}

export function factorLaw(d: DistributionSpec, parameters: Record<string, number[]>, variables: Record<string, number>): QueryLaw | null {
  const e = (x: Expression) => evaluateExpression(x, { parameters, variables });
  switch (d.family) {
    case "normal": return e(d.scale) > 0 && Number.isFinite(e(d.location)) ? { kind: "normal", mean: e(d.location), sd: e(d.scale) } : null;
    case "uniform": return e(d.upper) > e(d.lower) ? { kind: "uniform", lower: e(d.lower), upper: e(d.upper) } : null;
    case "bernoulli": { const p = e(d.probability); return p >= 0 && p <= 1 ? discreteLaw([1 - p, p]) : null; }
    case "categorical": return discreteLaw(d.probabilities.map(e));
    case "mixture": {
      const weights = d.weights.map(e), total = weights.reduce((a, b) => a + b, 0);
      const laws = d.components.map(c => factorLaw(c, parameters, variables));
      return total > 0 && weights.every(w => w >= 0) && laws.every(Boolean)
        ? { kind: "mixture", parts: laws.map((law, i) => ({ law: law!, weight: weights[i]! / total })) } : null;
    }
    default: return null;
  }
}
function discreteLaw(weights: number[]): QueryLaw | null {
  const total = weights.reduce((a, b) => a + b, 0);
  return total > 0 && weights.every(w => w >= 0 && Number.isFinite(w))
    ? { kind: "mixture", parts: weights.map((w, value) => ({ weight: w / total, law: { kind: "point", value } })) } : null;
}
export function equationLaw(node: PreparedNode, values: Record<string, number>): QueryLaw | null {
  if (node.mechanism.interactions.length || node.absorbingIncoming.length || node.response.passthrough) return null;
  const mean = node.response.intercept + node.activeIncoming.reduce((sum, edge) => sum + edge.contribute(values[edge.edge.source]!), 0);
  const law = node.response.law;
  if (law.kind === "normal") return law.sd === 0 ? { kind: "point", value: mean } : { kind: "normal", mean, sd: law.sd };
  if (law.kind === "deterministic" && node.response.kind === "scalar") return { kind: "point", value: mean };
  if (law.kind === "uniform") return { kind: "uniform", lower: mean - law.halfWidth, upper: mean + law.halfWidth };
  if (law.kind === "bernoulli" && law.probability === "logit") { const p = 1 / (1 + Math.exp(-mean)); return discreteLaw([1 - p, p]); }
  return null;
}
export function lawMoments(law: QueryLaw): { mean: number; second: number } {
  if (law.kind === "moments") return { mean: law.mean, second: law.mean ** 2 + law.variance };
  if (law.kind === "point") return { mean: law.value, second: law.value ** 2 };
  if (law.kind === "normal") return { mean: law.mean, second: law.mean ** 2 + law.sd ** 2 };
  if (law.kind === "uniform") { const mean = (law.lower + law.upper) / 2; return { mean, second: mean ** 2 + (law.upper - law.lower) ** 2 / 12 }; }
  return law.parts.reduce((a, p) => { const m = lawMoments(p.law); return { mean: a.mean + p.weight * m.mean, second: a.second + p.weight * m.second }; }, { mean: 0, second: 0 });
}
/** Center before squaring; E[Y²] − E[Y]² loses small variances at large locations. */
export function lawVariance(law: QueryLaw): number {
  if (law.kind === "point") return 0;
  if (law.kind === "normal") return law.sd ** 2;
  if (law.kind === "uniform") return (law.upper - law.lower) ** 2 / 12;
  if (law.kind === "moments") return law.variance;
  const mean = lawMoments(law).mean;
  return law.parts.reduce((sum, p) => sum + p.weight * (lawVariance(p.law) + (lawMoments(p.law).mean - mean) ** 2), 0);
}
export function lawCdf(law: QueryLaw, x: number): number {
  if (law.kind === "moments") throw new Error("CDF integration unavailable for this family.");
  if (law.kind === "point") return Number(x >= law.value);
  if (law.kind === "normal") return law.sd === 0 ? Number(x >= law.mean) : standardNormalCdf((x - law.mean) / law.sd);
  if (law.kind === "uniform") return Math.max(0, Math.min(1, (x - law.lower) / (law.upper - law.lower)));
  return law.parts.reduce((a, p) => a + p.weight * lawCdf(p.law, x), 0);
}
export function lawPdf(law: QueryLaw, x: number): number {
  if (law.kind === "moments") throw new Error("PDF integration unavailable for this family.");
  if (law.kind === "point") return 0;
  if (law.kind === "normal") return standardNormalPdf((x - law.mean) / law.sd) / law.sd;
  if (law.kind === "uniform") return x >= law.lower && x <= law.upper ? 1 / (law.upper - law.lower) : 0;
  return law.parts.reduce((a, p) => a + p.weight * lawPdf(p.law, x), 0);
}
export function lawRange(law: QueryLaw): [number, number] {
  if (law.kind === "moments") throw new Error("A moment calculation does not specify a distribution shape.");
  if (law.kind === "point") return [law.value, law.value];
  if (law.kind === "normal") return [law.mean - 8 * law.sd, law.mean + 8 * law.sd];
  if (law.kind === "uniform") return [law.lower, law.upper];
  const ranges = law.parts.filter(p => p.weight > 0).map(p => lawRange(p.law));
  return [Math.min(...ranges.map(r => r[0])), Math.max(...ranges.map(r => r[1]))];
}
export function lawQuantile(law: QueryLaw, p: number): number {
  if (law.kind === "normal") return law.mean + law.sd * inverseStandardNormalCdf(p);
  if (law.kind === "point") return law.value;
  let [low, high] = lawRange(law);
  // Mixtures can have unbounded support: bracket the requested probability, never clamp it to plot bounds.
  for (let i = 0; i < 100 && lawCdf(law, low) >= p; i++) low -= Math.max(1, high - low);
  for (let i = 0; i < 100 && lawCdf(law, high) < p; i++) high += Math.max(1, high - low);
  for (let i = 0; i < 70; i++) { const mid = (low + high) / 2; if (lawCdf(law, mid) < p) low = mid; else high = mid; }
  return high;
}

/** Gauss–Legendre nodes on [-1,1]; deterministic integration, never a Normal approximation. */
export function quadrature(n: number): Array<{ x: number; weight: number }> {
  const result: Array<{ x: number; weight: number }> = [];
  for (let i = 1; i <= n; i++) {
    let x = Math.cos(Math.PI * (i - .25) / (n + .5)), derivative = 0;
    for (let step = 0; step < 30; step++) {
      let p = 1, previous = 0;
      for (let j = 1; j <= n; j++) { const before = previous; previous = p; p = ((2 * j - 1) * x * previous - (j - 1) * before) / j; }
      derivative = n * (x * p - previous) / (x * x - 1);
      const delta = p / derivative; x -= delta; if (Math.abs(delta) < 1e-15) break;
    }
    result.push({ x, weight: 2 / ((1 - x * x) * derivative * derivative) });
  }
  return result;
}
