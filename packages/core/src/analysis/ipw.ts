import { fitLogisticPropensity, standardizeCovariates } from "../fit/propensity";
import { effectiveSampleSize, weightedMean } from "../stats/moments";
import { clampFinite as clamp } from "../stats/util";

export interface StabilizedIpwRow {
  treatment: 0 | 1;
  outcome: number | null;
  covariates: number[];
  baseWeight: number;
  weight: number;
}

export function weightedCovariateMoment(
  rows: StabilizedIpwRow[],
  covariateIndex: number,
  treatment: 0 | 1,
  stabilized: boolean
): { mean: number | null; variance: number | null } {
  let denominator = 0;
  let numerator = 0;
  for (const row of rows) {
    const value = row.covariates[covariateIndex];
    if (row.treatment !== treatment || value === undefined || !Number.isFinite(value)) continue;
    const weight = stabilized ? row.weight : row.baseWeight;
    numerator += value * weight;
    denominator += weight;
  }
  if (denominator <= 0) return { mean: null, variance: null };
  const mean = numerator / denominator;
  const variance = rows.reduce((sum, row) => {
    const value = row.covariates[covariateIndex];
    if (row.treatment !== treatment || value === undefined || !Number.isFinite(value)) return sum;
    const weight = stabilized ? row.weight : row.baseWeight;
    return sum + weight * (value - mean) * (value - mean);
  }, 0) / denominator;
  return { mean, variance };
}


export function standardizedMeanDifference(
  treated: { mean: number | null; variance: number | null },
  untreated: { mean: number | null; variance: number | null }
): number | null {
  if (treated.mean === null || untreated.mean === null || treated.variance === null || untreated.variance === null) return null;
  const pooled = Math.sqrt(Math.max((treated.variance + untreated.variance) / 2, 1e-12));
  return (treated.mean - untreated.mean) / pooled;
}


export function weightedOutcomeMean(
  rows: Array<{ treatment: 0 | 1; outcome: number | null; baseWeight: number; weight: number }>,
  treatment: 0 | 1,
  stabilized: boolean
): number | null {
  // Collect this arm's non-null outcomes with the requested weight column, then
  // defer to the canonical weighted mean — byte-identical to the old inline
  // Σ(outcome·w) / Σw accumulation (same iteration order, same `Σw > 0 ? … : null`).
  const values: number[] = [];
  const weights: number[] = [];
  for (const row of rows) {
    if (row.treatment !== treatment || row.outcome === null) continue;
    values.push(row.outcome);
    weights.push(stabilized ? row.weight : row.baseWeight);
  }
  return weightedMean(values, weights);
}

/** Cross-sectional stabilized IPW. Clipping and ridge are distinct from longitudinal weighting. */
export function estimateStabilizedIpw(rows: Omit<StabilizedIpwRow, "weight">[], covariateCount: number, withOutcome: boolean) {
  if (rows.length < Math.max(20, covariateCount + 3)) return null;

  const weightSum = rows.reduce((sum, row) => sum + row.baseWeight, 0);
  if (weightSum <= 0) return null;
  const treatedShare = rows.reduce((sum, row) => sum + (row.treatment === 1 ? row.baseWeight : 0), 0) / weightSum;
  if (treatedShare <= 0 || treatedShare >= 1) return null;
  const standardized = standardizeCovariates(rows);
  const propensities = fitLogisticPropensity(standardized, rows.map((row) => row.treatment), rows.map((row) => row.baseWeight));
  if (!propensities) return null;

  const clipMin = 0.03;
  const clipMax = 0.97;
  let clippedCount = 0;
  let maxWeight = 0;
  const weightedRows = rows.map((row, index) => {
    const rawPropensity = propensities[index] ?? treatedShare;
    const propensity = clamp(rawPropensity, clipMin, clipMax);
    if (Math.abs(propensity - rawPropensity) > 1e-9) clippedCount += 1;
    const stabilized = row.treatment === 1
      ? treatedShare / propensity
      : (1 - treatedShare) / (1 - propensity);
    const weight = row.baseWeight * stabilized;
    maxWeight = Math.max(maxWeight, weight);
    return { ...row, weight };
  });
  const weightedTreated = withOutcome ? weightedOutcomeMean(weightedRows, 1, true) : null;
  const weightedUntreated = withOutcome ? weightedOutcomeMean(weightedRows, 0, true) : null;
  const rawTreated = withOutcome ? weightedOutcomeMean(weightedRows, 1, false) : null;
  const rawUntreated = withOutcome ? weightedOutcomeMean(weightedRows, 0, false) : null;
  return { weightedRows, treatedShare, rawTreated, rawUntreated, weightedTreated, weightedUntreated, clippedCount, maxWeight, effectiveSampleSize: effectiveSampleSize(weightedRows.map(row => row.weight)) };
}
