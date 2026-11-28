import type { LegacyGraphDocument, LongitudinalCohort, ModelDocument, AnalysisPlan } from "@nudagitty/core";
import { canvasEstimationModels, deriveAdjustmentSpecFromPlan, adjustmentOverlap, deriveAdjustmentSpec, positivityStatus } from "@nudagitty/core";
import { useMemo } from "react";

// Overlap/positivity diagnostic, computed once per (signature-stable) computationDocument — so it
// does NOT re-run on node drags — and shared by the toolbar badge and the overlap modal. Extracted
// verbatim from App(); the useMemo dependency array is preserved.
export function useOverlapDiagnostic(computationDocument: LegacyGraphDocument, cohort?: LongitudinalCohort, document?: ModelDocument, plan?: AnalysisPlan) {
  const overlapDiagnostic = useMemo(() => {
    const spec = plan ? deriveAdjustmentSpecFromPlan(computationDocument, plan) : deriveAdjustmentSpec(computationDocument);
    if (spec && document && plan?.modelSource === "canvas") spec.models = canvasEstimationModels(document, spec.treatments, spec.outcome);
    return spec ? adjustmentOverlap(computationDocument, spec, cohort) : null;
  }, [computationDocument, cohort, document, plan]);
  const positivity = overlapDiagnostic ? positivityStatus(overlapDiagnostic) : "ok";
  return { overlapDiagnostic, positivity };
}
