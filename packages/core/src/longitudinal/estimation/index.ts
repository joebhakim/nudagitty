import { normalizeGraphDocumentMetadata } from "../../graph/index";
import { predictLinear } from "../../stats/linalg";
import type { LegacyGraphDocument } from "../../compatibility/types";
import type { TreatmentStrategy } from "../metadata";
import { simulateLongitudinalCohort, validateLongitudinalMetadata } from "../extract";
import { assignedTreatmentValue, binaryProbabilityTable, effectiveSampleSize, isUncensored, probabilityFromTable, treatmentHistory } from "../internal";
import { evaluateTreatmentStrategy, summarizeStrategySupport } from "../survival";
import type { GMethodEstimate, GMethodsComparison, GMethodsComparisonConfig, LongitudinalCohort, StrategyEvaluation } from "../types";
import { aipwEstimate } from "./estimators/aipw";
import { gEstimationEstimate } from "./estimators/gEstimation";
import { gFormulaEstimate } from "./estimators/gFormula";
import { ipwEstimate } from "./estimators/ipw";
import { matchingEstimate } from "./estimators/matching";
import { naiveEstimate } from "./estimators/naive";
import { outcomeRegressionEstimate } from "./estimators/outcomeRegression";
import { stratifiedEstimate } from "./estimators/stratified";
import { fitLinearModel } from "./fit";
import { weightedOutcomeMean } from "./shared";

export function compareLongitudinalGMethods(document: LegacyGraphDocument, config: GMethodsComparisonConfig, observedCohort?: LongitudinalCohort): GMethodsComparison | null {
  const fullMetadata = normalizeGraphDocumentMetadata(document.metadata);
  const metadata = fullMetadata.longitudinal;
  const strategies = config.strategies ?? resolveStrategies(metadata.treatmentStrategies, config.strategyIds);
  if (!strategies) return null;
  if (observedCohort && [...config.treatmentVariables, config.outcome, ...config.timeVaryingCovariates, ...(config.censoringVariables ?? [])]
    .some(id => !observedCohort.result.nodeStates[id])) return null;
  const cohort = observedCohort ?? simulateLongitudinalCohort(document);
  const [leftStrategy, rightStrategy] = strategies;
  const strategyEvaluations: [StrategyEvaluation, StrategyEvaluation] = [
    evaluateTreatmentStrategy(document, leftStrategy, config.outcome),
    evaluateTreatmentStrategy(document, rightStrategy, config.outcome)
  ];
  const estimates: GMethodEstimate[] = [
    naiveEstimate(cohort, config, leftStrategy, rightStrategy),
    stratifiedEstimate(cohort, config, leftStrategy, rightStrategy),
    // The document, so the oracle can REFUSE when the outcome is replaying its data column (do() would be
    // exactly 0 by construction, which is not an estimate of anything). See replay.ts.
    gFormulaEstimate(leftStrategy, rightStrategy, strategyEvaluations, document),
    ipwEstimate(cohort, config, leftStrategy, rightStrategy),
    gEstimationEstimate(cohort, config, leftStrategy, rightStrategy),
    outcomeRegressionEstimate(cohort, config, leftStrategy, rightStrategy),
    matchingEstimate(cohort, config, leftStrategy, rightStrategy),
    aipwEstimate(cohort, config, leftStrategy, rightStrategy)
  ];
  const propensityDiagnostics = config.treatmentVariables.flatMap((treatment, index) => {
    const table = binaryProbabilityTable(cohort, treatment, 1,
      treatmentHistory(treatment, config.treatmentVariables.slice(0, index), config.timeVaryingCovariates), config.propensityPseudocount);
    const boundaryRows = cohort.rows.filter(row => {
      const p = probabilityFromTable(table, row);
      return p === 0 || p === 1;
    }).length;
    return [
      `${treatment} propensity: joint covariate bins; added count ${config.propensityPseudocount ?? 0} per arm (${(config.propensityPseudocount ?? 0) === 0 ? "smoothing off" : "smoothing on"}).`,
      ...(boundaryRows ? [`${boundaryRows} of ${cohort.rows.length} rows have estimated treatment probability 0 or 1. Their covariate groups lack both-arm support.`] : [])
    ];
  });
  for (const estimate of estimates) {
    if (["ipw", "matching", "aipw", "g_estimation"].includes(estimate.id)) estimate.diagnostics.push(...propensityDiagnostics);
  }
  return {
    treatmentVariables: config.treatmentVariables,
    timeVaryingCovariates: config.timeVaryingCovariates,
    outcome: config.outcome,
    outcomeScale: config.outcomeScale ?? "risk",
    strategies,
    strategyEvaluations,
    estimates,
    support: strategies.flatMap((strategy) => summarizeStrategySupport(cohort, config, strategy)),
    cohort: {
      sampleSize: cohort.sampleSize,
      effectiveSampleSize: effectiveSampleSize(cohort.weights) ?? 0
    },
    diagnostics: validateLongitudinalMetadata(document),
    // The comparison surfaces the imposed TARGET (a number, for display next to the MC-noisy do()-oracle);
    // the full ImposedEffect spec (share, exposure, outcome) stays on the document metadata.
    ...(typeof fullMetadata.imposedEffect?.target === "number" ? { imposedEffect: fullMetadata.imposedEffect.target } : {})
  };
}

function resolveStrategies(strategies: TreatmentStrategy[], ids: [string, string] | undefined): [TreatmentStrategy, TreatmentStrategy] | null {
  if (ids) {
    const left = strategies.find((strategy) => strategy.id === ids[0]);
    const right = strategies.find((strategy) => strategy.id === ids[1]);
    return left && right ? [left, right] : null;
  }
  return strategies.length >= 2 && strategies[0] && strategies[1] ? [strategies[0], strategies[1]] : null;
}

function standardizedOutcomeModelMean(cohort: LongitudinalCohort, config: Pick<GMethodsComparisonConfig, "treatmentVariables" | "timeVaryingCovariates" | "outcome" | "censoringVariables">, strategy: TreatmentStrategy): number | null {
  const features = [...new Set([...config.treatmentVariables, ...config.timeVaryingCovariates])];
  const usableRows = cohort.rows.filter((row) => isUncensored(row, config.censoringVariables) && Number.isFinite(row[config.outcome] ?? Number.NaN));
  if (usableRows.length === 0) return null;
  const beta = fitLinearModel(usableRows, config.outcome, features);
  if (!beta) return weightedOutcomeMean(cohort, config.outcome, (row) => isUncensored(row, config.censoringVariables)).mean;
  let total = 0;
  let weightTotal = 0;
  for (let index = 0; index < cohort.rows.length; index += 1) {
    const row = cohort.rows[index]!;
    if (!isUncensored(row, config.censoringVariables)) continue;
    const predictionRow = { ...row };
    for (const treatment of config.treatmentVariables) predictionRow[treatment] = assignedTreatmentValue(row, strategy, treatment);
    const prediction = predictLinear(beta, features, predictionRow);
    const weight = cohort.weights[index] ?? 1;
    total += prediction * weight;
    weightTotal += weight;
  }
  return weightTotal > 0 ? total / weightTotal : null;
}

function inferredTimeVaryingCovariates(document: LegacyGraphDocument, treatmentVariables: string[], outcome: string): string[] {
  const treatmentSet = new Set(treatmentVariables);
  return Object.entries(normalizeGraphDocumentMetadata(document.metadata).longitudinal.variables)
    .filter(([id, variable]) => id !== outcome && !treatmentSet.has(id) && (variable.role === "baseline" || variable.role === "time_varying_confounder"))
    .map(([id]) => id);
}
