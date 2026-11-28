import type { NodeDistribution } from "../../simulation/types";
import { buildDistributionQuantile } from "../distributions";
import { probit } from "../index";

/**
 * THE MARGINAL QUANTILE — F⁻¹(u). The one substrate under every copula.
 *
 * Dependence layers are built on Sklar: draw a uniform in rank space, push it through the node's own
 * marginal. F⁻¹ is that second half, and the app had TWO of them, which disagreed:
 *
 *   inverseMarginalCdf (one-factor)   exact closed forms — for 7 of 12 kinds. The other 5 SILENTLY
 *                                     RETURNED A CONSTANT: poisson → λ, gamma → shape·scale, beta →
 *                                     α/(α+β), student_t → mean, categorical → 0. A one-factor copula
 *                                     covariate with a Gamma marginal was a degenerate constant.
 *
 *   buildDistributionQuantile (vine)  all 12 kinds — but as a 4000-sample EMPIRICAL quantile, even where
 *                                     an exact form exists, and it INTERPOLATES. So a vine-coupled `count`
 *                                     emitted FRACTIONAL counts and a `categorical` emitted fractional
 *                                     level indices. (coerceVariableValue rescued binary. Only binary.)
 *
 * Neither is right, so this is not a choice between them. It is exact wherever exactness is available:
 *
 *   CONTINUOUS, closed form   normal · lognormal · uniform · exponential · laplace · constant
 *   DISCRETE, exact STEP      bernoulli · poisson · categorical   ← never interpolated; atoms are atoms
 *   NO closed form            beta · gamma · student_t            ← empirical quantile, which is fine:
 *                                                                   they are continuous, so interpolating
 *                                                                   between order statistics is legitimate
 *
 * The distinction that matters is not "closed form vs not". It is **atomic vs continuous**. Interpolating
 * across an atom invents a value the distribution assigns probability zero — a count of 3.7, a category
 * 1.4. Interpolating between two draws of a Gamma does not.
 */

/** Where a discrete family has no closed form, walk the pmf. Bounded so a huge λ cannot spin. */
const POISSON_EXACT_MAX_LAMBDA = 500;

function poissonQuantile(lambda: number, p: number): number {
  if (lambda <= 0) return 0;
  if (lambda > POISSON_EXACT_MAX_LAMBDA) {
    // exp(-λ) underflows; the normal approximation is excellent this far out and stays an integer.
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * probit(p)));
  }
  let cdf = 0;
  let pmf = Math.exp(-lambda);
  let k = 0;
  // 20 sd past the mean is a hard stop, not a modelling choice — it is unreachable for finite p.
  const cap = Math.ceil(lambda + 20 * Math.sqrt(Math.max(1, lambda)) + 20);
  while (k < cap) {
    if (cdf + pmf >= p) return k;
    cdf += pmf;
    k += 1;
    pmf *= lambda / k;
  }
  return k;
}

function categoricalQuantile(weights: number[], p: number): number {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (total <= 0) return 0;
  let acc = 0;
  for (let i = 0; i < weights.length; i += 1) {
    acc += Math.max(0, weights[i] ?? 0) / total;
    if (p <= acc) return i;        // the LEVEL INDEX — an integer, always
  }
  return weights.length - 1;
}

/**
 * F⁻¹ for a marginal. Returns a closure so callers can hoist it out of a per-sample loop (the copula hot
 * path calls it once per node per draw).
 */
export function marginalQuantile(distribution: NodeDistribution): (u: number) => number {
  switch (distribution.kind) {
    case "constant": {
      const v = distribution.value;
      return () => v;
    }
    case "normal": {
      const { mean, sd } = distribution;
      return (u) => mean + sd * probit(clampU(u));
    }
    case "lognormal": {
      const { meanLog, sdLog } = distribution;
      return (u) => Math.exp(meanLog + sdLog * probit(clampU(u)));
    }
    case "uniform": {
      const { min, max } = distribution;
      return (u) => min + (max - min) * clampU(u);
    }
    case "exponential": {
      const rate = Math.max(distribution.rate, Number.EPSILON);
      return (u) => -Math.log(1 - clampU(u)) / rate;
    }
    case "laplace": {
      const { mean, scale } = distribution;
      return (u) => {
        const p = clampU(u);
        return p < 0.5 ? mean + scale * Math.log(2 * p) : mean - scale * Math.log(2 * (1 - p));
      };
    }
    // ---- ATOMIC: exact steps. Never interpolate — a fractional count is a value with probability zero.
    case "bernoulli": {
      const q = 1 - distribution.p;
      return (u) => (clampU(u) > q ? 1 : 0);
    }
    case "poisson": {
      const lambda = distribution.lambda;
      return (u) => poissonQuantile(lambda, clampU(u));
    }
    case "categorical": {
      const weights = distribution.weights;
      return (u) => categoricalQuantile(weights, clampU(u));
    }
    // ---- NO closed form, but CONTINUOUS ⇒ the empirical quantile is legitimate.
    case "beta":
    case "gamma":
    case "student_t":
      return buildDistributionQuantile(distribution);
  }
}

const clampU = (u: number): number => Math.min(1 - 1e-12, Math.max(1e-12, u));
