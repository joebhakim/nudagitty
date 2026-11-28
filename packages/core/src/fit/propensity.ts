import { fitGlm } from "./glm";

export function fitLogisticPropensity(x: number[][], treatment: Array<0 | 1>, weights: number[]): number[] | null {
  const fit = fitGlm(x, treatment, weights, "bernoulli");
  return fit.ok ? fit.predictions : null;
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
