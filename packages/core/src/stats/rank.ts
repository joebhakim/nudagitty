import { pearsonCorrelation } from "./correlation";

/**
 * RANK-SPACE DEPENDENCE — the statistics that see the COPULA and not the marginals.
 *
 * Pearson ρ conflates the two: change a marginal from normal to lognormal and ρ moves even though the
 * dependence structure is identical. That makes it the wrong instrument for guarding a dependence layer,
 * because a regression in the copula and a change in a marginal look the same.
 *
 * Rank correlations are invariant to any monotone transform of either margin (Sklar: they are functionals of
 * the copula alone). So they answer exactly one question — "did the DEPENDENCE change?" — which is the
 * question the golden net could not previously ask, and the question a fit has to answer.
 *
 * We keep BOTH here because they serve different masters:
 *   spearman  O(n log n)  — cheap enough to snapshot every pair of every example. The golden net's instrument.
 *   kendall τ_b  O(n²)    — the estimator the copula literature is parameterised in (every family in
 *                           copulaVine.ts maps τ → its parameter), and TIE-CORRECTED, which is what makes it
 *                           the right choice for discrete margins where τ_a is biased toward 0 by the ties.
 *                           Subsample before calling it on a large cohort.
 */

/** Average ranks, 1-based, with ties sharing the mean of their positions (what τ_b and Spearman both need). */
export function averageRanks(values: number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(values.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j += 1;
    const shared = (i + j) / 2 + 1;                       // mean of the 1-based positions i..j
    for (let k = i; k <= j; k += 1) ranks[order[k]![1]] = shared;
    i = j + 1;
  }
  return ranks;
}

/** Spearman's ρ — Pearson on average ranks. Invariant to the marginals; O(n log n). */
export function spearmanCorrelation(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  return pearsonCorrelation(averageRanks(x.slice(0, n)), averageRanks(y.slice(0, n)));
}

/**
 * Kendall's τ_b — TIE-CORRECTED. O(n²), so subsample first on anything large.
 *
 * τ_b = (C − D) / sqrt((n₀ − n₁)(n₀ − n₂)), with n₀ = n(n−1)/2 and n₁/n₂ the tied pairs in x/y.
 * The correction is the whole point on a discrete margin: with a binary column, most pairs are tied, and the
 * uncorrected τ_a is dragged toward 0 no matter how strong the dependence actually is.
 */
export function kendallTauB(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  let concordant = 0, discordant = 0, tiedX = 0, tiedY = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dx = (x[i] ?? 0) - (x[j] ?? 0);
      const dy = (y[i] ?? 0) - (y[j] ?? 0);
      if (dx === 0 && dy === 0) { tiedX += 1; tiedY += 1; continue; }  // tied in BOTH: counts in each total
      if (dx === 0) { tiedX += 1; continue; }
      if (dy === 0) { tiedY += 1; continue; }
      if (dx * dy > 0) concordant += 1; else discordant += 1;
    }
  }
  const n0 = (n * (n - 1)) / 2;
  const denom = Math.sqrt(Math.max(Number.EPSILON, (n0 - tiedX) * (n0 - tiedY)));
  return (concordant - discordant) / denom;
}

/**
 * Pseudo-observations: the empirical CDF of a column, on (0,1).
 *
 * rank/(n+1) — NOT rank/n, which would put a point exactly at u = 1 and blow up any inverse-CDF applied to
 * it. This is the standard transform into copula space, and it is the first step of every copula fit.
 */
export function pseudoObservations(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  return averageRanks(values).map((r) => r / (n + 1));
}

/** Deterministic even-stride subsample — keeps an O(n²) statistic affordable without an rng. */
export function strideSample(values: number[], cap: number): number[] {
  if (values.length <= cap) return values;
  const step = values.length / cap;
  const out: number[] = [];
  for (let i = 0; i < cap; i += 1) out.push(values[Math.floor(i * step)]!);
  return out;
}
