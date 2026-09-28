import { describe, expect, it } from "vitest";
import type { NodeDistribution } from "../../simulation/types";
import { probit } from "../index";
import { marginalQuantile } from "./marginals";

/**
 * THE ONE F⁻¹ UNDER EVERY COPULA.
 *
 * The app had two, and both were wrong in a different way:
 *
 *   inverseMarginalCdf (one-factor)   exact — for 7 of 12 kinds. The other 5 SILENTLY RETURNED A CONSTANT:
 *                                     poisson → λ, gamma → shape·scale, beta → α/(α+β), student_t → mean,
 *                                     categorical → 0. A copula covariate with a Gamma marginal was a POINT
 *                                     MASS, with no error and no diagnostic.
 *
 *   buildDistributionQuantile (vine)  all 12 kinds, but as a seeded 4000-sample EMPIRICAL quantile that
 *                                     INTERPOLATES. Measured, with Monte-Carlo removed (a deterministic
 *                                     100k uniform grid pushed through it, so nothing can hide in noise):
 *                                         normal(0,1)  →  mean −0.014978,  worst |err| 1.0651
 *                                     A systematic, reproducible distortion — the same one every run, forever,
 *                                     because the table was seeded. And it emitted FRACTIONAL ATOMS: a
 *                                     poisson count of 0.18 on 0.33% of draws (65 of 20,000 u-values), a
 *                                     categorical level index of 0.196.
 *
 * The distinction that actually matters is not "closed form vs not". It is **atomic vs continuous**.
 * Interpolating between two draws of a Gamma is legitimate. Interpolating across an atom invents a value the
 * distribution assigns probability ZERO — a count of 3.7, a category 1.4.
 */

const ATOMIC: Array<[string, NodeDistribution]> = [
  ["bernoulli", { kind: "bernoulli", p: 0.3 }],
  ["poisson", { kind: "poisson", lambda: 4 }],
  ["categorical", { kind: "categorical", weights: [0.2, 0.5, 0.3] }]
];

const ALL: NodeDistribution[] = [
  { kind: "constant", value: 2 },
  { kind: "normal", mean: 0, sd: 1 },
  { kind: "lognormal", meanLog: 0, sdLog: 0.5 },
  { kind: "uniform", min: -1, max: 3 },
  { kind: "exponential", rate: 2 },
  { kind: "laplace", mean: 0, scale: 1 },
  { kind: "bernoulli", p: 0.3 },
  { kind: "poisson", lambda: 4 },
  { kind: "categorical", weights: [0.2, 0.5, 0.3] },
  { kind: "beta", alpha: 2, beta: 5 },
  { kind: "gamma", shape: 2, scale: 3 },
  { kind: "student_t", mean: 0, scale: 1, df: 5 }
];

describe("marginalQuantile — the one F⁻¹", () => {
  it("ATOMIC marginals never interpolate: no fractional counts, no fractional categories", () => {
    // The old vine path failed this at 65/20000 u-values for poisson alone.
    for (const [name, d] of ATOMIC) {
      const q = marginalQuantile(d);
      for (let i = 1; i < 20000; i += 1) {
        const v = q(i / 20000);
        expect(Number.isInteger(v), `${name} produced a fractional value ${v} at u=${i / 20000}`).toBe(true);
      }
    }
  });

  it("EVERY distribution kind is non-degenerate — none of them collapses to a constant", () => {
    // This is the regression that ships a Gamma copula covariate as a point mass. It was silent.
    for (const d of ALL) {
      const q = marginalQuantile(d);
      const lo = q(0.05), hi = q(0.95);
      if (d.kind === "constant") { expect(hi).toBe(lo); continue; }
      expect(hi, `${d.kind} collapsed to a constant (${lo})`).toBeGreaterThan(lo);
    }
  });

  it("…and is MONOTONE in u, which is what makes it an inverse CDF at all", () => {
    for (const d of ALL) {
      const q = marginalQuantile(d);
      let prev = q(0.001);
      for (let u = 0.002; u < 1; u += 0.001) {
        const v = q(u);
        expect(v, `${d.kind} is not monotone at u=${u}`).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = v;
      }
    }
  });

  it("is EXACT where a closed form exists — no 4000-sample table standing in for a probit", () => {
    const q = marginalQuantile({ kind: "normal", mean: 0, sd: 1 });
    for (const u of [0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99]) {
      expect(q(u)).toBeCloseTo(probit(u), 10);   // the OLD path was off by up to 0.084 here
    }
    const e = marginalQuantile({ kind: "exponential", rate: 2 });
    expect(e(0.5)).toBeCloseTo(Math.log(2) / 2, 10);
    const u2 = marginalQuantile({ kind: "uniform", min: -1, max: 3 });
    expect(u2(0.25)).toBeCloseTo(0, 10);
  });

  it("the ATOMS land in the right proportions — a step function, not a smear", () => {
    const q = marginalQuantile({ kind: "categorical", weights: [0.2, 0.5, 0.3] });
    const n = 100000;
    const counts = [0, 0, 0];
    for (let i = 0; i < n; i += 1) counts[q((i + 0.5) / n)!] = (counts[q((i + 0.5) / n)!] ?? 0) + 1;
    expect(counts[0]! / n).toBeCloseTo(0.2, 3);
    expect(counts[1]! / n).toBeCloseTo(0.5, 3);
    expect(counts[2]! / n).toBeCloseTo(0.3, 3);

    const b = marginalQuantile({ kind: "bernoulli", p: 0.3 });
    let ones = 0;
    for (let i = 0; i < n; i += 1) ones += b((i + 0.5) / n);
    expect(ones / n).toBeCloseTo(0.3, 3);
  });

  it("poisson matches its own CDF exactly (the pmf walk, not a sorted table)", () => {
    const lambda = 4;
    const q = marginalQuantile({ kind: "poisson", lambda });
    // F(k) = e^-λ Σ λ^i/i!  — the quantile just below and just above a jump must bracket k.
    let cdf = 0, pmf = Math.exp(-lambda);
    for (let k = 0; k < 12; k += 1) {
      cdf += pmf;
      pmf *= lambda / (k + 1);
      expect(q(cdf - 1e-9)).toBe(k);       // just below the jump → k
      expect(q(cdf + 1e-9)).toBe(k + 1);   // just above → k+1
    }
  });
});
