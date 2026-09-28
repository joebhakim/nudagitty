import { gaussianVineFromCorrelation } from "../stats/copula/gaussian";
import { nearestCorrelation } from "../stats/correlationMatrix";
import { kendallTauB, strideSample } from "../stats/rank";
import type { CopulaBlock } from "../stats/copula/types";

/**
 * FIT THE JOINT FROM DATA — the usage the sandbox exists for and did not have.
 *
 * You could AUTHOR a joint (τ = 0.4, a guess) or REPLAY one (plasmode: exact, but all-or-nothing — you
 * cannot then ask "what if these were less correlated?"). What you could not do is the middle thing that
 * makes a DGM sandbox worth having: LEARN the real dependence, then PERTURB it. This is the dependence
 * analogue of "fit the DGP from data", which has existed for edges since the beginning.
 *
 * The estimator is deliberately the SMALLEST honest class — a Gaussian vine, exactly as `ols` is the default
 * outcome model. Family selection per pair (is this tail heavier than Gaussian? Clayton or Gumbel?) is a rung
 * you CLIMB once a diagnostic earns it, not a default that quietly overfits the joint.
 *
 * The pipeline:
 *   1. Kendall τ̂_b per pair — TIE-CORRECTED, because with a discrete margin (a binary confounder) most pairs
 *      are tied and the uncorrected τ_a is dragged toward 0 regardless of the true dependence. τ is the right
 *      target because it is the ONE dependence measure invariant to the marginals and family-parameterising
 *      for every copula the engine knows.
 *   2. ρ = sin(πτ/2) per pair → a correlation matrix.
 *   3. PROJECT to the nearest valid (positive semidefinite) correlation matrix — a τ̂ matrix estimated
 *      pairwise need not be a coherent joint, and the vine's partial-correlation recursion would produce
 *      NaNs on an indefinite one. Higham's alternating projection, a few iterations.
 *   4. Build the Gaussian vine from that matrix.
 */

/** Empirical Kendall τ̂_b between two aligned columns, subsampled so the O(n²) stays affordable. */
export function fitPairwiseTau(a: number[], b: number[], cap = 1500): number {
  const n = Math.min(a.length, b.length);
  const ai = strideSample(a.slice(0, n), cap);
  const bi = strideSample(b.slice(0, n), cap);
  return kendallTauB(ai, bi);
}

export interface JointFit {
  block: CopulaBlock;
  /** τ̂_b per pair, by node id — surfaced so the UI can show what was learned, not just apply it. */
  tau: Record<string, number>;
  /** Was the raw τ̂ matrix indefinite and repaired? An honest flag: the pairwise fit was not a coherent joint. */
  repaired: boolean;
}

/**
 * Fit a Gaussian vine to `columns` (one aligned array per node id). Pure — returns the block; the caller
 * decides where to put it. `nodeIds` gives the vine's line order.
 */
export function fitGaussianJoint(
  blockId: string,
  nodeIds: string[],
  columns: Record<string, number[]>,
  source?: string,
  pairwiseCap = 1500
): JointFit {
  const d = nodeIds.length;
  const tau: Record<string, number> = {};
  const R: number[][] = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j): number => (i === j ? 1 : 0)));
  for (let i = 0; i < d; i += 1) {
    for (let j = i + 1; j < d; j += 1) {
      const t = fitPairwiseTau(columns[nodeIds[i]!] ?? [], columns[nodeIds[j]!] ?? [], pairwiseCap);
      tau[`${nodeIds[i]}~${nodeIds[j]}`] = t;
      const rho = Math.sin((Math.PI * t) / 2);
      R[i]![j] = rho;
      R[j]![i] = rho;
    }
  }
  const psd = nearestCorrelation(R);
  const repaired = R.some((row, i) => row.some((v, j) => Math.abs(v - psd[i]![j]!) > 1e-6));
  return { block: gaussianVineFromCorrelation(blockId, nodeIds, psd, source), tau, repaired };
}
