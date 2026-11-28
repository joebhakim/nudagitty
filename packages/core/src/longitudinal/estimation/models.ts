import { describeOutcomeModel, fitOutcomeModelSpec, legacyOutcomeModelSpec } from "../../fit/outcomeModel";
import { binaryProbabilityTable, probabilityFromTable, treatmentHistory } from "../internal";
import type { GMethodsComparisonConfig, LongitudinalCohort } from "../types";

export interface ModelSpecification { nodeId: string; inputs: string[] }
export type ModelInput<T> = ({ ok: true; model: T; description: string } | { ok: false; reason: string }) & { specification?: ModelSpecification };
export interface EstimationModels {
  source: "canvas" | "legacy";
  outcome: ModelInput<{ predict(row: Record<string, number>, assignment: Map<string, number> | null): number }>;
  propensity: ModelInput<{ probability(treatment: string, row: Record<string, number>): number }>;
}

/** Resolve once per analysis. Estimators consume these predictions; none fits a private model. */
export function resolveEstimationModels(cohort: LongitudinalCohort, config: GMethodsComparisonConfig): EstimationModels {
  if (config.models) return config.models;
  if (config.modelSource === "canvas") {
    const unavailable = { ok: false as const, reason: "This output has not received the selected canvas models. No legacy nuisance model was substituted." };
    return { source: "canvas", outcome: unavailable, propensity: unavailable };
  }
  const spec = config.outcomeModelSpec ?? legacyOutcomeModelSpec({ outcomeModel: config.outcomeModel,
    covariateBasis: config.covariateBasis, binaryOutcome: (config.outcomeScale ?? "risk") === "risk",
    treatments: config.treatmentVariables, covariates: config.timeVaryingCovariates, outcome: config.outcome });
  const fitted = fitOutcomeModelSpec(cohort, spec);
  const tables = new Map(config.treatmentVariables.map((id, i) => [id, binaryProbabilityTable(cohort, id, 1,
    treatmentHistory(id, config.treatmentVariables.slice(0, i), config.timeVaryingCovariates), config.propensityPseudocount, config.covariateEncodings)]));
  return { source: "legacy", outcome: fitted.ok ? { ok: true, model: fitted.model, description: `Legacy analysis specification: ${describeOutcomeModel(spec)}; unpenalized.` } : fitted,
    propensity: { ok: true, model: { probability: (id, row) => { const table = tables.get(id); return table ? probabilityFromTable(table, row) : NaN; } },
      description: `Legacy empirical propensity table; exact values or the selected bin cutpoints; pseudocount ${config.propensityPseudocount ?? 0} per arm (smoothing ${(config.propensityPseudocount ?? 0) === 0 ? "off" : "on"}). No clipping.` } };
}

export function baselineOnlyReason(config: GMethodsComparisonConfig): string | null {
  return config.treatmentVariables.length !== 1 || config.censoringVariables?.length
    ? "Not implemented for multiple treatment times or censoring. This method currently requires one baseline binary treatment." : null;
}

export function estimationDataReason(cohort: LongitudinalCohort, config: GMethodsComparisonConfig): string | null {
  const columns = [...config.treatmentVariables, ...config.timeVaryingCovariates, ...(config.censoringVariables ?? []), config.outcome];
  if (!cohort.rows.length || cohort.rows.some((row, i) => !Number.isFinite(cohort.weights[i] ?? 1) || (cohort.weights[i] ?? 1) < 0 || columns.some(id => !Number.isFinite(row[id])))) return "Complete finite analysis rows and nonnegative weights are required; missing values are not imputed.";
  if (cohort.rows.some(row => config.treatmentVariables.some(id => row[id] !== 0 && row[id] !== 1))) return "Binary treatment must be coded 0 or 1.";
  return null;
}

export function propensitySupportReason(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, models: EstimationModels): string | null {
  if (!models.propensity.ok) return models.propensity.reason;
  const model = models.propensity.model;
  const invalid = cohort.rows.some((row, i) => (cohort.weights[i] ?? 1) > 0 && config.treatmentVariables.some(id => {
    const p = model.probability(id, row); return !Number.isFinite(p) || p <= 0 || p >= 1;
  }));
  return invalid ? "The treatment model gives probability 0, 1, or an invalid value in the target population. Full-population weighting is unavailable; no clipping or trimming was applied." : null;
}

export function censoringSupportReason(cohort: LongitudinalCohort, config: GMethodsComparisonConfig): string | null {
  for (const [i, id] of (config.censoringVariables ?? []).entries()) {
    const table = binaryProbabilityTable(cohort, id, 0, [...config.treatmentVariables.slice(0, i + 1), ...config.timeVaryingCovariates], config.propensityPseudocount, config.covariateEncodings);
    if (cohort.rows.some((row, index) => (cohort.weights[index] ?? 1) > 0 && !(probabilityFromTable(table, row) > 0)))
      return "A target covariate group has no uncensored support. No probability floor or population exclusion was applied.";
  }
  return null;
}
