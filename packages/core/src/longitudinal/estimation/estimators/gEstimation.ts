import type { TreatmentStrategy } from "../../metadata";
import type { GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { assignedTreatmentValue } from "../../internal";
import { baselineOnlyReason, estimationDataReason, propensitySupportReason, resolveEstimationModels } from "../models";
import { armSummary, emptyEstimate } from "../shared";

export function gEstimationEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  const models = resolveEstimationModels(cohort, config);
  const reason = baselineOnlyReason(config) ?? estimationDataReason(cohort, config) ?? propensitySupportReason(cohort, config, models);
  if (reason) return emptyEstimate("g_estimation", "Additive g-estimation", left, right, reason);
  const treatment = config.treatmentVariables[0]!;
  let numerator = 0, denominator = 0, contrast = 0, total = 0;
  for (const [i, row] of cohort.rows.entries()) {
    const w = cohort.weights[i] ?? 1, a = row[treatment]!;
    if (w === 0) continue;
    const residual = a - (models.propensity.ok ? models.propensity.model.probability(treatment, row) : NaN);
    numerator += w * residual * row[config.outcome]!;
    denominator += w * residual * a;
    contrast += w * (assignedTreatmentValue(row, left, treatment) - assignedTreatmentValue(row, right, treatment));
    total += w;
  }
  if (!(total > 0) || Math.abs(denominator / total) < 1e-12) return emptyEstimate("g_estimation", "Additive g-estimation", left, right, "No residual treatment variation under the declared treatment model.");
  const estimate = numerator / denominator * contrast / total;
  if (!Number.isFinite(estimate)) return emptyEstimate("g_estimation", "Additive g-estimation", left, right, "The estimating equation has no finite solution.");
  return { id: "g_estimation", label: "Additive g-estimation", estimate,
    arms: [armSummary(left, null, cohort.sampleSize, null), armSummary(right, null, cohort.sampleSize, null)],
    diagnostics: ["Constant additive effect assumption: solve Σ w(A − e(L))(Y − ψA) = 0. Estimates the contrast only; this equation does not identify separate arm means."] };
}
