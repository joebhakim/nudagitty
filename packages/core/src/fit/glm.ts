import { dot, gaussianSolve } from "../stats/linalg";
import { sigmoid } from "../stats/links";

export type GlmFamily = "bernoulli" | "poisson" | "gamma";
export type GlmFit = { ok: true; coefficients: number[]; predictions: number[]; iterations: number }
  | { ok: false; reason: string };

/** Unpenalized likelihood. Backtracking changes the step, never the statistical objective. */
export function fitGlm(design: number[][], response: number[], weights: number[], family: GlmFamily, offsets = design.map(() => 0)): GlmFit {
  const fail = (reason: string): GlmFit => ({ ok: false, reason });
  const p = design[0]?.length ?? 0;
  if (!p || design.length !== response.length || design.length !== weights.length || offsets.length !== design.length || offsets.some(x => !Number.isFinite(x)) ||
      design.some(row => row.length !== p || row.some(x => !Number.isFinite(x))) ||
      response.some(y => !Number.isFinite(y)) || weights.some(w => !Number.isFinite(w) || w < 0)) return fail("The model requires finite aligned rows and nonnegative weights.");
  if (family === "bernoulli" && response.some(y => y !== 0 && y !== 1)) return fail("Bernoulli fitting requires outcomes coded 0 or 1.");
  if (family === "poisson" && response.some(y => y < 0) || family === "gamma" && response.some(y => y <= 0)) return fail(`Invalid outcomes for ${family}.`);
  const total = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return fail("No positive-weight observations.");
  const mean = response.reduce((sum, y, i) => sum + weights[i]! * y, 0) / total;
  const hasIntercept = design.every(row => row[0] === 1);
  if (hasIntercept && family === "bernoulli" && !(mean > 0 && mean < 1)) return fail("Only one outcome class is present; there is no finite logistic intercept MLE.");
  if (hasIntercept && family !== "bernoulli" && !(mean > 0)) return fail("There is no finite log-mean MLE for an all-zero outcome.");
  let beta = Array(p).fill(0) as number[];
  if (hasIntercept) beta[0] = family === "bernoulli" ? Math.log(mean / (1 - mean)) : Math.log(mean);
  const loss = (b: number[]) => design.reduce((sum, x, i) => {
    const eta = dot(x, b) + offsets[i]!, y = response[i]!;
    const value = family === "bernoulli" ? Math.max(eta, 0) + Math.log1p(Math.exp(-Math.abs(eta))) - y * eta
      : family === "poisson" ? Math.exp(eta) - y * eta : eta + y * Math.exp(-eta);
    return sum + weights[i]! * value / total;
  }, 0);
  for (let iteration = 0; iteration < 100; iteration++) {
    const gradient = Array(p).fill(0) as number[];
    const information = Array.from({ length: p }, () => Array(p).fill(0) as number[]);
    let separated = family === "bernoulli";
    for (let i = 0; i < design.length; i++) {
      const x = design[i]!, eta = dot(x, beta) + offsets[i]!, y = response[i]!, w = weights[i]! / total;
      if (!w) continue;
      if ((2 * y - 1) * eta <= 0) separated = false;
      const mu = family === "bernoulli" ? sigmoid(eta) : Math.exp(eta);
      if (!Number.isFinite(mu)) return fail("The likelihood overflowed; no converged finite fit.");
      const score = family === "gamma" ? y / mu - 1 : y - mu;
      const curvature = family === "bernoulli" ? mu * (1 - mu) : family === "poisson" ? mu : 1;
      for (let j = 0; j < p; j++) {
        gradient[j]! += w * x[j]! * score;
        for (let k = 0; k < p; k++) information[j]![k]! += w * x[j]! * x[k]! * curvature;
      }
    }
    if (separated) return fail("Complete separation: the unpenalized logistic model has no finite MLE.");
    const step = gaussianSolve(information, gradient, { pivotTolerance: 1e-12 });
    if (!step?.every(Number.isFinite)) return fail("The model is rank deficient or separated; no uniquely identified finite fit.");
    if (Math.max(...step.map(Math.abs)) < 1e-8) return { ok: true, coefficients: beta,
      predictions: design.map((x, i) => family === "bernoulli" ? sigmoid(dot(x, beta) + offsets[i]!) : Math.exp(dot(x, beta) + offsets[i]!)), iterations: iteration };
    const before = loss(beta);
    // Allow only floating-point summation noise when comparing likelihoods.
    const roundoff = 32 * Number.EPSILON * Math.max(1, Math.abs(before));
    let fraction = 1, next = beta;
    for (let attempt = 0; attempt < 40; attempt++) {
      next = beta.map((value, j) => value + fraction * step[j]!);
      const after = loss(next);
      if (Number.isFinite(after) && after <= before + roundoff) break;
      fraction /= 2;
    }
    if (fraction < 2 ** -39) return fail("The unpenalized likelihood did not converge.");
    beta = next;
  }
  return fail("The unpenalized model did not converge; check separation and identification.");
}
