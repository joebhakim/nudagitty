import { describe, expect, it } from "vitest";
import { choleskyDecomposition, gaussianSolve } from "./linalg";
import { weightedMean } from "./moments";
import { estimateStabilizedIpw } from "../analysis/ipw";

describe("shared numerical contracts", () => {
  it("keeps missing weights, invalid observations and empty denominators explicit", () => {
    expect(weightedMean([2, 8], [2])).toBe(2);
    expect(weightedMean([2, 8], [2], { missingWeight: 1 })).toBe(4);
    expect(weightedMean([], [])).toBeNull();
    expect(weightedMean([], [], { denominatorFloor: 1e-9 })).toBe(0);
    expect(weightedMean([2, NaN], [1, 0])).toBeNaN();
    expect(weightedMean([2, NaN, 100], [1, 1, -1], {
      accept: (value, weight) => Number.isFinite(value) && weight > 0
    })).toBe(2);
  });
  it("distinguishes singular PSD matrices from strictly positive definite densities", () => {
    expect(choleskyDecomposition([[1, 1], [1, 1]])).toEqual([[1, 0], [1, 0]]);
    expect(choleskyDecomposition([[1, 1], [1, 1]], { positiveDefinite: true })).toBeNull();
    expect(choleskyDecomposition([[NaN]], { positiveDefinite: true })).toBeNull();
    expect(gaussianSolve([[0, 2], [3, 1]], [4, 5])).toEqual([1, 2]);
    expect(gaussianSolve([[1e-11]], [1], { pivotTolerance: 1e-10 })).toBeNull();
  });
  it("keeps a balanced cross-sectional sample unchanged by stabilized weighting", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      treatment: (i % 2) as 0 | 1, outcome: i % 2 ? 5 : 2,
      covariates: [Math.floor(i / 2)], baseWeight: 1
    }));
    const result = estimateStabilizedIpw(rows, 1, true)!;
    expect(result.weightedTreated! - result.weightedUntreated!).toBeCloseTo(3, 12);
    expect(result.effectiveSampleSize).toBeCloseTo(40, 12);
    expect(result.clippedCount).toBe(0);
    expect(estimateStabilizedIpw(rows.map(row => ({ ...row, treatment: 1 })), 1, true)).toBeNull();
  });
});
