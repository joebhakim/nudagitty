import type { AnalysisIntent, ExampleModel, GraphModel, LegacyGraphDocument, LongitudinalCohort, ModelDocument } from "@nudagitty/core";
import { recordedGeneratorDocument, canvasEstimationModels, analysisPlanForQuestion, analyzeAdjustment, deriveAdjustmentSpecFromPlan, normalizeVariableModel } from "@nudagitty/core";
import { useCallback, useMemo } from "react";
import type { buildSimulationDerivedCache } from "../../../shared/simulation/scatterStats";
import { pairDerivedSummary } from "../../../shared/simulation/scatterStats";
import type { ScatterPair } from "../question/pairs";

type SimulationDerived = ReturnType<typeof buildSimulationDerivedCache>;

// Classic examples (no what-if module) get the SAME canonical g-method panel as the longitudinal
// ones, derived from the current adjust/condition operations and the selected pair.
export function useUnifiedAdjustment(
  activeExample: ExampleModel | null,
  computationDocument: LegacyGraphDocument,
  analysisIntent: AnalysisIntent,
  authoringGraph: GraphModel,
  simulationDerived: SimulationDerived,
  activeOutputPair: ScatterPair,
  observedCohort?: LongitudinalCohort,
  modelDocument?: ModelDocument,
  benchmark?: import("@nudagitty/core").EstimandResult | null
) {
  const computeUnifiedAdjustment = useCallback((pair: ScatterPair) => {
    if (activeExample?.outputModule?.startsWith("what-if-") || activeExample?.outputModule?.startsWith("literature-") || activeExample?.outputModule === "support-rhc") return null;
    const pairQuestion = { treatments: [pair.x], outcome: pair.y };
    const plan = analysisPlanForQuestion(analysisIntent, pairQuestion, authoringGraph);
    const spec = deriveAdjustmentSpecFromPlan(computationDocument, plan);
    // An empty graph adjustment set still permits comparison. Canvas estimators use their
    // authored factor inputs independently of that set; empirical strata use the selected set.
    if (!spec) return null;
    // g-methods contrast two treatment arms — only meaningful for a BINARY treatment. For a continuous
    // exposure (e.g. the chess IQ selection example) skip the unified panel; the estimand/structure
    // still render via the structural diagnosis.
    const treatmentNode = computationDocument.graph.nodes.find((node) => node.id === (spec.treatments[0] ?? pair.x));
    if (treatmentNode && normalizeVariableModel(treatmentNode.variable).valueType !== "binary") return null;
    if (plan.modelSource === "canvas" && modelDocument) spec.models = canvasEstimationModels(modelDocument, spec.treatments, spec.outcome);
    const recordedGenerator = modelDocument ? recordedGeneratorDocument(modelDocument, spec.outcome) : null;
    if (recordedGenerator) spec.benchmarkModels = canvasEstimationModels(recordedGenerator, spec.treatments, spec.outcome);
    const comparison = analyzeAdjustment(computationDocument, spec, observedCohort);
    if (!comparison) return null;
    const outcomeNode = computationDocument.graph.nodes.find((node) => node.id === spec.outcome);
    // Observed individual outcome-by-treatment points (the swarm + the observed mean/CI) for the
    // effect graph; treatment node id is kept so the graph can style the X axis like other charts.
    const observed = pairDerivedSummary(simulationDerived, spec.treatments[0] ?? pair.x, spec.outcome);
    return { comparison, outcomeScale: spec.outcomeScale, outcomeUnit: outcomeNode?.variable.unit ?? "", points: observed.points, treatmentId: spec.treatments[0] ?? pair.x };
  }, [activeExample, analysisIntent, authoringGraph, computationDocument, simulationDerived, observedCohort, modelDocument]);
  const unifiedAdjustment = useMemo(() => computeUnifiedAdjustment(activeOutputPair), [computeUnifiedAdjustment, activeOutputPair]);
  const withBenchmark = useMemo(() => {
    if (!unifiedAdjustment || benchmark === undefined) return unifiedAdjustment;
    const result = benchmark ?? { value: null, method: "Unavailable" as const, population: "", description: "", issue: "Updating DGP calculation…" };
    const comparison = { ...unifiedAdjustment.comparison, benchmarkCalculation: result, estimates: unifiedAdjustment.comparison.estimates.map(estimate => estimate.id !== "g_formula" ? estimate : {
      ...estimate, label: "DGP benchmark", estimate: result.value,
      diagnostics: [result.issue ?? result.description, result.population, `${result.method}${result.n ? ` · ${result.n}` : ""}`],
      arms: estimate.arms.map((arm, i) => ({ ...arm, mean: result.arms ? i === 0 ? result.arms.treated : result.arms.control : null,
        points: null, effectiveSampleSize: null })) as typeof estimate.arms
    }) };
    return { ...unifiedAdjustment, comparison };
  }, [unifiedAdjustment, benchmark]);
  return { unifiedAdjustment: withBenchmark };
}
