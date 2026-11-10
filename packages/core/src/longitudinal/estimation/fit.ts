import type { TreatmentStrategy } from "../metadata";
import type { CovariateBasis, LongitudinalCohort } from "../types";
import { asBinary, assignedTreatmentValue } from "../internal";
import { fitOutcomeModelSpec, legacyOutcomeModelSpec } from "../../fit/outcomeModel";
import type { OutcomeLearnerId } from "./learners";

export function strategyAssignmentMap(row: Record<string, number>, strategy: TreatmentStrategy, treatments: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const treatment of treatments) map.set(treatment, asBinary(assignedTreatmentValue(row, strategy, treatment)));
  return map;
}

// Compatibility entry points share the canonical declared-model fitter.
function learner(id: OutcomeLearnerId) {
  return (cohort: LongitudinalCohort, outcome: string, treatments: string[], covariates: string[], binary: boolean, basis: CovariateBasis = "linear") => {
    const fit = fitOutcomeModelSpec(cohort, legacyOutcomeModelSpec({ outcomeModel: id, outcome, treatments, covariates, binaryOutcome: binary, covariateBasis: basis }));
    return fit.ok ? fit.model.predict : null;
  };
}
export const fitOutcomeModel = learner("ols");
export const fitTwoPartOutcomeModel = learner("two_part");
export const fitPpmlOutcomeModel = learner("ppml");
export const fitInteractionOutcomeModel = learner("ols_interactions");
export const fitGammaLogOutcomeModel = learner("gamma_log");
export const fitTwoPartIdentityOutcomeModel = learner("two_part_identity");
export const fitTwoPartIdentityInteractionOutcomeModel = learner("two_part_identity_interactions");
