import { describe, expect, it } from "vitest";
import type { NodeDistribution } from "../../simulation/types";
import { createSeededRandomSource } from "../distributions";
import { pearsonCorrelation } from "../index";
import { gaussianVineFromCorrelation, oneFactorCorrelation, partialCorrelation, tauOfGaussianRho } from "./gaussian";
import { drawCopulaBlockSample, prepareCopulaBlock } from "./vine";

/**
 * THE RETIREMENT HAS TO BE LOSSLESS, OR IT IS NOT WORTH DOING.
 *
 * The one-factor engine is a Gaussian copula with a RANK-1 correlation matrix (R_ij = λ_i·λ_j). A regular
 * vine is a COMPLETE parameterisation of a correlation matrix — every edge is a partial correlation, and the
 * map is a bijection — so any R is exactly representable. This proves it on the two matrices that actually
 * ship, rather than asserting the theorem.
 *
 * The measurement trick: with NORMAL marginals, X = F⁻¹(Φ(η)) = μ + σ·η, a LINEAR map. So the Pearson
 * correlation of the generated DATA equals the copula's Gaussian ρ exactly, and the target is checkable
 * directly against λ_i·λ_j.
 */
const NORMAL: NodeDistribution = { kind: "normal", mean: 0, sd: 1 };

function simulate(loadings: number[], n = 40000): number[][] {
  const ids = loadings.map((_, i) => `X${i}`);
  const R = oneFactorCorrelation(loadings);
  const block = gaussianVineFromCorrelation("cov", ids, R);
  const prepared = prepareCopulaBlock(block, () => NORMAL);
  const rng = createSeededRandomSource(12345);
  const cols: number[][] = ids.map(() => []);
  for (let s = 0; s < n; s += 1) {
    const draw = drawCopulaBlockSample(prepared, rng);
    ids.forEach((id, i) => cols[i]!.push(draw[id] ?? 0));
  }
  return cols;
}

describe("a Gaussian correlation matrix, as a D-vine", () => {
  it("the partial-correlation recursion is right — checked against the closed form", () => {
    // For an equicorrelated Gaussian, ρ(i,j | one other) = ρ/(1+ρ). A known value to catch a sign or
    // ordering slip in the recursion.
    const rho = 0.6;
    const R = [[1, rho, rho], [rho, 1, rho], [rho, rho, 1]];
    expect(partialCorrelation(R, 0, 2, [1])).toBeCloseTo(rho / (1 + rho), 10);
    expect(partialCorrelation(R, 0, 1, [])).toBeCloseTo(rho, 10);
  });

  it("τ ↔ ρ round-trips through the Gaussian relation", () => {
    for (const rho of [-0.9, -0.3, 0, 0.5, 0.9025]) {
      expect(Math.sin((Math.PI * tauOfGaussianRho(rho)) / 2)).toBeCloseTo(rho, 10);
    }
  });

  it("REPRODUCES the 2-covariate one-factor exactly (positivity-correlated-confounders, λ = 0.95)", () => {
    const loadings = [0.95, 0.95];
    const cols = simulate(loadings);
    const got = pearsonCorrelation(cols[0]!, cols[1]!);
    expect(got).toBeCloseTo(0.95 * 0.95, 2);   // 0.9025
  }, 60000);

  it("REPRODUCES the 6-covariate UNEQUAL-loading one-factor exactly (the NHEFS Health_factor block)", () => {
    // This is the case a Tree-1 vine could NOT do: a rank-1 matrix is not a Markov chain. Every one of the
    // 15 pairs must land on λ_i·λ_j, including the NEGATIVE loading and the near-zero one.
    const loadings = [0.85, 0.70, 0.50, 0.30, -0.45, 0.10];
    const cols = simulate(loadings);
    let worst = 0, worstPair = "";
    for (let i = 0; i < loadings.length; i += 1) {
      for (let j = i + 1; j < loadings.length; j += 1) {
        const target = loadings[i]! * loadings[j]!;
        const got = pearsonCorrelation(cols[i]!, cols[j]!);
        const err = Math.abs(got - target);
        if (err > worst) { worst = err; worstPair = `(${i},${j}) target ${target.toFixed(4)} got ${got.toFixed(4)}`; }
        expect(got, `pair (${i},${j}): target ${target.toFixed(4)}, got ${got.toFixed(4)}`).toBeCloseTo(target, 1);
      }
    }
    expect(worst, `worst pair: ${worstPair}`).toBeLessThan(0.02);   // MC noise at n=40k is ~0.005
  }, 60000);

  it("…and the STRONG variant too (loadings up to 0.95, the wg-dgm-copula block)", () => {
    const loadings = [0.95, 0.9, 0.85, 0.7, -0.8, 0.2];
    const cols = simulate(loadings);
    for (let i = 0; i < loadings.length; i += 1) {
      for (let j = i + 1; j < loadings.length; j += 1) {
        expect(pearsonCorrelation(cols[i]!, cols[j]!)).toBeCloseTo(loadings[i]! * loadings[j]!, 1);
      }
    }
  }, 60000);
});
