import { censoringSupportReason, estimationDataReason, resolveEstimationModels, propensitySupportReason } from "../models";
import type { TreatmentStrategy } from "../../metadata";
import type { ArmPoint, GMethodArmSummary, GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { asBinary, assignedTreatmentValue, binaryProbabilityTable, effectiveSampleSize, isUncensored, matchesStrategy, probabilityFromTable, treatmentHistory } from "../../internal";
import { armSummary, difference, emptyEstimate } from "../shared";

export function ipwEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  if (config.stabilizedWeights === true && (config.ipwNormalization === "horvitz_thompson" || left.rules.length || right.rules.length)) return emptyEstimate("ipw", "IPW", left, right, "Stabilized weights are not supported for this normalization or dynamic policy; select raw inverse probabilities explicitly.");
  const models = resolveEstimationModels(cohort, config);
  const reason = estimationDataReason(cohort, config) ?? propensitySupportReason(cohort, config, models) ?? censoringSupportReason(cohort, config);
  if (reason) return emptyEstimate("ipw", "IPW", left, right, reason);
  config = { ...config, models };
  const leftArm = weightedIpwArm(cohort, config, left);
  const rightArm = weightedIpwArm(cohort, config, right);
  if (!Number.isFinite(leftArm.mean) || !Number.isFinite(rightArm.mean)) return emptyEstimate("ipw", "IPW", left, right, "Invalid or unsupported weights; no probability floor or weight cap was applied.");
  return {
    id: "ipw",
    label: `${config.censoringVariables?.length ? "IPW/IPCW" : "IPW"} · ${config.ipwNormalization === "horvitz_thompson" ? "Horvitz–Thompson" : "Hájek"}`,
    estimate: difference(leftArm.mean, rightArm.mean),
    arms: [leftArm, rightArm],
    diagnostics: [config.stabilizedWeights ? "Explicit treatment-history stabilization enabled." : "Raw inverse treatment probabilities; stabilization off.", config.ipwNormalization === "horvitz_thompson" ? "Unstabilized inverse-probability totals divided by target population weight; no clipping." : "Arm-specific weight normalization (Hájek); no clipping.", config.censoringVariables?.length ? "Weights observed treatment histories and remaining uncensored by estimated probabilities." : "Weights observed histories by estimated treatment probabilities at each treatment time."]
  };
}

function weightedIpwArm(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, strategy: TreatmentStrategy): GMethodArmSummary {
  const probabilityTables = config.treatmentVariables.map((treatment, index) => ({
    treatment,
    priorTreatments: config.treatmentVariables.slice(0, index),
    denominatorHistory: treatmentHistory(treatment, config.treatmentVariables.slice(0, index), config.timeVaryingCovariates)
  })).map((spec) => ({
    ...spec,
    numeratorByValue: {
      0: binaryProbabilityTable(cohort, spec.treatment, 0, spec.priorTreatments, config.propensityPseudocount, config.covariateEncodings),
      1: binaryProbabilityTable(cohort, spec.treatment, 1, spec.priorTreatments, config.propensityPseudocount, config.covariateEncodings)
    }
  }));
  const censoringTables = (config.censoringVariables ?? []).map((censoring, index) => ({
    censoring,
    denominator: binaryProbabilityTable(cohort, censoring, 0, [...config.treatmentVariables.slice(0, Math.min(index + 1, config.treatmentVariables.length)), ...config.timeVaryingCovariates], config.propensityPseudocount, config.covariateEncodings)
  }));
  const useStabilized = config.ipwNormalization !== "horvitz_thompson" && config.stabilizedWeights === true;
  let numerator = 0;
  let denominator = 0;
  const weights: number[] = [];
  const points: ArmPoint[] = [];
  for (let index = 0; index < cohort.rows.length; index += 1) {
    const row = cohort.rows[index]!;
    if ((cohort.weights[index] ?? 1) === 0) continue;
    if (!matchesStrategy(row, strategy, config.treatmentVariables) || !isUncensored(row, config.censoringVariables)) continue;
    let denominatorProbability = 1;
    let numeratorProbability = 1;
    for (const tableSpec of probabilityTables) {
      const value = asBinary(assignedTreatmentValue(row, strategy, tableSpec.treatment));
      const p = config.models!.propensity.ok ? config.models!.propensity.model.probability(tableSpec.treatment, row) : NaN;
      denominatorProbability *= value === 1 ? p : 1 - p;
      if (useStabilized) {
        numeratorProbability *= probabilityFromTable(tableSpec.numeratorByValue[value], row);
      }
    }
    for (const tableSpec of censoringTables) {
      denominatorProbability *= probabilityFromTable(tableSpec.denominator, row);
    }
    const weight = (denominatorProbability > 0 ? numeratorProbability / denominatorProbability : NaN) * (cohort.weights[index] ?? 1);
    const outcome = row[config.outcome];
    if (outcome === undefined || !Number.isFinite(outcome)) continue;
    numerator += outcome * weight;
    denominator += weight;
    weights.push(weight);
    if (weight > 0) points.push({ y: outcome, weight });
  }
  const normalizer = config.ipwNormalization === "horvitz_thompson" ? cohort.weights.reduce((a, b) => a + b, 0) : denominator;
  return armSummary(strategy, normalizer > 0 ? numerator / normalizer : null, weights.length, effectiveSampleSize(weights) ?? 0, config.ipwNormalization === "horvitz_thompson" ? null : points);
}
