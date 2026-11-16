import { baselineOnlyReason, estimationDataReason } from "../models";
import type { TreatmentStrategy } from "../../metadata";
import type { GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { buildBinners, isUncensored, keyFromBinners, matchesStrategy } from "../../internal";
import { armSummary, difference, emptyArms, emptyEstimate, weightedAverage } from "../shared";

export function stratifiedEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  const reason = baselineOnlyReason(config) ?? estimationDataReason(cohort, config);
  if (reason) return emptyEstimate("stratified", "Standardized within L", left, right, reason);
  const covariates = config.timeVaryingCovariates;
  if (covariates.length === 0) {
    return {
      id: "stratified",
      label: "Standardized within L",
      estimate: null,
      arms: emptyArms(left, right),
      diagnostics: ["No adjustment covariate was supplied."]
    };
  }
  // One composite stratum per combination of explicitly selected representations.
  const binners = buildBinners(covariates, config.covariateEncodings);
  // Exact continuous values can create one stratum per row. Accumulate once, rather
  // than rescanning the full cohort for every stratum.
  const strata = new Map<string, { weight: number; leftSum: number; leftWeight: number; rightSum: number; rightWeight: number }>();
  for (const [index, row] of cohort.rows.entries()) {
    const weight = cohort.weights[index] ?? 1;
    if (weight === 0) continue;
    const key = keyFromBinners(row, covariates, binners);
    const stratum = strata.get(key) ?? { weight: 0, leftSum: 0, leftWeight: 0, rightSum: 0, rightWeight: 0 };
    stratum.weight += weight;
    if (isUncensored(row, config.censoringVariables)) {
      if (matchesStrategy(row, left, config.treatmentVariables)) { stratum.leftSum += weight * row[config.outcome]!; stratum.leftWeight += weight; }
      if (matchesStrategy(row, right, config.treatmentVariables)) { stratum.rightSum += weight * row[config.outcome]!; stratum.rightWeight += weight; }
    }
    strata.set(key, stratum);
  }
  const leftMeans: Array<{ mean: number; weight: number }> = [];
  const rightMeans: Array<{ mean: number; weight: number }> = [];
  let unsupported = 0;
  for (const stratum of strata.values()) {
    if (stratum.leftWeight === 0 || stratum.rightWeight === 0) {
      unsupported += 1;
      continue;
    }
    leftMeans.push({ mean: stratum.leftSum / stratum.leftWeight, weight: stratum.weight });
    rightMeans.push({ mean: stratum.rightSum / stratum.rightWeight, weight: stratum.weight });
  }
  const leftMean = weightedAverage(leftMeans);
  const rightMean = weightedAverage(rightMeans);
  const representations = covariates.map(id => {
    const encoding = config.covariateEncodings?.[id];
    return encoding?.kind === "bins" ? `${id}: ${encoding.cutpoints.length + 1} bins; cutpoints [${encoding.cutpoints.join(", ")}] (boundary values enter the upper bin)` : `${id}: exact values`;
  }).join("; ");
  const diagnostics = [`Standardizes over all observed strata. ${representations}.`];
  if (unsupported > 0) return emptyEstimate("stratified", "Standardized within L", left, right, `${unsupported} of ${strata.size} strata lack both-arm support. The full-population estimate is unavailable; no strata were dropped or renormalized. ${representations}.`);
  return {
    id: "stratified",
    label: covariates.length === 1 ? `Standardized by ${covariates[0]}` : "Standardized within L",
    estimate: difference(leftMean, rightMean),
    arms: [
      armSummary(left, leftMean, cohort.sampleSize, null),
      armSummary(right, rightMean, cohort.sampleSize, null)
    ],
    diagnostics
  };
}
