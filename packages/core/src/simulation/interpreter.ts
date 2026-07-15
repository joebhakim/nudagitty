import { datasetRows } from "../datasets";
import { sampleDistribution } from "../distributions";
import { marginalQuantile } from "../marginalQuantile";
import type {
  EdgeMechanism,
  NodeDistribution,
  NodeInteraction,
  NodeMechanism,
  VariableModel
} from "../types";
import { probit, standardNormalCdf } from "./math";
import { sigmoid } from "../stats/links";
import { clamp01, coerceBinary } from "../stats/util";

// Re-export the canonical link / clamp helpers under their historical names so the
// simulation barrel (and existing importers) keep resolving them.
export { sigmoid, clamp01, coerceBinary };

// Ordinal (proportional-odds) cutpoints: K-1 ascending thresholds on the η scale. Uses the node's
// own thresholds when it carries the right count, else evenly-probable defaults (logistic quantiles,
// so the K categories are equiprobable at η = 0).
export function ordinalThresholds(levels: number, provided: number[]): number[] {
  const K = Math.max(2, Math.floor(levels) || 2);
  if (provided.length === K - 1) return provided;
  return Array.from({ length: K - 1 }, (_, k) => Math.log((k + 1) / (K - k - 1)));
}

export interface StructuralContribution {
  value: number;
  absorbing: boolean;
}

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

function applyCombiner(value: number, mechanism: NodeMechanism, contributions: number[], leakTerm: number): number {
  if (mechanism.combiner === "bounded_logistic") return sigmoid(value);
  if (mechanism.combiner === "positive_softplus") return softplus(value);
  if (mechanism.combiner === "bernoulli_logit") return sigmoid(value);
  if (mechanism.combiner === "poisson_log" || mechanism.combiner === "gamma_log") return safeExp(value);
  if (mechanism.combiner === "noisy_or") return noisyOr(contributions, leakTerm);
  return value;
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
export function softplusMean(eta: number, intercept: number): number {
  const scale = Math.max(1, 0.02 * Math.abs(intercept));
  const z = eta / scale;
  if (z > 30) return eta;                       // identity where it matters — and avoids exp() overflow
  return scale * Math.log1p(Math.exp(Math.max(-30, z)));
}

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
  // Gaussian copula: η (= value, built from latent-Gaussian parents + noise) is mapped through
  // Φ then the node's target marginal — deterministic given η, for both continuous and binary
  // marginals (so the cross-covariate correlation carried by the shared latent is preserved).
  //
  // `marginalQuantile` is now the ONE F⁻¹ in the app, shared with the vine. The local one this replaced had
  // closed forms for 7 of 12 kinds and SILENTLY RETURNED A CONSTANT for the rest — a copula covariate with a
  // gamma, beta, poisson or student-t marginal was a degenerate point mass, and a categorical one was 0.
  if (mechanism.combiner === "copula_marginal") {
    return marginalQuantile(mechanism.distribution)(standardNormalCdf(value));
  }
  // A replayed data cell already IS the realized response. In particular, an integer count cell must not
  // become the mean of a fresh Poisson draw, and ordinal/categorical cells must not be sampled again from a
  // link model. Binary replay deliberately stays on the historical branch below: p is exactly 0 or 1, so
  // the value is unchanged, while consuming its existing uniform keeps seeded downstream rows compatible.
  if (passthrough && variable.valueType !== "binary") return coerceVariableValue(value, variable);
  const regularContributions = contributions.filter((contribution) => !contribution.absorbing).map((contribution) => contribution.value);
  // Count family: the combiner is the (log) link giving the mean λ = link(η); draw a Poisson.
  // expected_value mode returns λ, matching how binary returns its probability.
  if (variable.valueType === "count") {
    const lambda = Math.max(0, applyCombiner(value, mechanism, regularContributions, leakTerm));
    if (!forceDraw && variable.simulation.mode === "expected_value") return lambda;
    return sampleDistribution({ kind: "poisson", lambda }, rng);
  }
  // Ordinal family: ordered/cumulative logit. η is the linear predictor; P(Y≤k) = σ(θ_k − η).
  // A single uniform draw walks the thresholds to pick the level (0..K-1).
  if (variable.valueType === "ordinal") {
    const thresholds = ordinalThresholds(variable.responseFamily.levels, variable.responseFamily.thresholds);
    if (!forceDraw && variable.simulation.mode === "expected_value") {
      let prev = 0;
      let expected = 0;
      for (let k = 0; k <= thresholds.length; k += 1) {
        const cdf = k < thresholds.length ? sigmoid((thresholds[k] ?? 0) - value) : 1;
        expected += k * (cdf - prev);
        prev = cdf;
      }
      return expected;
    }
    const u = rng();
    for (let k = 0; k < thresholds.length; k += 1) if (u <= sigmoid((thresholds[k] ?? 0) - value)) return k;
    return thresholds.length;
  }
  // Categorical (nominal) family: softmax draw over K unordered levels; η tilts the distribution via
  // centered per-level loadings (a functional single-η multinomial). Follow-ups: categorical-PARENT
  // one-hot encoding, and arbitrary per-level parent effects (full multinomial coefficients).
  if (variable.valueType === "categorical") {
    const K = Math.max(2, Math.floor(variable.responseFamily.levels) || 2);
    const center = (K - 1) / 2;
    const scale = Math.max(1, center);
    const exps: number[] = [];
    let maxU = -Infinity;
    for (let k = 0; k < K; k += 1) { const u = value * ((k - center) / scale); if (u > maxU) maxU = u; exps.push(u); }
    let total = 0;
    for (let k = 0; k < K; k += 1) { exps[k] = Math.exp(exps[k]! - maxU); total += exps[k]!; }
    if (!forceDraw && variable.simulation.mode === "expected_value") {
      let best = 0;
      for (let k = 1; k < K; k += 1) if (exps[k]! > exps[best]!) best = k;
      return best;
    }
    const u = rng();
    let cum = 0;
    for (let k = 0; k < K; k += 1) { cum += exps[k]! / total; if (u <= cum) return k; }
    return K - 1;
  }
  // Semicontinuous / two-part: participation gate (extensive) × positive amount (intensive). The gate
  // probability P(Y>0) is precomputed by the caller from the node's separate gate model. In expected_value
  // mode we return the per-draw expectation gateProb·E[amount] — matching how count returns λ and binary
  // returns its probability rather than drawing.
  //
  // TWO INTENSIVE LINKS, chosen by the node's combiner:
  //
  //   gamma_log (log)   amount = exp(η + ε), ε normal on the LOG scale ⇒ LOGNORMAL.
  //   additive (identity) amount = softplus(η) · g, g a GAMMA with mean 1 ⇒ gamma around a linear mean.
  //
  // The log form is the textbook one and it is WRONG for earnings. Measured on the LaLonde rows:
  // log(re78) | re78>0 is LEFT-skewed (−1.79) with excess kurtosis 5.34 — it is not normal, so
  // exponentiating a normal is wrong in shape; and a log link fed dollar-valued regressors is exponential
  // IN DOLLARS, which manufactured a $2.4M tail against a real max of $121k. Mincer's log-normality is a
  // claim about WAGES of the EMPLOYED; this is ANNUAL earnings including part-year workers, hence the long
  // LEFT tail. The identity+gamma form is what the literature actually fits (levels), and it measures at
  // skew 2.5 / max $237k against a real 1.3 / $121k. See docs/lalonde-specification.md.
  if (variable.valueType === "semicontinuous") {
    // Replaying the data column: the cell IS the value. Do NOT exponentiate it.
    //
    // (Scoped to this family on purpose. The other families are accidentally safe here — additive is the
    // identity, and a Bernoulli draw at p ∈ {0,1} is deterministic — but they still CONSUME an rng() call,
    // so short-circuiting them would desynchronise the random stream and change every downstream draw. The
    // golden net caught exactly that.)
    if (passthrough) return value;
    if (mechanism.combiner !== "positive_softplus") {
      const amount = safeExp(value);                       // the log link — the default, and the old behaviour
      if (!forceDraw && variable.simulation.mode === "expected_value") return gateProb * amount;
      return rng() < gateProb ? amount : 0;
    }
    // The caller ADDED the noise draw to `value`; on this link it scales the amount instead of shifting it.
    const eta = value - noise;
    const mean = softplusMean(eta, mechanism.intercept);
    if (!forceDraw && variable.simulation.mode === "expected_value") return gateProb * mean;   // E[g] = 1
    return rng() < gateProb ? mean * (noise > 0 ? noise : 1) : 0;
  }
  if (variable.valueType !== "binary") return applyCombiner(value, mechanism, regularContributions, leakTerm);
  const probability = binaryProbability(value, mechanism, contributions, leakTerm);
  if (!forceDraw && variable.simulation.mode === "expected_value") return probability;
  return sampleDistribution({ kind: "bernoulli", p: probability }, rng);
}

function binaryProbability(value: number, mechanism: NodeMechanism, contributions: StructuralContribution[], leakTerm: number): number {
  const regularContributions = contributions.filter((contribution) => !contribution.absorbing).map((contribution) => contribution.value);
  const laterRisk = rawBinaryProbability(value, mechanism, regularContributions, leakTerm);
  const alreadyEvent = absorbingProbability(contributions);
  return alreadyEvent + (1 - alreadyEvent) * laterRisk;
}

function rawBinaryProbability(value: number, mechanism: NodeMechanism, contributions: number[], leakTerm: number): number {
  if (mechanism.combiner === "bernoulli_logit" || mechanism.combiner === "bounded_logistic") return sigmoid(value);
  if (mechanism.combiner === "noisy_or") return noisyOr(contributions, leakTerm);
  return clamp01(applyCombiner(value, mechanism, contributions, leakTerm));
}

function absorbingProbability(contributions: StructuralContribution[]): number {
  let probabilityOfNoPriorEvent = 1;
  for (const contribution of contributions) {
    if (!contribution.absorbing) continue;
    probabilityOfNoPriorEvent *= 1 - clamp01(contribution.value);
  }
  return 1 - probabilityOfNoPriorEvent;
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

function noisyOr(contributions: number[], leakTerm: number): number {
  let probabilityOfNoActivation = 1 - clamp01(leakTerm);
  for (const contribution of contributions) {
    probabilityOfNoActivation *= 1 - clamp01(contribution);
  }
  return 1 - probabilityOfNoActivation;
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

export function softplus(value: number): number {
  if (value > 30) return value;
  if (value < -30) return Math.exp(value);
  return Math.log1p(Math.exp(value));
}

export function safeExp(value: number): number {
  return Math.exp(Math.max(-30, Math.min(30, value)));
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
export function coerceVariableValue(value: number, variable: VariableModel): number {
  switch (variable.valueType) {
    case "binary":
      return coerceBinary(value);
    case "count":
      return Math.max(0, Math.round(value));
    case "ordinal":
    case "categorical": {
      const levels = variable.responseFamily?.levels;
      const top = typeof levels === "number" && levels > 0 ? levels - 1 : Number.POSITIVE_INFINITY;
      return Math.min(top, Math.max(0, Math.round(value)));
    }
    default:
      return value;
  }
}

// inverseMarginalCdf lived here. It is gone: see marginalQuantile.ts, which is now the single F⁻¹ shared by
// the one-factor path and the vine. It had closed forms for 7 of 12 distribution kinds and silently returned
// the MEAN for poisson / gamma / beta / student_t and 0 for categorical — so a copula covariate with any of
// those marginals was a constant, with no error and no diagnostic.
