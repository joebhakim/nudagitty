import { resolveEstimationModels } from "./models";
import { normalizeGraphDocumentMetadata } from "../../graph/index";
import type { LegacyGraphDocument } from "../../compatibility/types";
import type { TreatmentStrategy } from "../metadata";
import { simulateLongitudinalCohort, validateLongitudinalMetadata } from "../extract";
import { effectiveSampleSize } from "../internal";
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

export function compareLongitudinalGMethods(document: LegacyGraphDocument, config: GMethodsComparisonConfig, observedCohort?: LongitudinalCohort): GMethodsComparison | null {
  const fullMetadata = normalizeGraphDocumentMetadata(document.metadata);
  const metadata = fullMetadata.longitudinal;
  const strategies = config.strategies ?? resolveStrategies(metadata.treatmentStrategies, config.strategyIds);
  if (!strategies) return null;
  if (observedCohort && [...config.treatmentVariables, config.outcome, ...config.timeVaryingCovariates, ...(config.censoringVariables ?? [])]
    .some(id => !observedCohort.result.nodeStates[id])) return null;
  const cohort = observedCohort ?? simulateLongitudinalCohort(document);
  config = { ...config, models: resolveEstimationModels(cohort, config) };
  const [leftStrategy, rightStrategy] = strategies;
  const strategyEvaluations: [StrategyEvaluation, StrategyEvaluation] = [
    evaluateTreatmentStrategy(document, leftStrategy, config.outcome),
    evaluateTreatmentStrategy(document, rightStrategy, config.outcome)
  ];
  const benchmark = config.benchmarkModels ? outcomeRegressionEstimate(cohort, { ...config, models: config.benchmarkModels }, leftStrategy, rightStrategy) : null;
  const estimates: GMethodEstimate[] = [
    naiveEstimate(cohort, config, leftStrategy, rightStrategy),
    stratifiedEstimate(cohort, config, leftStrategy, rightStrategy),
    // The document, so the oracle can REFUSE when the outcome is replaying its data column (do() would be
    // exactly 0 by construction, which is not an estimate of anything). See replay.ts.
    benchmark ? { ...benchmark,
      id: "g_formula", label: "Generator mean contrast", diagnostics: benchmark.estimate === null ? benchmark.diagnostics : ["Known generator conditional means under treatment 1 and 0, standardized over the same observed baseline rows. Generator parameters are never supplied to the estimators."] }
      : gFormulaEstimate(leftStrategy, rightStrategy, strategyEvaluations, document),
    ipwEstimate(cohort, config, leftStrategy, rightStrategy),
    gEstimationEstimate(cohort, config, leftStrategy, rightStrategy),
    outcomeRegressionEstimate(cohort, config, leftStrategy, rightStrategy),
    matchingEstimate(cohort, config, leftStrategy, rightStrategy),
    aipwEstimate(cohort, config, leftStrategy, rightStrategy)
  ];
  for (const estimate of estimates) {
    if (["ipw", "matching", "aipw", "g_estimation"].includes(estimate.id) && config.models!.propensity.ok)
      estimate.diagnostics.push(config.models!.propensity.description);
  }
  const oracle = estimates.find(e => e.id === "g_formula")!;
  const benchmarkCalculation = {
    value: oracle.estimate, method: oracle.estimate === null ? "Unavailable" as const : benchmark ? "Analytic" as const : "Monte Carlo" as const,
    population: benchmark ? "Recorded baseline inputs · supplied generator" : "Specified longitudinal DGP · strategy population",
    description: benchmark ? "Average conditional means" : "Forward simulation under the specified treatment strategies",
    n: benchmark ? cohort.sampleSize : strategyEvaluations[0].result.conditioning.acceptedSamples,
    ...(oracle.estimate === null ? { issue: oracle.diagnostics.join(" ") } : {}),
    ...(oracle.arms[0].mean !== null && oracle.arms[1].mean !== null ? { arms: { treated: oracle.arms[0].mean, control: oracle.arms[1].mean } } : {})
  };
  return {
    benchmarkCalculation,
    modelSource: config.models?.source,
    modelInputs: { outcome: config.models!.outcome.specification, propensity: config.models!.propensity.specification },
    ...(config.benchmarkModels ? { benchmarkKind: "conditional_mean" as const } : {}),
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
