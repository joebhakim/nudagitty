import type {
  CategoricalEffectComparison,
  ContinuousEffectComparison,
  GMethodsComparison,
  LegacyGraphDocument,
  OutcomeModelSpec
} from "@nudagitty/core";
import type { BinaryAdjustmentOutput, BinaryContinuousAdjustmentOutput } from "./types";
import type { ResultPendingState } from "../../app/workers/useDerivedGraphs";
import type { ScatterPoint } from "../../shared/charts/CategoryOutcomePlot";
import { resultPendingActive } from "./comparison/relationSummary";
import { CategoricalEffectReadout } from "./comparison/CategoricalEffectReadout";
import { CompletedOutputPanel } from "./CompletedOutputPanel";
import { ContinuousEffectReadout } from "./comparison/ContinuousEffectReadout";
import type { ComputedCompletedOutput } from "./modules";
import { AuxEstimand, computeStructuralDiagnosis, UnifiedAdjustmentReadout } from "./modules";
import { OutcomeModelEditor } from "./question/OutcomeModelEditor";
import { OutputDocument, type OutputBlock, type OutputMode } from "./OutputDocument";
import { ResultsPendingNotice } from "./comparison/ScatterplotPanel";

export function AdjustedOutputPanel(props: {
  moduleId: string | null;
  computedOutput: ComputedCompletedOutput | null;
  auxDiagnosis?: ReturnType<typeof computeStructuralDiagnosis>;
  binaryOutput: BinaryAdjustmentOutput | null;
  continuousOutput: BinaryContinuousAdjustmentOutput | null;
  unified?: { comparison: GMethodsComparison; outcomeScale: "risk" | "mean"; outcomeUnit: string; points?: ScatterPoint[]; treatmentId?: string } | null;
  continuousEffect?: { comparison: ContinuousEffectComparison; xLabel: string; yLabel: string } | null;
  categoricalEffect?: { comparison: CategoricalEffectComparison; xLabel: string; yLabel: string } | null;
  outcomeModelSpec?: OutcomeModelSpec;
  onOutcomeModelSpecChange?: (spec: OutcomeModelSpec) => void;
  document?: LegacyGraphDocument;
  pending?: ResultPendingState;
  mode?: OutputMode;
  identificationValid?: boolean;
  focusedPredictorId?: string;
}) {
  const mode = props.mode ?? "normal";
  const unifiedPanel = props.unified
    ? <UnifiedAdjustmentReadout mode={mode} identified={props.identificationValid} comparison={props.unified.comparison} outcomeScale={props.unified.outcomeScale} outcomeUnit={props.unified.outcomeUnit} points={props.unified.points} treatmentId={props.unified.treatmentId} outcomeModelSpec={props.outcomeModelSpec} onOutcomeModelSpecChange={props.onOutcomeModelSpecChange} document={props.document} focusedPredictorId={props.focusedPredictorId} />
    : null;
  // Non-binary-exposure analogs of the unified panel: the dose-response method
  // comparison (ordered exposures) or the per-level multi-arm table (categorical).
  const continuousPanel = props.continuousEffect
    ? <ContinuousEffectReadout mode={mode} identified={props.identificationValid} comparison={props.continuousEffect.comparison} xLabel={props.continuousEffect.xLabel} yLabel={props.continuousEffect.yLabel} graph={props.document?.graph} outcomeModelSpec={props.outcomeModelSpec} onOutcomeModelSpecChange={props.onOutcomeModelSpecChange} focusedPredictorId={props.focusedPredictorId} />
    : props.categoricalEffect
      ? <>
          {mode !== "demo" && props.document && props.outcomeModelSpec && props.onOutcomeModelSpecChange && <OutcomeModelEditor graph={props.document.graph} spec={props.outcomeModelSpec} onChange={props.onOutcomeModelSpecChange} focusedPredictorId={props.focusedPredictorId} />}
          <CategoricalEffectReadout mode={mode} identified={props.identificationValid} comparison={props.categoricalEffect.comparison} xLabel={props.categoricalEffect.xLabel} yLabel={props.categoricalEffect.yLabel} />
        </>
      : null;
  const adjustedNodes = props.binaryOutput?.adjustedNodes ?? props.continuousOutput?.adjustedNodes ?? [];
  const pendingNotice = <ResultsPendingNotice pending={props.pending} label="Updating adjusted output" />;
  // Either an example-specific module, or the generic structural diagnosis fallback
  // (computedOutput.moduleId === "structural-diagnosis") when the example has none.
  const effectiveModuleId = props.moduleId ?? props.computedOutput?.moduleId ?? null;
  const showGenericAdjustmentCards = props.computedOutput?.module.presentation?.genericEstimates !== "hidden";
  const renderDocument = (blocks: OutputBlock[]) => (
    <OutputDocument mode={mode} blocks={blocks} busy={resultPendingActive(props.pending)} />
  );
  if (mode === "normal" && effectiveModuleId === "structural-diagnosis" && unifiedPanel) {
    return renderDocument([
      { id: "pending", role: "status", content: pendingNotice },
      { id: "estimate", role: "primary", content: unifiedPanel },
      { id: "graph-assessment", role: "diagnostics", content: <details className="output-box output-assessment">
        <summary><strong>Graph assessment</strong><span>{props.identificationValid ? "Selected set identifies effect" : "Selected set does not identify effect"}</span></summary>
        <CompletedOutputPanel moduleId={effectiveModuleId} computedOutput={props.computedOutput} mode={mode} />
      </details> }
    ]);
  }
  if (effectiveModuleId) {
    return renderDocument([
      { id: "pending", role: "status", content: pendingNotice },
      { id: "estimate", role: mode === "demo" ? "primary" : "methods", content: showGenericAdjustmentCards ? (unifiedPanel ?? continuousPanel) : null },
      { id: "module-result", role: "evidence", content: <CompletedOutputPanel moduleId={effectiveModuleId} computedOutput={props.computedOutput} mode={mode} /> },
      { id: "estimand", role: "target", modes: ["normal"], content: showGenericAdjustmentCards && effectiveModuleId !== "structural-diagnosis" ? <AuxEstimand diagnosis={props.auxDiagnosis ?? null} /> : null }
    ]);
  }
  if (unifiedPanel) {
    return renderDocument([
      { id: "pending", role: "status", content: pendingNotice },
      { id: "estimate", role: mode === "demo" ? "primary" : "methods", content: unifiedPanel }
    ]);
  }
  if (continuousPanel) {
    return renderDocument([
      { id: "pending", role: "status", content: pendingNotice },
      { id: "estimate", role: mode === "demo" ? "primary" : "methods", content: continuousPanel }
    ]);
  }
  if (adjustedNodes.length === 0) {
    return renderDocument([
      { id: "pending", role: "status", content: pendingNotice },
      { id: "empty", role: "status", content: <AdjustedOutputEmptyState /> }
    ]);
  }
  if (!props.moduleId) {
    return renderDocument([
      { id: "pending", role: "status", content: pendingNotice },
      { id: "adjusted-without-estimate", role: "status", content: <div className="adjusted-output-empty">
          <strong>Adjusted variables selected</strong>
          <p>{adjustedNodes.map((node) => node.label).join(", ")} marked adjusted. This custom graph does not have a specialized adjusted-output module yet.</p>
        </div> }
    ]);
  }
  return renderDocument([
    { id: "pending", role: "status", content: pendingNotice },
    { id: "module-result", role: "evidence", content: <CompletedOutputPanel moduleId={props.moduleId} computedOutput={props.computedOutput} mode={mode} /> }
  ]);
}

export function AdjustedOutputEmptyState() {
  return (
    <div className="adjusted-output-empty">
      <strong>No adjustment yet</strong>
      <p>Select a pre-treatment common cause, mark it adjusted, and this panel will show the adjusted comparison or example-specific reveal.</p>
    </div>
  );
}
