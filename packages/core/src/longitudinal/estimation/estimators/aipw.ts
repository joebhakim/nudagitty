import { fitOutcomeModelSpec, legacyOutcomeModelSpec } from "../../../fit/outcomeModel";
import type { TreatmentStrategy } from "../../metadata";
import {
  asBinary,
  assignedTreatmentValue,
  binaryProbabilityTable,
  isUncensored,
  matchesStrategy,
  probabilityFromTable,
  treatmentHistory
} from "../../internal";
import type { ArmPoint, GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { strategyAssignmentMap } from "../fit";
import { armSummary, difference, emptyEstimate } from "../shared";

export function aipwEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  const binary = (config.outcomeScale ?? "risk") === "risk";
  // AIPW is doubly robust: consistent if EITHER this outcome model or the propensity model is right. On
  // lalonde-fit-recover-2part BOTH are broken (the linear model imputes negative earnings; the propensity
  // has a median of 0.0007), so it has no leg to stand on and simply inherits the outcome-model bias.
  const spec = config.outcomeModelSpec ?? legacyOutcomeModelSpec({
    outcomeModel: config.outcomeModel,
    covariateBasis: config.covariateBasis,
    binaryOutcome: binary,
    treatments: config.treatmentVariables,
    covariates: config.timeVaryingCovariates,
    outcome: config.outcome
  });
  const fitted = fitOutcomeModelSpec(cohort, spec);
  if (!fitted.ok) return emptyEstimate("aipw", "Doubly-robust (AIPW)", left, right, `${fitted.reason} There is no augmentation term.`);
  const model = fitted.model;
  const propensityTables = config.treatmentVariables.map((treatment, index) => ({
    treatment,
    table: binaryProbabilityTable(cohort, treatment, 1, treatmentHistory(treatment, config.treatmentVariables.slice(0, index), config.timeVaryingCovariates), config.propensityPseudocount)
  }));
  const armEvaluation = (strategy: TreatmentStrategy): { mean: number | null; points: ArmPoint[] } => {
    let sum = 0;
    let weight = 0;
    const points: ArmPoint[] = [];
    for (let i = 0; i < cohort.rows.length; i += 1) {
      const row = cohort.rows[i]!;
      const baseWeight = cohort.weights[i] ?? 1;
      const predicted = model.predict(row, strategyAssignmentMap(row, strategy, config.treatmentVariables));
      let value = predicted;
      if (matchesStrategy(row, strategy, config.treatmentVariables) && isUncensored(row, config.censoringVariables)) {
        const outcome = row[config.outcome];
        if (outcome !== undefined && Number.isFinite(outcome)) {
          let propensity = 1;
          for (const spec of propensityTables) {
            const assigned = asBinary(assignedTreatmentValue(row, strategy, spec.treatment));
            const probability = probabilityFromTable(spec.table, row);
            propensity *= assigned === 1 ? probability : 1 - probability;
          }
          value += (outcome - predicted) / Math.max(0.02, propensity);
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
  return {
    id: "aipw",
    label: "Doubly-robust (AIPW)",
    estimate: difference(leftArm.mean, rightArm.mean),
    arms: [armSummary(left, leftArm.mean, cohort.sampleSize, null, leftArm.points), armSummary(right, rightArm.mean, cohort.sampleSize, null, rightArm.points)],
    diagnostics: ["Augmented IPW: outcome-model prediction plus an inverse-propensity correction. Consistent if EITHER the outcome model or the propensity model is right (doubly robust)."]
  };
}
