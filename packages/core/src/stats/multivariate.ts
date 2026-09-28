import type { DistributionFit } from "../fit/distributions";
import { createSeededRandomSource } from "./distributions";
import { choleskyDecomposition } from "./linalg";

export interface GaussianComponent { weight: number; mean: number[]; covariance: number[][] }

export function logDensity(row: number[], component: GaussianComponent, l: number[][]): number {
  const z: number[] = [];
  let logdet = 0;
  for (let i = 0; i < row.length; i++) {
    let value = row[i]! - component.mean[i]!;
    for (let j = 0; j < i; j++) value -= l[i]![j]! * z[j]!;
    z.push(value / l[i]![i]!);
    logdet += Math.log(l[i]![i]!);
  }
  return -0.5 * row.length * Math.log(2 * Math.PI) - logdet - 0.5 * z.reduce((s, v) => s + v * v, 0);
}

export function distributionSampler(fit: DistributionFit, seed: number): () => number[] {
  const rng = createSeededRandomSource(seed || 1), factors = fit.components.map(c => cholesky(c.covariance));
  return () => {
    const uniform = rng(); let k = 0, weight = fit.components[0]!.weight;
    while (uniform > weight && k < fit.components.length - 1) weight += fit.components[++k]!.weight;
    const component = fit.components[k]!, l = factors[k]!;
    const z = component.mean.map(() => Math.sqrt(-2 * Math.log(Math.max(Number.MIN_VALUE, rng()))) * Math.cos(2 * Math.PI * rng()));
    return component.mean.map((mean, j) => mean + l[j]!.reduce((s, coefficient, i) => s + coefficient * z[i]!, 0));
  };
}

export function cholesky(covariance: number[][]): number[][] {
  const factor = choleskyDecomposition(covariance, { positiveDefinite: true });
  if (!factor) throw new Error("Covariance is singular. Remove constant or redundant columns.");
  return factor;
}
