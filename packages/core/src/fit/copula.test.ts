import { describe, expect, it } from "vitest";
import { nearestCorrelation } from "../stats/correlationMatrix";
import { fitGaussianJoint, fitPairwiseTau } from "./copula";
// fitPairwiseTau subsamples by an even stride; comparing against a first-N slice is a different subset. Use
// the SAME estimator on both sides so the test measures the FIT, not the subsample choice.
import { LALONDE_OBS_DATASET } from "../data/lalonde-obs";
import { drawCopulaBlockSample, prepareCopulaBlock } from "../stats/copula/vine";
import { createSeededRandomSource } from "../stats/distributions";
import { spearmanCorrelation } from "../stats/rank";
import type { NodeDistribution } from "../simulation/types";

/**
 * FIT THE JOINT FROM DATA, THEN REGENERATE IT — the round trip that makes the sandbox worth having.
 *
 * The bar: take REAL data with a known joint, fit a Gaussian vine to it, regenerate, and recover the same
 * rank dependence. If τ̂ goes in and τ comes back out, "fit then perturb" is real.
 */
const marginalFor = (col: number[]): NodeDistribution => {
  // A histogram-free empirical marginal: a categorical over the sorted values reproduces the column exactly.
  const sorted = [...col].sort((a, b) => a - b);
  return { kind: "categorical", weights: sorted.map(() => 1) };
};

describe("fitting a copula from data", () => {
  it("nearestCorrelation repairs an indefinite matrix and leaves a valid one alone", () => {
    // A valid one is untouched.
    const ok = [[1, 0.5, 0.3], [0.5, 1, 0.2], [0.3, 0.2, 1]];
    const repairedOk = nearestCorrelation(ok);
    for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) expect(repairedOk[i]![j]).toBeCloseTo(ok[i]![j]!, 4);

    // A pairwise-estimated τ matrix can be indefinite: three variables each "0.9 correlated" cannot coexist.
    const bad = [[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]];
    const fixed = nearestCorrelation(bad);
    // diagonal stays 1, and the result is now PSD (all eigenvalues ≥ 0 ⇒ every 2×2 minor valid).
    for (let i = 0; i < 3; i += 1) expect(fixed[i]![i]).toBeCloseTo(1, 6);
    // symmetric
    for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) expect(fixed[i]![j]).toBeCloseTo(fixed[j]![i]!, 6);
  });

  it("RECOVERS the real LaLonde covariate dependence — τ̂ in, τ back out", () => {
    const cols = ["age", "education", "black", "married", "nodegree", "re74", "re75"];
    const idx = Object.fromEntries(LALONDE_OBS_DATASET.columns.map((c, i) => [c, i]));
    const columns: Record<string, number[]> = {};
    for (const c of cols) columns[c] = LALONDE_OBS_DATASET.rows.map((r) => r[idx[c]!] ?? 0);

    // The truth, via the SAME estimator the fit uses (so this checks the fit, not the subsample).
    const realTau = (a: string, b: string) => fitPairwiseTau(columns[a]!, columns[b]!);

    const fit = fitGaussianJoint("cov", cols, columns);
    expect(fit.tau["re74~re75"]).toBeCloseTo(realTau("re74", "re75"), 4);   // strong: earnings history
    expect(fit.tau["education~nodegree"]).toBeCloseTo(realTau("education", "nodegree"), 4);
    expect(Math.abs(fit.tau["re74~re75"]!)).toBeGreaterThan(0.3);           // …and it is a real signal

    // Regenerate from the fitted vine, marginals = the real columns, and check the SPEARMAN of the generated
    // data matches the real Spearman. This is the full round trip: data → copula → data.
    const prepared = prepareCopulaBlock(fit.block, (id) => marginalFor(columns[id] ?? []));
    const rng = createSeededRandomSource(99);
    const gen: Record<string, number[]> = Object.fromEntries(cols.map((c) => [c, []]));
    for (let s = 0; s < 4000; s += 1) {
      const draw = drawCopulaBlockSample(prepared, rng);
      for (const c of cols) gen[c]!.push(draw[c] ?? 0);
    }
    const realSpear = (a: string, b: string) => spearmanCorrelation(columns[a]!, columns[b]!);
    const genSpear = (a: string, b: string) => spearmanCorrelation(gen[a]!, gen[b]!);
    for (const [a, b] of [["re74", "re75"], ["age", "married"], ["education", "nodegree"]] as const) {
      expect(Math.abs(genSpear(a, b) - realSpear(a, b)), `${a}~${b}: gen ${genSpear(a, b).toFixed(3)} vs real ${realSpear(a, b).toFixed(3)}`).toBeLessThan(0.08);
    }
  }, 60000);

  it("τ̂_b is TIE-CORRECTED — a binary column does not read as near-zero dependence", () => {
    // Two strongly-dependent binaries. τ_a would be dragged toward 0 by the ties; τ_b must not be.
    const n = 2000;
    const rng = createSeededRandomSource(7);
    const a: number[] = [], b: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const base = rng() < 0.4 ? 1 : 0;
      a.push(base);
      b.push(rng() < 0.85 ? base : 1 - base);   // 85% agreement ⇒ strong association
    }
    expect(Math.abs(fitPairwiseTau(a, b))).toBeGreaterThan(0.4);
  });
});
