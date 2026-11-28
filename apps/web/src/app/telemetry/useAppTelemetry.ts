import type { AnalysisPlan, AnalysisReport, ExampleModel, LegacyGraphDocument, SimulationResult } from "@nudagitty/core";
import { findNode, structuralRoleOf } from "@nudagitty/core";
import { useMemo } from "react";
import type { ChartKind, EmptyReason, FunnelRole, OutputKind } from "./analytics";
import { useAnalyticsTelemetry, type TelemetrySignals } from "./analyticsTelemetry";
import type { Selection } from "../../workbench/canvas/types";
import { isBinaryGraphNode } from "../../shared/simulation/scatterStats";
import type { ComputedCompletedOutput } from "../../workbench/results/modules";
import type { ScatterPair } from "../../workbench/results/question/pairs";

// Granular, privacy-preserving telemetry (see analyticsTelemetry). Every field is
// a categorical signal derived from the analysis report / simulation summary —
// never a node label or free-form value — so it stays banner-free. Extracted verbatim
// from App() as the contiguous telemetrySignals useMemo + the useAnalyticsTelemetry hook;
// call order and the dependency array are unchanged.
export function useAppTelemetry(
  activeExample: ExampleModel | null,
  analysis: AnalysisReport,
  completedOutput: ComputedCompletedOutput | null,
  document: LegacyGraphDocument,
  selection: Selection | null,
  simulation: SimulationResult,
  activeOutputPair: ScatterPair,
  plan: AnalysisPlan
): void {
  const telemetrySignals = useMemo<TelemetrySignals>(() => {
    const hasEstimand = analysis.exposures.length > 0 && analysis.outcomes.length > 0;
    const selectedNodeId = selection?.kind === "node" ? selection.id : null;
    const conditioningActive = simulation.conditioning.activeConditions.length > 0;
    const acceptedSamples = simulation.conditioning.acceptedSamples;

    const outputKind: OutputKind | null = !hasEstimand ? null
      : plan.view.kind === "adjusted" ? "standardized"
      : plan.view.kind === "stratified" ? "stratified"
      : completedOutput?.result ? "completed"
      : activeExample && !activeExample.outputModule ? "diagnosis"
      : "crude";

    const outputEmptyReason: EmptyReason | null = !hasEstimand ? "no_exposure_outcome"
      : completedOutput && completedOutput.result === null ? "needs_roles"
      : conditioningActive && acceptedSamples === 0 ? "no_data"
      : null;

    let chartKind: ChartKind | null = null;
    if (activeOutputPair) {
      const xNode = findNode(document.graph, activeOutputPair.x);
      const yNode = findNode(document.graph, activeOutputPair.y);
      if (xNode && yNode) {
        const xBinary = isBinaryGraphNode(xNode, simulation.nodeStates[xNode.id]);
        const yBinary = isBinaryGraphNode(yNode, simulation.nodeStates[yNode.id]);
        chartKind = xBinary && yBinary ? "category_binary"
          : xBinary && !yBinary ? "category_continuous"
          : !xBinary && yBinary ? "risk_curve"
          : "scatter";
      }
    }

    return {
      exampleId: activeExample?.id ?? "",
      selectedNodeId,
      selectedRole: selectedNodeId ? (structuralRoleOf(document.graph, analysis, selectedNodeId) as FunnelRole) : null,
      outputKind,
      outputEmptyReason,
      chartKind,
      badControlActive: analysis.conditioningRoles.some((role) => role.opensBiasingPath),
      simStatus: conditioningActive && acceptedSamples === 0 ? "empty" : "ok",
      conditioningActive,
      samplingMethod: simulation.conditioning.empiricalMethod,
      acceptedSamples
    };
  }, [activeExample, analysis, completedOutput, document, selection, simulation, activeOutputPair, plan.view.kind]);
  useAnalyticsTelemetry(telemetrySignals);
}
