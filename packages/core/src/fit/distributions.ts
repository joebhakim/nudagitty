import { createSeededRandomSource } from "../stats/distributions";
import { cholesky, type GaussianComponent, logDensity } from "../stats/multivariate";

export type SourceFamily = 'normal' | 'gaussian' | 'gaussian_mixture';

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

function estimate(rows: number[][], weights: number[], ridge: number): GaussianComponent {
  const d = rows[0]!.length, mass = weights.reduce((a, b) => a + b, 0);
  if (!(mass > 0)) throw new Error('A mixture component has no observations.');
  const mean = Array.from({ length: d }, (_, j) => rows.reduce((s, row, i) => s + weights[i]! * row[j]!, 0) / mass);
  const covariance = Array.from({ length: d }, (_, j) => Array.from({ length: d }, (_, k) =>
    rows.reduce((s, row, i) => s + weights[i]! * (row[j]! - mean[j]!) * (row[k]! - mean[k]!), 0) / mass + (j === k ? ridge : 0)));
  return { weight: mass / rows.length, mean, covariance };
}

function responsibilities(rows: number[][], components: GaussianComponent[]) {
  const factors = components.map(c => cholesky(c.covariance));
  let logLikelihood = 0;
  const weights = rows.map(row => {
    const logs = components.map((c, k) => Math.log(c.weight) + logDensity(row, c, factors[k]!));
    const maximum = Math.max(...logs);
    const total = logs.reduce((s, x) => s + Math.exp(x - maximum), 0);
    const logSum = maximum + Math.log(total);
    logLikelihood += logSum;
    return logs.map(x => Math.exp(x - logSum));
  });
  return { weights, logLikelihood };
}

export function distributionResponsibilities(row: number[], fit: DistributionFit): number[] {
  return responsibilities([row], fit.components).weights[0]!;
}


/** MLE for one Gaussian; regularized full-covariance EM for two Gaussians. */
export function fitDistribution(rows: number[][], family: SourceFamily, seed = 1): DistributionFit {
  if (!['normal', 'gaussian', 'gaussian_mixture'].includes(family)) throw new Error('Unsupported distribution family.');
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
  const ridge = family === 'gaussian_mixture' ? 1e-6 : 0;
  if (family !== 'gaussian_mixture') {
    components = [estimate(standardized, standardized.map(() => 1), 0)];
    cholesky(components[0]!.covariance);
  } else {
    const rng = createSeededRandomSource(seed || 1);
    let best: { components: GaussianComponent[]; score: number; iterations: number; converged: boolean } | undefined;
    for (let start = 0; start < Math.max(8, d * 2); start++) {
      const direction = Array.from({ length: d }, (_, j) => start < d ? Number(j === start) : rng() * 2 - 1);
      const projection = standardized.map(row => row.reduce((s, x, j) => s + x * direction[j]!, 0));
      const sorted = projection.slice().sort((a, b) => a - b);
      const split = sorted[Math.floor(sorted.length * (start % 3 === 0 ? 0.35 : start % 3 === 1 ? 0.5 : 0.65))]!;
      if (projection.every(v => v <= split) || projection.every(v => v > split)) continue;
      let candidate = [0, 1].map(k => estimate(standardized, projection.map(v => Number(k === Number(v > split))), ridge));
      let previous = -Infinity, done = false, count = 0;
      for (; count < 400; count++) {
        const e = responsibilities(standardized, candidate);
        if (Number.isFinite(previous) && Math.abs(e.logLikelihood - previous) <= 1e-8 * (1 + Math.abs(previous))) { done = true; break; }
        previous = e.logLikelihood;
        candidate = [0, 1].map(k => estimate(standardized, e.weights.map(w => w[k]!), ridge));
        if (candidate.some(c => c.weight * standardized.length <= d + 1)) break;
      }
      if (candidate.some(c => c.weight * standardized.length <= d + 1)) continue;
      const score = responsibilities(standardized, candidate).logLikelihood;
      if (!best || score > best.score) best = { components: candidate, score, iterations: count + 1, converged: done };
    }
    if (!best) throw new Error('The mixture collapsed. Try one Gaussian or choose more varied data.');
    components = best.components;
    iterations = best.iterations;
    converged = best.converged;
  }
  components = components.map(c => ({
    weight: c.weight, mean: c.mean.map((m, j) => center[j]! + m * scale[j]!),
    covariance: c.covariance.map((row, j) => row.map((v, k) => v * scale[j]! * scale[k]!))
  })).sort((a, b) => a.mean[0]! - b.mean[0]!);
  const warnings = ridge ? ['Regularized EM: covariance ridge 0.000001 in standardized units; this is not unconstrained MLE.'] : [];
  if (rows.length !== complete.length) warnings.push(`${rows.length - complete.length} rows excluded because selected columns contain missing or nonfinite values.`);
  if (!converged) warnings.push('Iteration limit reached. This candidate cannot be activated; try another family or columns.');
  return { family, components, includedRows: complete.length, excludedRows: rows.length - complete.length,
    logLikelihood: responsibilities(complete, components).logLikelihood, iterations, converged, covarianceRidge: ridge, warnings };
}
