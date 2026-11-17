import type { AdjustmentSpec, GMethodsComparison, MethodSurvivalCurve, SurvivalCurvePoint } from "@nudagitty/core";
import {
  analyzeAdjustment,
  cohortFromSimulationResult,
  deriveAdjustmentSpec,
  estimateSurvivalCurve,
  nodeReplaysData,
  normalizeVariableModel,
  observedMethodSurvivalCurves,
  runSimulation
} from "@nudagitty/core";
import { formatSignedValue } from "../../../shared/formatting";
import { describeEstimand } from "../estimand";
import { weightedConditionalMean } from "../helpers";
import type { OutputContext } from "../types";
import { weightedConditionalMeanOfDifference } from "./stats";
import type {
  HuhCompletedOutput,
  HuhMetric,
  WhatIfAdvancedOutput,
  WhatIfOutputScale,
  WhatIfStrategySurvivalSummary,
  WhatIfSurvivalSummary
} from "./types";
import { WHAT_IF_OUTPUT_CONFIGS } from "./whatIfInterpretation";

export function computeWhatIfAdvancedOutput(context: OutputContext, moduleId: string): WhatIfAdvancedOutput | null {
  const config = WHAT_IF_OUTPUT_CONFIGS[moduleId];
  if (!config) return null;
  // Same unified pipeline as every other example: derive the spec from the graph's
  // operations, then run the shared engine.
  const derivedSpec = deriveAdjustmentSpec(context.document);
  if (!derivedSpec) return null;
  const spec = { ...derivedSpec, modelSource: context.analysisModelSource, outcomeModelSpec: context.outcomeModelSpec, propensityPseudocount: context.propensityPseudocount };
  const outcomeScale: WhatIfOutputScale = spec.outcomeScale;
  const outcomeNode = context.document.graph.nodes.find((node) => node.id === spec.outcome);
  const outcomeUnit = outcomeNode?.variable.unit ?? "";
  const comparison = analyzeAdjustment(context.document, spec, context.sampleSource === "observed" ? cohortFromSimulationResult(context.simulation) : undefined);
  const source = context.document.metadata.sources.find((candidate) => candidate.id === "hernan-robins-what-if");
  const survivalSpec = config.survivalSpecId
    ? context.document.metadata.longitudinal.survivalOutputs.find((spec) => spec.id === config.survivalSpecId)
    : null;
  const survival = survivalSpec ? summarizeSurvival(context, survivalSpec.id, comparison, spec) : null;
  return {
    badge: config.badge,
    title: config.title,
    view: config.view ?? "generic",
    denominatorsOpen: config.denominatorsOpen ?? false,
    comparison,
    survival,
    outcomeScale,
    outcomeUnit,
    conclusion: config.conclusion(comparison, outcomeScale, outcomeUnit),
    source: source ? `${source.authors}, ${source.title} (${source.year}).` : "Inspired by Hernan and Robins, Causal Inference: What If.",
    sourceUrl: source?.url ?? "",
    sourceDetail: source ? `${source.chapter}${source.section ? `, ${source.section}` : ""}${source.reference ? ` (${source.reference})` : ""}.` : ""
  };
}

export function survivalSummaryFromPoints(strategyId: string, label: string, points: SurvivalCurvePoint[]): WhatIfStrategySurvivalSummary {
  const last = points[points.length - 1];
  return {
    strategyId,
    label,
    points,
    finalRisk: last?.risk ?? null,
    finalSurvival: last?.survival ?? null,
    totalEvents: points.reduce((sum, point) => sum + point.events, 0),
    totalCensored: points.reduce((sum, point) => sum + point.censored, 0),
    sampleSize: 0,
    effectiveSampleSize: null
  };
}

export function summarizeSurvival(context: OutputContext, specId: string, comparison: GMethodsComparison | null, adjustmentSpec: AdjustmentSpec | null): WhatIfSurvivalSummary | null {
  const spec = context.document.metadata.longitudinal.survivalOutputs.find((candidate) => candidate.id === specId);
  if (!spec) return null;
  const natural = survivalSummaryFromResult("natural-course", "natural course", context.simulation, spec);
  const strategies = comparison
    ? comparison.strategyEvaluations
      .map((evaluation) => survivalSummaryFromResult(evaluation.strategy.id, evaluation.strategy.label, evaluation.result, spec))
      .filter((summary): summary is WhatIfStrategySurvivalSummary => summary !== null)
    : [];
  if (!natural && strategies.length === 0) return null;
  const left = strategies[0] ?? null;
  const right = strategies[1] ?? null;
  // g-formula is the re-simulated curve; also compute the crude (naive) and IPCW-weighted
  // curves from the observed cohort so the dropdown can swap the whole trajectory.
  const curvesByMethod: WhatIfSurvivalSummary["curvesByMethod"] = { g_formula: strategies };
  if (comparison && adjustmentSpec) {
    const labelOf = (id: string) => comparison.strategies.find((strategy) => strategy.id === id)?.label ?? id;
    const wrap = (curve: MethodSurvivalCurve) => ({ ...survivalSummaryFromPoints(curve.strategyId, labelOf(curve.strategyId), curve.points), reason: curve.reason });
    const observed = observedMethodSurvivalCurves(cohortFromSimulationResult(context.simulation), spec, {
      modelSource: adjustmentSpec.modelSource,
      models: adjustmentSpec.models,
      treatmentVariables: adjustmentSpec.treatments,
      timeVaryingCovariates: adjustmentSpec.covariates,
      outcome: adjustmentSpec.outcome,
      censoringVariables: adjustmentSpec.censoring,
      propensityPseudocount: adjustmentSpec.propensityPseudocount,
      strategies: adjustmentSpec.strategies
    }, adjustmentSpec.strategies);
    curvesByMethod.naive = observed.naive.map(wrap);
    curvesByMethod.ipw = observed.ipw.map(wrap);
  }
  return {
    label: spec.label,
    strategies,
    natural,
    riskDifference: left && right && left.finalRisk !== null && right.finalRisk !== null ? left.finalRisk - right.finalRisk : null,
    survivalDifference: left && right && left.finalSurvival !== null && right.finalSurvival !== null ? left.finalSurvival - right.finalSurvival : null,
    curvesByMethod
  };
}

export function survivalSummaryFromResult(strategyId: string, label: string, result: OutputContext["simulation"], spec: NonNullable<OutputContext["document"]["metadata"]["longitudinal"]["survivalOutputs"][number]>): WhatIfStrategySurvivalSummary | null {
  const cohort = cohortFromSimulationResult(result);
  const points = estimateSurvivalCurve(cohort, spec);
  if (points.length === 0) return null;
  const last = points[points.length - 1]!;
  return {
    strategyId,
    label,
    points,
    finalRisk: last.risk,
    finalSurvival: last.survival,
    totalEvents: points.reduce((sum, point) => sum + point.events, 0),
    totalCensored: points.reduce((sum, point) => sum + point.censored, 0),
    sampleSize: cohort.sampleSize,
    effectiveSampleSize: result.conditioning.effectiveSampleSize
  };
}


// Generic, example-agnostic diagnosis derived from the DAG structure: classify each
// conditioned node (backdoor / collider / neutral), state the estimand, compute the crude
// vs. causal (do) contrast for a binary exposure, and detect the gain-score pattern (a
// continuous baseline measure of the outcome). This replaces hand-written per-example cards.
export function computeStructuralDiagnosis(context: OutputContext): HuhCompletedOutput | null {
  const { analysis, document, simulation } = context;
  const exposureId = analysis.exposures[0];
  const outcomeId = analysis.outcomes[0];
  if (!exposureId || !outcomeId) return null;
  const exposureNode = document.graph.nodes.find((node) => node.id === exposureId);
  const outcomeNode = document.graph.nodes.find((node) => node.id === outcomeId);
  if (!exposureNode || !outcomeNode) return null;
  const exposureVar = normalizeVariableModel(exposureNode.variable);
  const outcomeVar = normalizeVariableModel(outcomeNode.variable);
  const exposureState = simulation.nodeStates[exposureId];
  const outcomeState = simulation.nodeStates[outcomeId];
  if (!exposureState || !outcomeState) return null;
  const exposureBinary = exposureVar.valueType === "binary";

  const colliders = analysis.conditioningRoles.filter((role) => role.classification === "collider");
  const adjusters = analysis.conditioningRoles.filter((role) => role.classification === "backdoor");
  const minimalSet = analysis.totalEffect.minimalSets[0] ?? [];
  const nodeLabel = (id: string) => document.graph.nodes.find((node) => node.id === id)?.label ?? id;

  const metrics: HuhMetric[] = [];
  let crudeContrast: number | null = null;
  let causalContrast: number | null = null;
  if (exposureBinary) {
    const treated = weightedConditionalMean(exposureState, outcomeState, 1);
    const control = weightedConditionalMean(exposureState, outcomeState, 0);
    crudeContrast = treated !== null && control !== null ? treated - control : null;
    const outcomeReplays = nodeReplaysData(document, outcomeId);
    if (context.benchmark === undefined && !outcomeReplays) {
      const doTreated = runSimulation(document.graph, { ...document.simulation, overrides: { [exposureId]: 1 }, selections: {} });
      const doControl = runSimulation(document.graph, { ...document.simulation, overrides: { [exposureId]: 0 }, selections: {} });
      const dt = doTreated.nodeStates[outcomeId]?.empirical.mean;
      const dc = doControl.nodeStates[outcomeId]?.empirical.mean;
      causalContrast = dt !== null && dt !== undefined && dc !== null && dc !== undefined ? dt - dc : null;
    }
    const pairedCount = exposureState.empirical.samples.filter((value, index) =>
      Number.isFinite(value) && Number.isFinite(outcomeState.empirical.samples[index])).length;
    if (crudeContrast !== null) metrics.push({ label: "crude contrast", value: formatSignedValue(crudeContrast), detail: `${pairedCount} ${context.sampleSource === "observed" ? "observed rows" : "simulated draws"} · unadjusted`, numericValue: crudeContrast });
    if (context.benchmark !== undefined) metrics.push({ label: "DGP benchmark", value: context.benchmark?.value == null ? "—" : formatSignedValue(context.benchmark.value),
      detail: context.benchmark ? [context.benchmark.method, context.benchmark.n, context.benchmark.population, context.benchmark.issue].filter(Boolean).join(" · ") : "Updating…",
      numericValue: context.benchmark?.value ?? undefined });
    if (context.benchmark === undefined && outcomeReplays) metrics.push({ label: "simulated do() benchmark", value: "—", detail: "Unavailable: the outcome is read from data, not generated by a causal model." });
    if (causalContrast !== null) metrics.push({ label: "simulated do() benchmark", value: formatSignedValue(causalContrast), detail: "DGP oracle; unavailable in observational data", numericValue: causalContrast });
  }

  // gain-score pattern: a backdoor adjuster that is a continuous baseline measure of the
  // outcome (same unit, and a direct cause of the outcome) — e.g. Lord's baseline weight.
  const gainNode = adjusters
    .map((role) => document.graph.nodes.find((node) => node.id === role.node))
    .find((node) => {
      if (!node) return false;
      const variable = normalizeVariableModel(node.variable);
      const parentOfOutcome = document.graph.edges.some((edge) => edge.kind === "directed" && edge.source === node.id && edge.target === outcomeId);
      return variable.valueType !== "binary" && variable.unit.length > 0 && variable.unit === outcomeVar.unit && parentOfOutcome;
    });
  let gainScore: number | null = null;
  let baselineImbalance: number | null = null;
  if (gainNode && exposureBinary) {
    const gainState = simulation.nodeStates[gainNode.id];
    if (gainState) {
      const treated = weightedConditionalMean(exposureState, gainState, 1);
      const control = weightedConditionalMean(exposureState, gainState, 0);
      baselineImbalance = treated !== null && control !== null ? treated - control : null;
      const gainTreated = weightedConditionalMeanOfDifference(exposureState, outcomeState, gainState, 1);
      const gainControl = weightedConditionalMeanOfDifference(exposureState, outcomeState, gainState, 0);
      gainScore = gainTreated !== null && gainControl !== null ? gainTreated - gainControl : null;
      if (baselineImbalance !== null) metrics.push({ label: `${gainNode.label} imbalance`, value: formatSignedValue(baselineImbalance), detail: "the groups differ on the baseline measure", numericValue: baselineImbalance });
      if (gainScore !== null) metrics.push({ label: "change-score (gain)", value: formatSignedValue(gainScore), detail: `gain ${outcomeNode.label} − ${gainNode.label} — the effect on the change`, numericValue: gainScore });
    }
  }

  // Continuous-exposure selection examples (chess, restaurant collider) have no binary contrast
  // metrics, but a conditioning operation still has a well-defined estimand + structure worth showing.
  if (metrics.length === 0 && analysis.conditioningRoles.length === 0) return null;

  const primaryRole = analysis.conditioningRoles[0];
  const primaryNode = primaryRole ? document.graph.nodes.find((node) => node.id === primaryRole.node) : undefined;
  const operationNodes = primaryRole
    ? analysis.conditioningRoles
      .filter((role) => role.operation === primaryRole.operation)
      .map((role) => nodeLabel(role.node))
    : [];
  const estimand = describeEstimand({
    operation: primaryRole?.operation ?? "none",
    exposureLabel: exposureNode.label,
    outcomeLabel: outcomeNode.label,
    nodeLabel: primaryNode?.label ?? primaryRole?.node,
    nodeLabels: operationNodes,
    value: primaryNode && normalizeVariableModel(primaryNode.variable).valueType === "binary" ? 1 : undefined
  });

  const hasGainScore = gainNode !== undefined && gainScore !== null;
  let conclusion: string;
  let recommendation: string;
  let descriptiveOnly = false;
  if (colliders.length > 0) {
    conclusion = `${colliders[0]!.node} is a collider on ${exposureNode.label} → ${outcomeNode.label}; conditioning on it opens a biasing path, so the unconditioned (crude) estimate is the unbiased one.`;
    recommendation = `Do not control for ${colliders.map((role) => role.node).join(", ")}.`;
  } else if (hasGainScore) {
    conclusion = `Two analyses of the same pre/post data disagree. The change score (gain in ${outcomeNode.label}) makes ${exposureNode.label} look like ${formatSignedValue(gainScore!)}, while adjusting for ${gainNode!.label} (ANCOVA) gives ${causalContrast !== null ? formatSignedValue(causalContrast) : "n/a"}. These are different estimands — the effect on the change versus the effect at a fixed ${gainNode!.label}. The groups start ${baselineImbalance !== null ? `${formatSignedValue(baselineImbalance)} apart` : "apart"} on ${gainNode!.label} and high scorers regress toward the mean, so the two diverge. This is Lord's paradox, not generic confounding.`;
    recommendation = `Choose the estimand before comparing: effect on the change (change score) versus the effect at equal ${gainNode!.label} (ANCOVA / adjust). With non-random groups the change score is biased for the level effect.`;
  } else if (adjusters.length > 0 || analysis.openBiasingPathCount > 0) {
    const currentAdjustment = analysis.conditioningRoles.filter((role) => role.operation === "adjust").map((role) => nodeLabel(role.node));
    if (analysis.totalEffect.valid) {
      conclusion = `${exposureNode.label} → ${outcomeNode.label} is identified by the current adjustment set.`;
      recommendation = `Adjustment set: ${currentAdjustment.join(", ") || minimalSet.map(nodeLabel).join(", ")}.`;
    } else {
      conclusion = `Effect not identified: ${analysis.openBiasingPathCount} biasing path${analysis.openBiasingPathCount === 1 ? " remains" : "s remain"} open for ${exposureNode.label} → ${outcomeNode.label}.`;
      recommendation = minimalSet.length > 0
        ? `Use a valid set such as ${minimalSet.map(nodeLabel).join(", ")}; the current set (${currentAdjustment.join(", ") || "none"}) is insufficient.`
        : "No valid observed adjustment set is available in this graph.";
    }
  } else if (context.sampleSource === "observed" && document.metadata.causal.status !== "working_complete") {
    descriptiveOnly = true;
    conclusion = "The crude contrast describes the observed groups. The causal assumptions for this comparison are not complete.";
    recommendation = "Specify the causal assumptions before interpreting this difference as a treatment effect.";
  } else {
    conclusion = `No open biasing paths between ${exposureNode.label} and ${outcomeNode.label}; the crude contrast ${crudeContrast !== null ? formatSignedValue(crudeContrast) : ""} is already the causal effect.`;
    recommendation = "No adjustment needed.";
  }

  return {
    badge: descriptiveOnly ? "observed" : colliders.length > 0 ? "bad control" : hasGainScore ? "estimand split" : analysis.totalEffect.valid ? "identified" : "not identified",
    conclusion,
    metrics,
    bullets: [
      { label: "Estimand", text: `${estimand.formal} — ${estimand.plain}` },
      { label: "Action", text: recommendation }
    ]
  };
}
