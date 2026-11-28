import { resolveEstimationModels } from "./estimation/models";
import { normalizeGraphDocumentMetadata, normalizeVariableModel } from "../graph/index";
import type { AnalysisPlan } from "../model/analysisPlan";
import { analysisViewCovariateIds, reconcileAnalysisOutcomeModel } from "../model/analysisPlan";
import type { LegacyGraphDocument } from "../compatibility/types";
import type { TreatmentStrategy } from "./metadata";
import { compareLongitudinalGMethods } from "./estimation";
import { simulateLongitudinalCohort } from "./extract";
import { effectiveSampleSize, matchesStrategy } from "./internal";
import type { AdjustmentSpec, GMethodsComparison, GMethodsComparisonConfig, LongitudinalCohort, OverlapDiagnostic, PositivityStatus } from "./types";

function synthesizeBinaryStrategies(treatments: string[]): [TreatmentStrategy, TreatmentStrategy] {
  const make = (id: string, label: string, value: number): TreatmentStrategy => ({
    id,
    label,
    description: `Set ${treatments.join(", ")} = ${value}.`,
    kind: "static",
    assignments: treatments.map((variable) => ({ variable, value })),
    rules: []
  });
  return [make("all-treated", "Treated", 1), make("none-treated", "Untreated", 0)];
}

export function deriveAdjustmentSpec(
  document: LegacyGraphDocument,
  override?: { exposure?: string; outcome?: string }
): AdjustmentSpec | null {
  const meta = normalizeGraphDocumentMetadata(document.metadata).longitudinal;
  const variables = meta.variables;
  const hasMeta = Object.keys(variables).length > 0;
  const order = new Map(meta.timePoints.map((point, index) => [point.id, point.order ?? index]));
  const byTime = (id: string) => {
    const time = variables[id]?.time;
    return time && order.has(time) ? order.get(time)! : Number.MAX_SAFE_INTEGER;
  };
  const nodeIds = new Set(document.graph.nodes.map((node) => node.id));

  // Compatibility path for projected v2 documents. Canonical v3 callers use
  // deriveAdjustmentSpecFromPlan below and supply the controls explicitly.
  let covariates = document.graph.nodes
    .filter((node) => node.roles.adjusted)
    .map((node) => node.id)
    .sort((a, b) => byTime(a) - byTime(b));

  const ofRole = (role: string) => Object.entries(variables)
    .filter(([id, variable]) => variable.role === role && nodeIds.has(id))
    .map(([id]) => id)
    .sort((a, b) => byTime(a) - byTime(b));

  // Treatments: the metadata treatment role captures multi-step regimens (A0,A1,A2);
  // a classic single-exposure graph falls back to the [exposure] role.
  let treatments = override?.exposure
    ? [override.exposure]
    : hasMeta ? ofRole("treatment") : document.graph.nodes.filter((node) => node.roles.exposure).map((node) => node.id);
  const censoring = ofRole("censoring");
  // The estimand declares the outcome explicitly (e.g. SNAFT observes a death
  // indicator, not the latent failure time); fall back to the role heuristics.
  let outcome: string | undefined = override?.outcome
    ?? (meta.estimands[0]?.outcome && nodeIds.has(meta.estimands[0].outcome) ? meta.estimands[0].outcome : undefined)
    ?? (hasMeta ? ofRole("outcome").sort((a, b) => byTime(b) - byTime(a))[0] : undefined)
    ?? document.graph.nodes.find((node) => node.roles.outcome)?.id;

  if (treatments.length === 0 || !outcome) return null;
  const outcomeId = outcome;
  covariates = covariates.filter((id) => id !== outcomeId && !treatments.includes(id) && !censoring.includes(id));

  const adjustedNodes = document.graph.nodes.filter((node) => node.roles.adjusted);
  const standardize = adjustedNodes.length === 0
    ? true
    : adjustedNodes.every((node) => normalizeVariableModel(node.variable).adjustment.standardize !== false);

  const outcomeNode = document.graph.nodes.find((node) => node.id === outcomeId);
  const outcomeScale: "risk" | "mean" = outcomeNode && normalizeVariableModel(outcomeNode.variable).valueType === "binary" ? "risk" : "mean";

  const strategies: [TreatmentStrategy, TreatmentStrategy] = meta.treatmentStrategies.length >= 2 && meta.treatmentStrategies[0] && meta.treatmentStrategies[1]
    ? [meta.treatmentStrategies[0], meta.treatmentStrategies[1]]
    : synthesizeBinaryStrategies(treatments);

  const covariateEncodings = Object.fromEntries(adjustedNodes.map(node => {
    const adjustment = normalizeVariableModel(node.variable).adjustment;
    return [node.id, adjustment.method === "bins" ? { kind: "bins" as const, cutpoints: [...adjustment.cutpoints] } : { kind: "native" as const }];
  }));
  return { treatments, covariates, covariateEncodings, outcome: outcomeId, standardize, censoring, outcomeScale, strategies };
}

/** Compile canonical pair-level analysis intent into the estimator's existing execution contract. */
export function deriveAdjustmentSpecFromPlan(document: LegacyGraphDocument, plan: AnalysisPlan): AdjustmentSpec | null {
  const base = deriveAdjustmentSpec(document, { exposure: plan.treatments[0], outcome: plan.outcome });
  if (!base) return null;
  const covariateIds = analysisViewCovariateIds(plan.view);
  const covariates = plan.view.kind === "adjusted" ? plan.view.covariates : plan.view.kind === "stratified" ? plan.view.by : [];
  return {
    ...base,
    modelSource: plan.modelSource,
    treatments: [...plan.treatments],
    outcome: plan.outcome,
    covariates: covariateIds,
    covariateEncodings: Object.fromEntries(covariates.map(c => [c.nodeId, c.encoding])),
    standardize: plan.view.kind === "adjusted",
    propensityPseudocount: plan.propensityPseudocount ?? 0,
    ipwNormalization: plan.ipwNormalization,
    outcomeModelSpec: reconcileAnalysisOutcomeModel(plan.outcomeModelSpec, document.graph, plan, covariates)
  };
}

export function analyzeAdjustment(document: LegacyGraphDocument, spec: AdjustmentSpec, cohort?: LongitudinalCohort): GMethodsComparison | null {
  return compareLongitudinalGMethods(document, {
    modelSource: spec.modelSource,
    models: spec.models,
    benchmarkModels: spec.benchmarkModels,
    ipwNormalization: spec.ipwNormalization,
    treatmentVariables: spec.treatments,
    timeVaryingCovariates: spec.covariates,
    covariateEncodings: spec.covariateEncodings,
    outcome: spec.outcome,
    strategies: spec.strategies,
    censoringVariables: spec.censoring.length > 0 ? spec.censoring : undefined,
    outcomeScale: spec.outcomeScale,
    covariateBasis: spec.covariateBasis ?? "linear",
    outcomeModel: spec.outcomeModel,
    propensityPseudocount: spec.propensityPseudocount,
    outcomeModelSpec: spec.outcomeModelSpec
  }, cohort);
}

export function computeOverlapDiagnostic(document: LegacyGraphDocument, config: GMethodsComparisonConfig, observedCohort?: LongitudinalCohort): OverlapDiagnostic | null {
  const treatment = config.treatmentVariables[0];
  if (!treatment || config.timeVaryingCovariates.length === 0 || !config.strategies) return null;
  if (observedCohort && [treatment, ...config.timeVaryingCovariates].some(id => !observedCohort.result.nodeStates[id])) return null;
  const cohort = observedCohort ?? simulateLongitudinalCohort(document);
  const [left, right] = config.strategies;
  const models = resolveEstimationModels(cohort, config);
  if (!models.propensity.ok) return null;
  const treated: number[] = [];
  const control: number[] = [];
  const controlWeights: number[] = [];
  for (const [index, row] of cohort.rows.entries()) {
    const p = models.propensity.model.probability(treatment, row);
    if (!Number.isFinite(p)) return null;
    if (matchesStrategy(row, left, config.treatmentVariables)) treated.push(p);
    else if (matchesStrategy(row, right, config.treatmentVariables)) {
      control.push(p);
      controlWeights.push((cohort.weights[index] ?? 1) / (row[treatment] === 1 ? p : 1 - p));
    }
  }
  if (treated.length === 0 || control.length === 0) return null;
  const all = [...treated, ...control];
  const lo = Math.max(Math.min(...treated), Math.min(...control));
  const hi = Math.min(Math.max(...treated), Math.max(...control));
  const inSupport = all.filter((p) => p >= lo && p <= hi).length;
  return {
    treatment,
    treatedPropensities: treated,
    controlPropensities: control,
    controlSampleSize: control.length,
    controlEffectiveSampleSize: effectiveSampleSize(controlWeights) ?? 0,
    minPropensity: Math.min(...all),
    maxControlWeight: Math.max(...controlWeights),
    commonSupportShare: inSupport / all.length,
    propensityModel: models.propensity.description
  };
}

export function adjustmentOverlap(document: LegacyGraphDocument, spec: AdjustmentSpec, cohort?: LongitudinalCohort): OverlapDiagnostic | null {
  return computeOverlapDiagnostic(document, {
    modelSource: spec.modelSource,
    models: spec.models,
    benchmarkModels: spec.benchmarkModels,
    ipwNormalization: spec.ipwNormalization,
    treatmentVariables: spec.treatments,
    timeVaryingCovariates: spec.covariates,
    covariateEncodings: spec.covariateEncodings,
    outcome: spec.outcome,
    strategies: spec.strategies,
    censoringVariables: spec.censoring.length > 0 ? spec.censoring : undefined,
    outcomeScale: spec.outcomeScale,
    covariateBasis: spec.covariateBasis ?? "linear",
    outcomeModel: spec.outcomeModel,
    propensityPseudocount: spec.propensityPseudocount,
    outcomeModelSpec: spec.outcomeModelSpec
  }, cohort);
}

// Heuristic verdict on whether positivity/overlap looks satisfied. Positivity fails two distinct
// ways, so the rule combines both: a common-support GAP (the treated and control PS ranges don't
// overlap) and WEIGHT CONCENTRATION (a low effective sample size or a single dominating IP weight).
// Thresholds calibrated against the example set: every clean example sits at ESS ≥ 56%, support
// ≥ 96%, max weight ≤ 4.3; the designed positivity showcase trips on ESS 44% / max weight 20×; the
// LaLonde-PSID replay trips hard on support 41% / ESS 7%. (The simulation is seeded, so stable.)
export function positivityStatus(overlap: OverlapDiagnostic): PositivityStatus {
  const essFraction = overlap.controlEffectiveSampleSize / Math.max(1, overlap.controlSampleSize);
  if (overlap.commonSupportShare < 0.6 || essFraction < 0.15) return "violated";
  if (overlap.commonSupportShare < 0.9 || essFraction < 0.5 || overlap.maxControlWeight > 10) return "warning";
  return "ok";
}
