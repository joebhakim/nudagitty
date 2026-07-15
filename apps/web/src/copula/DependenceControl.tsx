import { formatValue } from "../shared/formatting";

// sin(π·0.8/2) ≈ 0.951 — just inside the engine's ρ clamp — so a τ range of ±0.8 spans the reachable
// Gaussian correlations without ever asking for a ρ the engine will silently clamp.
const TAU_MAX = 0.8;

/**
 * ONE dependence knob, several dials.
 *
 * The engine stores Kendall's τ, the FAMILY-INVARIANT strength of association (τ = 0.3 means the same thing
 * whether the copula is Gaussian, Clayton or Gumbel). ρ, Spearman and the achieved τ_b are DERIVED readouts
 * of that single number, not independent parameters. Exposing τ as the master and the rest as read-only dials
 * is the honest representation — and it explains why dragging "ρ" in one panel used to move "τ" in another:
 * they were always the same knob, related by ρ = sin(πτ/2).
 *
 * This is the rung-1 (equicorrelated Gaussian) control; richer vines are authored per-edge in the copula
 * editor, where each edge carries its own τ and its own family-native parameter.
 */
export function DependenceControl(props: {
  rho: number;                      // current Gaussian-copula correlation = sin(πτ/2)
  onRho: (rho: number) => void;     // commit a new correlation (equicorrelated Gaussian, rung 1)
  achievedTauB?: number | null;     // realized Kendall τ_b of the generated pair (atoms compress it below τ)
  pairLabel?: string;               // e.g. "Age, Education"
}) {
  const rho = Math.max(-0.999, Math.min(0.999, props.rho));
  const tau = (2 / Math.PI) * Math.asin(rho);           // invert ρ = sin(πτ/2)
  const spearman = (6 / Math.PI) * Math.asin(rho / 2);  // Gaussian-copula Spearman
  return (
    <section className="dgp-copula-control dependence-control">
      <h4>Dependence — one knob, several dials</h4>
      <p>
        The confounders share a hidden common cause. The engine stores <strong>Kendall&rsquo;s τ</strong> — the{" "}
        <em>family-invariant</em> strength of association — and everything below is a <em>derived readout</em> of
        that one number, not a separate knob. τ here sets an equicorrelated Gaussian copula (rung 1 of the
        dependence ladder); the marginals never move — a copula couples the ranks, not the shapes. Drag τ and
        watch overlap / positivity and the crude estimate move while the oracle holds.
      </p>
      <label className="dependence-tau">
        <span>τ = {formatValue(tau)}</span>
        <input
          type="range"
          min={-TAU_MAX}
          max={TAU_MAX}
          step="0.01"
          value={tau}
          aria-label="Copula dependence (Kendall tau)"
          onChange={(event) => props.onRho(Math.sin((Math.PI * parseFloat(event.target.value)) / 2))}
        />
      </label>
      <dl className="dependence-dials" aria-label="derived dependence readouts">
        <div>
          <dt>ρ <span className="muted">Gaussian</span></dt>
          <dd><code>sin(πτ/2)</code> = {formatValue(rho)}</dd>
        </div>
        <div>
          <dt>Spearman ρ<sub>s</sub></dt>
          <dd>{formatValue(spearman)}</dd>
        </div>
        {props.achievedTauB !== null && props.achievedTauB !== undefined && (
          <div>
            <dt>achieved τ<sub>b</sub> <span className="muted">data{props.pairLabel ? ` · ${props.pairLabel}` : ""}</span></dt>
            <dd>{formatValue(props.achievedTauB)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
