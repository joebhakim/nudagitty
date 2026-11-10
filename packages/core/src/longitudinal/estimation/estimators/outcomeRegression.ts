import { baselineOnlyReason, estimationDataReason, resolveEstimationModels } from "../models";
import type { TreatmentStrategy } from "../../metadata";
import type { ArmPoint, GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { strategyAssignmentMap } from "../fit";
import { armSummary, difference, emptyEstimate } from "../shared";

export function outcomeRegressionEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  const models = resolveEstimationModels(cohort, config);
  const reason = baselineOnlyReason(config) ?? estimationDataReason(cohort, config);
  if (reason) return emptyEstimate("outcome_regression", "Outcome regression", left, right, reason);
  if (!models.outcome.ok) return emptyEstimate("outcome_regression", "Outcome regression", left, right, models.outcome.reason);
  const model = models.outcome.model;
  const predictArm = (strategy: TreatmentStrategy): { mean: number | null; points: ArmPoint[] } => {
    let sum = 0;
    let weight = 0;
    const points: ArmPoint[] = [];
    for (let i = 0; i < cohort.rows.length; i += 1) {
      const row = cohort.rows[i]!;
      const baseWeight = cohort.weights[i] ?? 1;
      if (baseWeight === 0) continue;
      const predicted = model.predict(row, strategyAssignmentMap(row, strategy, config.treatmentVariables));
      if (Number.isFinite(predicted)) points.push({ y: predicted, weight: baseWeight });
      sum += predicted * baseWeight;
      weight += baseWeight;
    }
    return { mean: weight > 0 ? sum / weight : null, points };
  };
  const leftArm = predictArm(left);
  const rightArm = predictArm(right);
  const leftMean = leftArm.mean;
  const rightMean = rightArm.mean;
  if (!Number.isFinite(leftMean) || !Number.isFinite(rightMean)) return emptyEstimate("outcome_regression", "Outcome regression", left, right, "The specified outcome model produced non-finite predictions.");
  const diagnostics = [models.outcome.description, "Standardizes the declared conditional mean over every observed baseline row."];
  return {
    id: "outcome_regression",
    label: "Outcome regression (parametric g-formula)",
    estimate: difference(leftMean, rightMean),
    arms: [armSummary(left, leftMean, cohort.sampleSize, null, leftArm.points), armSummary(right, rightMean, cohort.sampleSize, null, rightArm.points)],
    diagnostics
  };
}
