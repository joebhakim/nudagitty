import { simpleEdge } from "./copulaVine";
import type { CopulaBlock, MixtureEdge } from "./types";

/**
 * A GAUSSIAN CORRELATION MATRIX, AS A D-VINE — the bridge that lets the one-factor engine retire.
 *
 * The one-factor path (`copula_marginal`) is a Gaussian copula whose correlation matrix is RANK-1:
 *
 *     η_i = λ_i·Z + ε_i,   ε_i ~ N(0, 1−λ_i²)      ⇒   R_ij = λ_i · λ_j   (i ≠ j),  R_ii = 1
 *
 * so it expresses a strict SUBSET of what the vine already does — Gaussian only, rank-1 only, no tail
 * dependence, no rotation, no mixture, no moderation. It survived only because it was DAG-native. And it
 * carried a footgun the vine does not: λ lives on the EDGE and the residual sd lives on the NODE, with a
 * hidden invariant λ² + sd² = 1 spanning both. Edit the coefficient in the edge editor and the marginal
 * breaks — silently, by 3% (invisible) or 38% (a cliff), depending on where you started.
 *
 * A REGULAR VINE IS A COMPLETE PARAMETERISATION OF A CORRELATION MATRIX. Every D-vine edge is a PARTIAL
 * correlation, and the map is a bijection — so any valid R, rank-1 or not, is exactly representable. That
 * makes the retirement lossless rather than an approximation, which is the only reason it is worth doing.
 *
 *   tree k (0-based), edge e  ⇔  the pair (e, e+k+1) conditioned on { e+1, …, e+k }
 *   τ = (2/π)·arcsin( ρ(e, e+k+1 | e+1..e+k) )      ← Gaussian: τ and ρ are related by this, exactly
 */

/** Rank-1 correlation matrix of a one-factor model: R_ij = λ_i·λ_j off the diagonal, 1 on it. */
export function oneFactorCorrelation(loadings: number[]): number[][] {
  const d = loadings.length;
  return Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => (i === j ? 1 : (loadings[i] ?? 0) * (loadings[j] ?? 0))));
}

/**
 * ρ(i, j | S) — the partial correlation, by the standard recursion:
 *
 *     ρ(i,j | S∪{k}) = [ ρ(i,j|S) − ρ(i,k|S)·ρ(j,k|S) ] / sqrt( (1 − ρ(i,k|S)²)(1 − ρ(j,k|S)²) )
 *
 * Memoised: the D-vine asks for O(d²) of these and they share subproblems.
 */
export function partialCorrelation(R: number[][], i: number, j: number, conditioning: number[], memo = new Map<string, number>()): number {
  if (conditioning.length === 0) return R[i]?.[j] ?? 0;
  const key = `${i}|${j}|${conditioning.join(",")}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;

  const k = conditioning[conditioning.length - 1]!;
  const rest = conditioning.slice(0, -1);
  const rij = partialCorrelation(R, i, j, rest, memo);
  const rik = partialCorrelation(R, i, k, rest, memo);
  const rjk = partialCorrelation(R, j, k, rest, memo);
  const denom = Math.sqrt(Math.max(1e-12, (1 - rik * rik) * (1 - rjk * rjk)));
  const value = Math.max(-0.999, Math.min(0.999, (rij - rik * rjk) / denom));
  memo.set(key, value);
  return value;
}

/** Gaussian: τ = (2/π)·arcsin(ρ). (The inverse of copulaParam's ρ = sin(πτ/2).) */
export const tauOfGaussianRho = (rho: number): number =>
  (2 / Math.PI) * Math.asin(Math.max(-1, Math.min(1, rho)));

/**
 * Build the D-vine that reproduces R exactly. `nodeIds` is the line order; `R` is indexed to match it.
 * Full depth (d−1 trees) — a truncated vine could not represent an arbitrary R, and truncating a rank-1
 * matrix to Tree 1 turns an equicorrelated block into a Markov CHAIN, which is a different joint entirely.
 */
export function gaussianVineFromCorrelation(blockId: string, nodeIds: string[], R: number[][], source?: string): CopulaBlock {
  const d = nodeIds.length;
  const trees: MixtureEdge[][] = [];
  for (let k = 0; k < d - 1; k += 1) {
    const tree: MixtureEdge[] = [];
    for (let e = 0; e + k + 1 < d; e += 1) {
      const conditioning = Array.from({ length: k }, (_, m) => e + 1 + m);
      const rho = partialCorrelation(R, e, e + k + 1, conditioning);
      tree.push(simpleEdge("gaussian", tauOfGaussianRho(rho)));
    }
    trees.push(tree);
  }
  return {
    id: blockId,
    nodes: [...nodeIds],
    order: nodeIds.map((_, i) => i),
    edges: trees,
    depth: Math.max(1, d - 1),
    ...(source ? { source } : {})
  };
}
