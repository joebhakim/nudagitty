import { datasetColumnIndex, datasetRows, lookupDataset } from "./data/registry";
import { setCopulaBlock } from "./model/sources/copulaCommands";
import { gaussianVineFromCorrelation } from "./stats/copula/gaussian";
import { kendallTauB, strideSample } from "./stats/rank";
import type { CopulaBlock, LegacyGraphDocument } from "./types";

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

/** Nearest positive-semidefinite correlation matrix (Higham 2002), lightweight fixed-iteration form. */
export function nearestCorrelation(M: number[][], iterations = 30): number[][] {
  const d = M.length;
  let Y = M.map((row) => row.slice());
  let dS = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  for (let it = 0; it < iterations; it += 1) {
    const R = Y.map((row, i) => row.map((v, j) => v - dS[i]![j]!));   // R = Y − ΔS
    const X = projectToPSD(R);                                        // nearest PSD (clip negative eigenvalues)
    dS = X.map((row, i) => row.map((v, j) => v - R[i]![j]!));         // ΔS = X − R
    Y = X.map((row, i) => row.map((v, j) => (i === j ? 1 : v)));      // unit diagonal
  }
  // clamp off-diagonals into (−1, 1) so downstream partial correlations stay finite
  return Y.map((row, i) => row.map((v, j) => (i === j ? 1 : Math.max(-0.999, Math.min(0.999, v)))));
}

/** Clip negative eigenvalues to zero (Jacobi eigendecomposition — fine for the small d a joint block has). */
function projectToPSD(A: number[][]): number[][] {
  const { values, vectors } = jacobiEigen(A);
  const d = A.length;
  const out = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  for (let i = 0; i < d; i += 1) {
    for (let j = 0; j < d; j += 1) {
      let s = 0;
      for (let k = 0; k < d; k += 1) s += vectors[i]![k]! * Math.max(0, values[k]!) * vectors[j]![k]!;
      out[i]![j] = s;
    }
  }
  return out;
}

/** Symmetric-matrix eigendecomposition by cyclic Jacobi rotations. d is small (a joint block), so this is ample. */
function jacobiEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const d = A.length;
  const a = A.map((row) => row.slice());
  const v: number[][] = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j): number => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep += 1) {
    let off = 0;
    for (let p = 0; p < d; p += 1) for (let q = p + 1; q < d; q += 1) off += a[p]![q]! * a[p]![q]!;
    if (off < 1e-14) break;
    for (let p = 0; p < d; p += 1) {
      for (let q = p + 1; q < d; q += 1) {
        if (Math.abs(a[p]![q]!) < 1e-15) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < d; k += 1) {
          const akp = a[k]![p]!, akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < d; k += 1) {
          const apk = a[p]![k]!, aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < d; k += 1) {
          const vkp = v[k]![p]!, vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: a.map((row, i) => row[i]!), vectors: v };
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

/**
 * Fit the joint of a set of nodes from a hosted/imported dataset column-by-column, and install it as the
 * document's copula block. `mapping` says which dataset column each node reads.
 */
export function fitJointFromDataset(
  document: LegacyGraphDocument,
  dataset: string,
  mapping: Array<{ nodeId: string; column: string }>
): { document: LegacyGraphDocument; fit: JointFit } | null {
  if (mapping.length < 2 || !lookupDataset(dataset)) return null;
  const rows = datasetRows(dataset);
  if (rows.length < 8) return null;
  const columns: Record<string, number[]> = {};
  for (const { nodeId, column } of mapping) {
    const ci = datasetColumnIndex(dataset, column);
    columns[nodeId] = rows.map((r) => r[ci] ?? 0);
  }
  const existing = document.simulation.copulaBlocks?.[0];
  const fit = fitGaussianJoint(existing?.id ?? "cov", mapping.map((m) => m.nodeId), columns, existing?.source);
  // Stamp the provenance: this joint is LEARNED, not guessed. The cloud will say so.
  const block: CopulaBlock = { ...fit.block, provenance: { kind: "fitted", dataset } };
  return { document: setCopulaBlock(document, block), fit: { ...fit, block } };
}
