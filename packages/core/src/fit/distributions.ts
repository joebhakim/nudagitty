import { createSeededRandomSource } from "../stats/distributions";
import { cholesky, type GaussianComponent, logDensity } from "../stats/multivariate";

export type SourceFamily = 'normal' | 'gaussian' | 'gaussian_mixture';
export interface DistributionFitOptions {
  /** Added to each component covariance diagonal after standardizing columns. Zero disables it. */
  covarianceRidge?: number;
}

export interface DistributionFit {
  family: SourceFamily;
  components: GaussianComponent[];
  includedRows: number;
  excludedRows: number;
  logLikelihood: number;
  iterations: number;
  converged: boolean;
  covarianceRidge: number;
  warnings: string[];
}

export function estimateGaussian(rows: number[][], weights: number[], ridge: number, fixedMean?: number[]): GaussianComponent {
  const d = rows[0]!.length, mass = weights.reduce((a, b) => a + b, 0);
  if (!(mass > 0) || !Number.isFinite(mass)) throw new Error('A mixture component has no finite positive mass.');
  const mean = fixedMean ?? Array.from({ length: d }, (_, j) => rows.reduce((s, row, i) => s + weights[i]! * row[j]!, 0) / mass);
  const covariance = Array.from({ length: d }, (_, j) => Array.from({ length: d }, (_, k) =>
    rows.reduce((s, row, i) => s + weights[i]! * (row[j]! - mean[j]!) * (row[k]! - mean[k]!), 0) / mass + (j === k ? ridge : 0)));
  return { weight: mass / rows.length, mean, covariance };
}

export function gaussianExpectation(rows: number[][], components: GaussianComponent[]) {
  const factors = components.map(c => cholesky(c.covariance));
  let logLikelihood = 0;
  const weights = rows.map(row => {
    const logs = components.map((c, k) => Math.log(c.weight) + logDensity(row, c, factors[k]!));
    const maximum = Math.max(...logs);
    const total = logs.reduce((s, x) => s + Math.exp(x - maximum), 0);
    const logSum = maximum + Math.log(total);
    if (!Number.isFinite(logSum)) throw new Error('The mixture has a nonfinite likelihood.');
    logLikelihood += logSum;
    return logs.map(x => Math.exp(x - logSum));
  });
  return { weights, logLikelihood };
}

export function distributionResponsibilities(row: number[], fit: DistributionFit): number[] {
  return gaussianExpectation([row], fit.components).weights[0]!;
}


/** MLE for one Gaussian; multi-start full-covariance EM (a local solution) for two Gaussians. */
export function fitDistribution(rows: number[][], family: SourceFamily, seed = 1, options: DistributionFitOptions = {}): DistributionFit {
  if (!['normal', 'gaussian', 'gaussian_mixture'].includes(family)) throw new Error('Unsupported distribution family.');
  const ridge = options.covarianceRidge ?? 0;
  if (!Number.isFinite(ridge) || ridge < 0) throw new Error('Covariance ridge must be a finite nonnegative number; 0 disables it.');
  if (ridge > 0 && family !== 'gaussian_mixture') throw new Error('Covariance ridge is only supported for Gaussian mixtures.');
  const d = rows[0]?.length ?? 0;
  if (d < 1 || d > 12) throw new Error('Choose between 1 and 12 numeric columns.');
  if (family === 'normal' && d !== 1) throw new Error('Normal fits one column. Choose a joint Gaussian for multiple columns.');
  const complete = rows.filter(row => row.length === d && row.every(Number.isFinite));
  const minimum = family === 'gaussian_mixture' ? 2 * (d + 2) : d + 2;
  if (complete.length < minimum) throw new Error(`At least ${minimum} complete rows are required.`);
  const center = Array.from({ length: d }, (_, j) => complete.reduce((s, r) => s + r[j]!, 0) / complete.length);
  const scale = center.map((m, j) => Math.sqrt(complete.reduce((s, r) => s + (r[j]! - m) ** 2, 0) / complete.length));
  if (scale.some(s => !Number.isFinite(s) || s <= 0)) throw new Error('Remove constant columns before fitting.');
  const standardized = complete.map(row => row.map((v, j) => (v - center[j]!) / scale[j]!));
  let components: GaussianComponent[], iterations = 1, converged = true;
  const warnings: string[] = [];
  if (family !== 'gaussian_mixture') {
    components = [estimateGaussian(standardized, standardized.map(() => 1), 0)];
    cholesky(components[0]!.covariance);
  } else {
    const rng = createSeededRandomSource(seed || 1);
    let best: { components: GaussianComponent[]; score: number; iterations: number; converged: boolean } | undefined;
    const starts = Math.max(8, d * 2);
    let failedStarts = 0;
    for (let start = 0; start < starts; start++) {
      const direction = Array.from({ length: d }, (_, j) => start < d ? Number(j === start) : rng() * 2 - 1);
      const projection = standardized.map(row => row.reduce((s, x, j) => s + x * direction[j]!, 0));
      const sorted = projection.slice().sort((a, b) => a - b);
      const split = sorted[Math.floor(sorted.length * (start % 3 === 0 ? 0.35 : start % 3 === 1 ? 0.5 : 0.65))]!;
      if (projection.every(v => v <= split) || projection.every(v => v > split)) { failedStarts++; continue; }
      try {
        let candidate = [0, 1].map(k => estimateGaussian(standardized, projection.map(v => Number(k === Number(v > split))), ridge));
        let previous = -Infinity, done = false, count = 0;
        for (; count < 400; count++) {
          const e = gaussianExpectation(standardized, candidate);
          if (Number.isFinite(previous) && Math.abs(e.logLikelihood - previous) <= 1e-8 * (1 + Math.abs(previous))) { done = true; break; }
          previous = e.logLikelihood;
          candidate = [0, 1].map(k => estimateGaussian(standardized, e.weights.map(w => w[k]!), ridge));
        }
        const score = gaussianExpectation(standardized, candidate).logLikelihood;
        if (!best || (done && !best.converged) || (done === best.converged && score > best.score))
          best = { components: candidate, score, iterations: Math.min(count + 1, 400), converged: done };
      } catch {
        // Do not repair a failed start with an unrequested ridge or component-mass floor.
        failedStarts++;
      }
    }
    if (!best) throw new Error(`All ${starts} mixture starts collapsed or had singular/nonfinite covariance or likelihood. Covariance ridge ${ridge} was used; no automatic regularization was added.`);
    if (failedStarts) warnings.push(`${failedStarts} of ${starts} starts failed (empty split, collapsed component, or singular/nonfinite covariance or likelihood); selected from the remaining starts.`);
    warnings.push(ridge > 0
      ? `Regularized EM: covariance ridge ${ridge} in standardized units; this is not unconstrained MLE.`
      : 'Unregularized EM · local solution. The unrestricted Gaussian-mixture likelihood can diverge as a component collapses.');
    components = best.components;
    iterations = best.iterations;
    converged = best.converged;
  }
  components = components.map(c => ({
    weight: c.weight, mean: c.mean.map((m, j) => center[j]! + m * scale[j]!),
    covariance: c.covariance.map((row, j) => row.map((v, k) => v * scale[j]! * scale[k]!))
  })).sort((a, b) => a.mean[0]! - b.mean[0]!);
  if (rows.length !== complete.length) warnings.push(`${rows.length - complete.length} rows excluded because selected columns contain missing or nonfinite values.`);
  if (!converged) warnings.push('Iteration limit reached. This candidate cannot be activated; try another family or columns.');
  return { family, components, includedRows: complete.length, excludedRows: rows.length - complete.length,
    logLikelihood: gaussianExpectation(complete, components).logLikelihood, iterations, converged, covarianceRidge: ridge, warnings };
}
