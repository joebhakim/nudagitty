import { baselineOnlyReason, estimationDataReason, resolveEstimationModels, propensitySupportReason } from "../models";
import type { TreatmentStrategy } from "../../metadata";
import {
  asBinary,
  assignedTreatmentValue,
  isUncensored,
  matchesStrategy
} from "../../internal";
import type { ArmPoint, GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { strategyAssignmentMap } from "../fit";
import { armSummary, difference, emptyEstimate } from "../shared";

export function aipwEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  const models = resolveEstimationModels(cohort, config);
  const reason = baselineOnlyReason(config) ?? estimationDataReason(cohort, config) ?? propensitySupportReason(cohort, config, models);
  if (reason) return emptyEstimate("aipw", "Doubly-robust (AIPW)", left, right, reason);
  if (!models.outcome.ok) return emptyEstimate("aipw", "Doubly-robust (AIPW)", left, right, models.outcome.reason);
  const model = models.outcome.model;
  const armEvaluation = (strategy: TreatmentStrategy): { mean: number | null; points: ArmPoint[] } => {
    let sum = 0;
    let weight = 0;
    const points: ArmPoint[] = [];
    for (let i = 0; i < cohort.rows.length; i += 1) {
      const row = cohort.rows[i]!;
      const baseWeight = cohort.weights[i] ?? 1;
      if (baseWeight === 0) continue;
      const predicted = model.predict(row, strategyAssignmentMap(row, strategy, config.treatmentVariables));
      let value = predicted;
      if (matchesStrategy(row, strategy, config.treatmentVariables) && isUncensored(row, config.censoringVariables)) {
        const outcome = row[config.outcome];
        if (outcome !== undefined && Number.isFinite(outcome)) {
          let propensity = 1;
          for (const treatment of config.treatmentVariables) {
            const assigned = asBinary(assignedTreatmentValue(row, strategy, treatment));
            const probability = models.propensity.ok ? models.propensity.model.probability(treatment, row) : NaN;
            propensity *= assigned === 1 ? probability : 1 - probability;
          }
          value += (outcome - predicted) / propensity;
        }
      }
      if (Number.isFinite(value)) points.push({ y: value, weight: baseWeight });
      sum += value * baseWeight;
      weight += baseWeight;
    }
    return { mean: weight > 0 ? sum / weight : null, points };
  };
  const leftArm = armEvaluation(left);
  const rightArm = armEvaluation(right);
  if (!Number.isFinite(leftArm.mean) || !Number.isFinite(rightArm.mean)) return emptyEstimate("aipw", "Doubly-robust (AIPW)", left, right, "Non-finite predictions or weights; no clipping was applied.");
  return {
    id: "aipw",
    label: "Doubly-robust (AIPW)",
    estimate: difference(leftArm.mean, rightArm.mean),
    arms: [armSummary(left, leftArm.mean, cohort.sampleSize, null, leftArm.points), armSummary(right, rightArm.mean, cohort.sampleSize, null, rightArm.points)],
    diagnostics: [models.outcome.description, "Augmented IPW: outcome-model prediction plus an inverse-propensity correction. Consistent if EITHER the outcome model or the propensity model is right (doubly robust)."]
  };
}
