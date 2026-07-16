import { datasetRows } from "../datasets";
import { sampleDistribution } from "../distributions";
import type {
  EdgeMechanism,
  NodeDistribution,
  NodeInteraction,
  NodeMechanism,
  VariableModel
} from "../types";
import { sigmoid } from "../stats/links";
import { clamp01, coerceBinary } from "../stats/util";
import {
  coerceVariableValue,
  ordinalThresholds,
  prepareResponseOperator,
  realizePreparedResponse,
  safeExp,
  softplus,
  softplusMean
} from "./response";
import type { StructuralContribution } from "./response";

// Re-export the canonical link / clamp helpers under their historical names so the
// simulation barrel (and existing importers) keep resolving them.
export { sigmoid, clamp01, coerceBinary };
export { coerceVariableValue, ordinalThresholds, safeExp, softplus, softplusMean };
export type { StructuralContribution };

export function edgeContribution(parentValue: number, mechanism: EdgeMechanism): number {
  switch (mechanism.kind) {
    case "absorbing":
      return clamp01(parentValue);
    case "threshold":
      return parentValue < mechanism.threshold ? mechanism.low : mechanism.high;
    case "smooth_threshold":
      return mechanism.scale * sigmoid(mechanism.steepness * (parentValue - mechanism.threshold));
    case "saturating":
      return mechanism.scale * Math.tanh(mechanism.steepness * (parentValue - mechanism.midpoint));
    case "quadratic":
      return mechanism.beta1 * parentValue + mechanism.beta2 * parentValue * parentValue;
    case "piecewise_linear":
      return interpolatePiecewise(parentValue, mechanism.points);
    case "hill_emax":
      return hillEmax(parentValue, mechanism);
    case "log_linear":
      return mechanism.baseline + mechanism.coefficient * Math.log(Math.max(Number.EPSILON, parentValue + mechanism.offset));
    case "power_law":
      return powerLaw(parentValue, mechanism);
    case "monotone_spline":
      return interpolateMonotoneCubic(parentValue, mechanism.points);
    case "table_lookup":
      return tableLookup(parentValue, mechanism);
    // The joint source → coupled member edge. STRUCTURE, not generation: it exists so d-separation sees the
    // latent common cause a copula actually is. The vine draws the whole block as a unit, so this edge must
    // contribute exactly nothing to the member's value — like a table_lookup node, which IS its data cell.
    case "copula_draw":
      return 0;
    case "linear":
      return mechanism.coefficient * parentValue;
  }
}

// Plasmode: read the embedded dataset row selected by the (floored) parent row-index, column
// dataColumn. Wraps the index into range so any uniform source over [0, rows) lands on a row.
function tableLookup(parentValue: number, mechanism: EdgeMechanism): number {
  const rows = datasetRows(mechanism.dataset);
  if (rows.length === 0) return 0;
  const index = ((Math.floor(parentValue) % rows.length) + rows.length) % rows.length;
  return rows[index]?.[mechanism.dataColumn ?? 0] ?? 0;
}

export function interactionContribution(values: Record<string, number>, mechanism: NodeMechanism): number {
  return mechanism.interactions.reduce((sum, interaction) => sum + evaluateInteraction(values, interaction), 0);
}

function evaluateInteraction(values: Record<string, number>, interaction: NodeInteraction): number {
  if (interaction.kind === "product") {
    return interaction.coefficient * (values[interaction.left] ?? 0) * (values[interaction.right] ?? 0);
  }
  return interaction.coefficient * (values[interaction.source] ?? 0) * sigmoid(interaction.steepness * ((values[interaction.gate] ?? 0) - interaction.threshold));
}

export function sampleRootValue(distribution: NodeDistribution, variable: VariableModel, rng: () => number, forceDraw = false): number {
  if (variable.valueType !== "binary") return sampleDistribution(distribution, rng);
  if (distribution.kind === "bernoulli") {
    return !forceDraw && variable.simulation.mode === "expected_value" ? distribution.p : sampleDistribution(distribution, rng);
  }
  return coerceBinary(sampleDistribution(distribution, rng));
}

// A node fed by an ENABLED table_lookup (and no interactions) IS its data cell. Its own intercept /
// noise / combiner must therefore be IGNORED — otherwise a stale fitted marginal (e.g. from clicking
// "fit" on a data column, which leaves an intercept + noise behind) gets ADDED on top of the cell and
// silently corrupts it: `age` becomes 34 + real_age + N(0,10.5), and a binary column gets re-drawn
// through a leftover logit. Curated plasmode nodes already carry exactly this neutral shape (intercept 0,
// constant-0 noise, additive combiner), so this is a no-op for them — it only repairs polluted ones.
const PASSTHROUGH_NOISE: NodeDistribution = { kind: "constant", value: 0 };
export function plasmodePassthroughMechanism(mechanism: NodeMechanism): NodeMechanism {
  return { ...mechanism, intercept: 0, noise: PASSTHROUGH_NOISE, combiner: "additive" };
}

// P(Y>0) for a two-part (semicontinuous) node: σ over the gate's own linear predictor. Needs raw
// parent values, so the caller (which holds the `values` map) computes it and hands the result to
// finalizeNodeValue. A node with no gate returns 1 (always participates ⇒ ordinary single-part).
/**
 * The design column a FITTABLE mechanism contributes: contribution = coefficient · basis(x) + baseline.
 * Lives here, next to edgeContribution, so the fit and the generator read the SAME definition of the form.
 * (`log_linear` with offset=1 is the Mincer transform — log your dollar regressors.)
 */
export function edgeBasis(mech: EdgeMechanism): ((x: number) => number) | null {
  if (mech.kind === "linear") return (x) => x;
  if (mech.kind === "log_linear") return (x) => Math.log(Math.max(Number.EPSILON, x + mech.offset));
  if (mech.kind === "power_law") return (x) => Math.pow(Math.max(0, (x + mech.offset) / mech.scale), mech.exponent);
  return null;
}
export function edgeBaseline(mech: EdgeMechanism): number {
  return mech.kind === "log_linear" || mech.kind === "power_law" ? mech.baseline : 0;
}

/**
 * The two-part GATE, σ(intercept + Σ coef · basis(parent)).
 *
 * `parentMechanisms` matters: the gate's coefficients are FIT on the basis columns (log(1+x) for a
 * log_linear edge), so applying them to a RAW parent value here would make the generator disagree with the
 * fit — a log-scale coefficient multiplied by dollars. Callers pass the incoming edge mechanisms; the
 * parameter is optional only so that a caller with no edges in hand still degrades to the identity basis.
 */
export function gateProbability(mechanism: NodeMechanism, values: Record<string, number>, parentMechanisms?: Record<string, EdgeMechanism>): number {
  const gate = mechanism.gate;
  if (!gate) return 1;
  let eta = gate.intercept;
  for (const source in gate.coefficients) {
    const raw = values[source] ?? 0;
    const mech = parentMechanisms?.[source];
    const basis = mech ? edgeBasis(mech) : null;
    eta += (gate.coefficients[source] ?? 0) * (basis ? basis(raw) : raw);
  }
  return sigmoid(eta);
}

/**
 * A positive mean from a LINEAR index, without an exponential.
 *
 * `softplus(η) = s·ln(1 + e^(η/s))` is η itself wherever η is comfortably positive (which is 99.89% of rows
 * on LaLonde) and bends smoothly to a small positive number where the linear index would have gone
 * negative — 3 rows in 2,675, all in the treated extrapolation region, min −$1,119. A hard clamp would do
 * the same job with a kink; this is the same thing, differentiable.
 *
 * The scale is taken from the intercept so it is in the variable's own units (2% of it, floored at 1): for
 * an intercept near $20,000 that is $400, which leaves everything above ~$5k untouched.
 */
/**
 * @param passthrough This node is PLASMODE: it is replaying its data column, and `value` IS the cell. No
 *   family transform may be applied to it — a node reading its column IS the column.
 *
 *   This was a live bug. A `semicontinuous` node in read mode fell into the two-part branch and got
 *   EXPONENTIATED: safeExp(re78) = exp(121,174), clamped to exp(30) = 1.07e13, so the marginal plot ran to
 *   "10,686,474.6M". It never showed on the shipped example (whose outcome GENERATES, lookup disabled) —
 *   only in the from-scratch flow, where a user naturally picks the family BEFORE fitting. The other
 *   families were accidentally safe (additive is the identity; a Bernoulli draw at p ∈ {0,1} is
 *   deterministic), so this makes explicit what they were relying on.
 */
export function finalizeNodeValue(value: number, mechanism: NodeMechanism, variable: VariableModel, contributions: StructuralContribution[], leakTerm: number, rng: () => number, forceDraw = false, gateProb = 1, noise = 0, passthrough = false): number {
  const regularContributions = contributions
    .filter((contribution) => !contribution.absorbing)
    .map((contribution) => contribution.value);
  let probabilityOfNoPriorEvent = 1;
  for (const contribution of contributions) {
    if (!contribution.absorbing) continue;
    probabilityOfNoPriorEvent *= 1 - clamp01(contribution.value);
  }
  const operator = prepareResponseOperator(variable, mechanism, passthrough);
  const realized = realizePreparedResponse(
    operator,
    value,
    regularContributions,
    probabilityOfNoPriorEvent,
    leakTerm,
    rng,
    forceDraw,
    gateProb,
    noise
  );
  return passthrough && variable.valueType !== "binary" && mechanism.combiner !== "copula_marginal"
    ? coerceVariableValue(realized, variable)
    : realized;
}

function hillEmax(value: number, mechanism: EdgeMechanism): number {
  const concentration = Math.max(0, value);
  const ec50 = Math.max(mechanism.ec50, Number.EPSILON);
  const exponent = Math.max(mechanism.exponent, Number.EPSILON);
  const active = Math.pow(concentration, exponent);
  const halfMax = Math.pow(ec50, exponent);
  const fraction = active <= 0 ? 0 : active / (halfMax + active);
  return mechanism.baseline + mechanism.maxEffect * fraction;
}

function powerLaw(value: number, mechanism: EdgeMechanism): number {
  const scale = Math.max(Math.abs(mechanism.scale), Number.EPSILON);
  const input = (value - mechanism.offset) / scale;
  return mechanism.baseline + mechanism.coefficient * Math.sign(input) * Math.pow(Math.abs(input), Math.max(mechanism.exponent, Number.EPSILON));
}

function interpolatePiecewise(value: number, points: EdgeMechanism["points"]): number {
  const sorted = [...points].sort((a, b) => a.x - b.x);
  if (sorted.length === 0) return value;
  if (sorted.length === 1) return sorted[0]?.y ?? value;
  if (value <= (sorted[0]?.x ?? 0)) return sorted[0]?.y ?? value;
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const left = sorted[index];
    const right = sorted[index + 1];
    if (!left || !right) continue;
    if (value <= right.x) {
      const span = right.x - left.x || 1;
      const t = (value - left.x) / span;
      return left.y + t * (right.y - left.y);
    }
  }
  return sorted.at(-1)?.y ?? value;
}

function interpolateMonotoneCubic(value: number, points: EdgeMechanism["points"]): number {
  const sorted = monotonePoints(points);
  if (sorted.length < 3) return interpolatePiecewise(value, sorted);
  if (value <= (sorted[0]?.x ?? 0)) return sorted[0]?.y ?? value;
  if (value >= (sorted.at(-1)?.x ?? 0)) return sorted.at(-1)?.y ?? value;

  const slopes = sorted.slice(0, -1).map((point, index) => {
    const next = sorted[index + 1];
    if (!next) return 0;
    return (next.y - point.y) / (next.x - point.x || 1);
  });
  const tangents = sorted.map((_, index) => {
    if (index === 0) return slopes[0] ?? 0;
    if (index === sorted.length - 1) return slopes.at(-1) ?? 0;
    const before = slopes[index - 1] ?? 0;
    const after = slopes[index] ?? 0;
    return before * after <= 0 ? 0 : (before + after) / 2;
  });

  for (let index = 0; index < slopes.length; index += 1) {
    const slope = slopes[index] ?? 0;
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const left = (tangents[index] ?? 0) / slope;
    const right = (tangents[index + 1] ?? 0) / slope;
    const length = Math.hypot(left, right);
    if (length > 3) {
      const scale = 3 / length;
      tangents[index] = scale * left * slope;
      tangents[index + 1] = scale * right * slope;
    }
  }

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const left = sorted[index];
    const right = sorted[index + 1];
    if (!left || !right || value > right.x) continue;
    const width = right.x - left.x || 1;
    const t = (value - left.x) / width;
    const h00 = (2 * t * t * t) - (3 * t * t) + 1;
    const h10 = (t * t * t) - (2 * t * t) + t;
    const h01 = (-2 * t * t * t) + (3 * t * t);
    const h11 = (t * t * t) - (t * t);
    return (h00 * left.y) + (h10 * width * (tangents[index] ?? 0)) + (h01 * right.y) + (h11 * width * (tangents[index + 1] ?? 0));
  }
  return sorted.at(-1)?.y ?? value;
}

function monotonePoints(points: EdgeMechanism["points"]): EdgeMechanism["points"] {
  const sorted = [...points]
    .sort((a, b) => a.x - b.x)
    .filter((point, index, values) => index === 0 || point.x !== values[index - 1]?.x);
  if (sorted.length <= 1) return sorted;
  const first = sorted[0]?.y ?? 0;
  const last = sorted.at(-1)?.y ?? first;
  const increasing = last >= first;
  let previous = first;
  return sorted.map((point, index) => {
    if (index === 0) return { ...point };
    const y = increasing ? Math.max(previous, point.y) : Math.min(previous, point.y);
    previous = y;
    return { x: point.x, y };
  });
}

/**
 * Force a value onto its variable's SUPPORT.
 *
 * A copula block draws its members directly (bypassing finalizeNodeValue), so this is the only thing standing
 * between a coupled node and a value its own family says is impossible. It used to coerce `binary` and
 * nothing else — so a coupled `count` could be 3.7 and a coupled `categorical` could be level 1.4.
 *
 * The marginal quantile now returns integers for atomic distributions, so this is belt-and-braces rather than
 * the sole defence — but it is cheap, and it is what makes the guarantee a property of the VARIABLE (which is
 * where a user reasons about it) rather than of whichever distribution happens to be attached to it.
 */
// inverseMarginalCdf lived here. It is gone: see marginalQuantile.ts, which is now the single F⁻¹ shared by
// the one-factor path and the vine. It had closed forms for 7 of 12 distribution kinds and silently returned
// the MEAN for poisson / gamma / beta / student_t and 0 for categorical — so a copula covariate with any of
// those marginals was a constant, with no error and no diagnostic.
