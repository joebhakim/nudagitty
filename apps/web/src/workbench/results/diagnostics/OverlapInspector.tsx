import { DistributionChart } from "../../../shared/charts/DistributionChart";
import { distributionBins } from "../../../shared/charts/plotData";
import type { OverlapDiagnostic } from "@nudagitty/core";
import { ARM_COLORS } from "../../../shared/charts/chartColors";

// Overlap / positivity diagnostic for the current adjustment: the per-arm propensity-score
// distribution (the selected treatment model), the inverse-probability-weight summary, and
// the common-support share. Positivity is the one identification assumption checkable from data —
// a control pile near 0 the treated never reach is the violation that makes propensity-based
// adjustment (IPW, matching) fail. Derived live from the document; null unless the example has a
// binary point-treatment adjustment spec with covariates.

// Arm colors from the canonical vocabulary (gray control / teal treated) — the treated arm no longer
// near-collides with the reserved method-blue (--causal).
const OVERLAP_CTRL = ARM_COLORS.untreated;
const OVERLAP_TREAT = ARM_COLORS.treated;

// Propensity-score distribution by arm (share within arm so the two are comparable despite very
// different N). A control pile near 0 that the treated never reach is the positivity violation.
export function OverlapHistogram({ overlap }: { overlap: OverlapDiagnostic }) {
  return <DistributionChart xLabel="P(treatment)" unit="probability" height={164} ariaLabel="Propensity-score distribution by arm" series={[
    { id: "control", label: "Control", source: "observations", color: OVERLAP_CTRL, values: distributionBins(overlap.controlPropensities, [0, 1], "probability", undefined, 20) },
    { id: "treated", label: "Treated", source: "observations", color: OVERLAP_TREAT, values: distributionBins(overlap.treatedPropensities, [0, 1], "probability", undefined, 20) }
  ]} />;
}

export function OverlapInspector(props: { overlap: OverlapDiagnostic | null }) {
  const { overlap } = props;

  if (!overlap) {
    return (
      <div className="overlap-inspector">
        <section>
          <p className="muted">No overlap diagnostic for this example — it needs a binary treatment with adjustment covariates (a point-treatment adjustment spec).</p>
        </section>
      </div>
    );
  }

  return (
    <div className="overlap-inspector">
      <section>
        <h4>Overlap / positivity</h4>
        <div className="overlap-legend">
          <span><i className="overlap-sw" style={{ background: OVERLAP_CTRL }} /> control (n={overlap.controlSampleSize})</span>
          <span><i className="overlap-sw" style={{ background: OVERLAP_TREAT }} /> treated</span>
          <span className="muted">P(treatment) — share within arm</span>
        </div>
        <OverlapHistogram overlap={overlap} />
        <div className="overlap-tiles">
          <div><span>control ESS</span><strong>{Math.round(overlap.controlEffectiveSampleSize)}</strong><small>of {overlap.controlSampleSize} ({Math.round((100 * overlap.controlEffectiveSampleSize) / Math.max(1, overlap.controlSampleSize))}%)</small></div>
          <div><span>min propensity</span><strong>{overlap.minPropensity.toFixed(3)}</strong><small>≈0 ⇒ off support</small></div>
          <div><span>max ctrl weight</span><strong>{overlap.maxControlWeight.toFixed(1)}</strong><small>w = base weight / P(arm | inputs)</small></div>
          <div><span>common support</span><strong>{Math.round(overlap.commonSupportShare * 100)}%</strong><small>rows in overlap</small></div>
        </div>
        <p className="muted overlap-prov">ESS = (Σw)²/Σw² over control IP weights w = base weight / P(arm | inputs), from {overlap.propensityModel}. A control pile near 0 the treated never reach is a positivity violation — IPW/matching break there, so a biased number can hide as a confident one.</p>
      </section>
    </div>
  );
}
