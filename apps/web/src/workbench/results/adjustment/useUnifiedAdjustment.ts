import type { AnalysisIntent, ExampleModel, GraphModel, LegacyGraphDocument, LongitudinalCohort, ModelDocument } from "@nudagitty/core";
import { recordedGeneratorDocument, canvasEstimationModels, analysisPlanForQuestion, analyzeAdjustment, deriveAdjustmentSpecFromPlan, normalizeVariableModel } from "@nudagitty/core";
import { useCallback, useMemo } from "react";
import type { buildSimulationDerivedCache } from "../../../shared/simulation/scatterStats";
import { pairDerivedSummary } from "../../../shared/simulation/scatterStats";
import type { ScatterPair } from "../question/pairs";

type SimulationDerived = ReturnType<typeof buildSimulationDerivedCache>;

// Classic examples (no what-if module) get the SAME canonical g-method panel as the longitudinal
// ones, derived from the current adjust/condition operations + the pair. Extracted verbatim from
// App() as the contiguous computeUnifiedAdjustment useCallback + its two useMemo applications;
// call order and every dependency array are preserved.
export function useUnifiedAdjustment(
  activeExample: ExampleModel | null,
  computationDocument: LegacyGraphDocument,
  analysisIntent: AnalysisIntent,
  authoringGraph: GraphModel,
  simulationDerived: SimulationDerived,
  activeOutputPair: ScatterPair,
  defaultOutputPair: ScatterPair,
  observedCohort?: LongitudinalCohort,
  modelDocument?: ModelDocument
) {
  const computeUnifiedAdjustment = useCallback((pair: ScatterPair) => {
    if (activeExample?.outputModule?.startsWith("what-if-") || activeExample?.outputModule?.startsWith("literature-") || activeExample?.outputModule === "support-rhc") return null;
    const pairQuestion = { treatments: [pair.x], outcome: pair.y };
    const plan = analysisPlanForQuestion(analysisIntent, pairQuestion, authoringGraph);
    const spec = deriveAdjustmentSpecFromPlan(computationDocument, plan);
    // Show the observed/re-simulated effect graph for ANY exposure→outcome pair, even with no
    // adjustment set (mediation, a randomized treatment, a selection example) — observed-vs-oracle is
    // always informative. With an empty set the from-data methods collapse toward the crude contrast,
    // which is honest ("nothing to adjust"); an IV example keeps them too (unmeasured confounder).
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
  const demoUnifiedAdjustment = useMemo(() =>
    activeOutputPair.x === defaultOutputPair.x && activeOutputPair.y === defaultOutputPair.y
      ? unifiedAdjustment : computeUnifiedAdjustment(defaultOutputPair),
  [activeOutputPair, defaultOutputPair, unifiedAdjustment, computeUnifiedAdjustment]);
  return { unifiedAdjustment, demoUnifiedAdjustment };
}
