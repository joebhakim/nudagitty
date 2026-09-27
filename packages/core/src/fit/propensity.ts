import { gaussianSolve } from "../stats/linalg";
import { logit, sigmoid } from "../stats/links";
import { clampFinite as clamp } from "../stats/util";

export function fitLogisticPropensity(x: number[][], treatment: Array<0 | 1>, weights: number[]): number[] | null {
  const width = x[0]?.length ?? 0;
  if (x.length === 0 || width === 0) return null;
  const treatedShare = treatment.reduce<number>((sum, value, index) => sum + value * (weights[index] ?? 1), 0) /
    Math.max(weights.reduce((sum, value) => sum + value, 0), Number.EPSILON);
  let beta = Array.from({ length: width }, (_, index) => index === 0 ? logit(clamp(treatedShare, 1e-4, 1 - 1e-4)) : 0);
  for (let iteration = 0; iteration < 30; iteration += 1) {
    const gradient = Array.from({ length: width }, () => 0);
    const hessian = Array.from({ length: width }, () => Array.from({ length: width }, () => 0));
    for (let rowIndex = 0; rowIndex < x.length; rowIndex += 1) {
      const row = x[rowIndex];
      if (!row) continue;
      const p = sigmoid(row.reduce((sum, value, column) => sum + value * (beta[column] ?? 0), 0));
      const weight = weights[rowIndex] ?? 1;
      const residual = (treatment[rowIndex] ?? 0) - p;
      const curvature = weight * p * (1 - p);
      for (let column = 0; column < width; column += 1) {
        const xColumn = row[column] ?? 0;
        gradient[column] = (gradient[column] ?? 0) + weight * xColumn * residual;
        for (let other = 0; other < width; other += 1) {
          hessian[column]![other] = (hessian[column]![other] ?? 0) + curvature * xColumn * (row[other] ?? 0);
        }
      }
    }
    for (let index = 1; index < width; index += 1) {
      hessian[index]![index] = (hessian[index]![index] ?? 0) + 1e-4;
    }
    const step = gaussianSolve(hessian, gradient, { pivotTolerance: 1e-10 });
    if (!step) return null;
    beta = beta.map((value, index) => value + clamp(step[index] ?? 0, -2, 2));
    if (step.reduce((max, value) => Math.max(max, Math.abs(value)), 0) < 1e-6) break;
  }
  return x.map((row) => sigmoid(row.reduce((sum, value, column) => sum + value * (beta[column] ?? 0), 0)));
}


export function standardizeCovariates(rows: Array<{ covariates: number[]; baseWeight: number }>): number[][] {
  const width = rows[0]?.covariates.length ?? 0;
  const weightSum = rows.reduce((sum, row) => sum + row.baseWeight, 0);
  const means = Array.from({ length: width }, (_, column) => (
    rows.reduce((sum, row) => sum + (row.covariates[column] ?? 0) * row.baseWeight, 0) / Math.max(weightSum, Number.EPSILON)
  ));
  const sds = means.map((mean, column) => {
    const variance = rows.reduce((sum, row) => {
      const delta = (row.covariates[column] ?? 0) - mean;
      return sum + row.baseWeight * delta * delta;
    }, 0) / Math.max(weightSum, Number.EPSILON);
    return Math.sqrt(Math.max(variance, 1e-12));
  });
  return rows.map((row) => [
    1,
    ...row.covariates.map((value, column) => (value - (means[column] ?? 0)) / Math.max(sds[column] ?? 1, 1e-6))
  ]);
}
