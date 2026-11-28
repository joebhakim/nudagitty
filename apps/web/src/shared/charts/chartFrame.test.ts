import { describe, expect, it } from "vitest";
import { chartFrame, niceTicks, paddedDomain } from "./chartFrame";

describe("niceTicks", () => {
  it("returns round 1/2/5 steps inside the domain", () => {
    expect(niceTicks(0, 1, 4)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceTicks(0, 1, 2)).toEqual([0, 0.5, 1]);
    expect(niceTicks(0, 100, 4)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(-4, 4, 4)).toContain(0);
  });
});

describe("paddedDomain", () => {
  it("adds headroom and clamps to bounds (no negative / >1 rate)", () => {
    const [lo, hi] = paddedDomain(0.3, 1.0, { pad: 0.1, clampMin: 0, clampMax: 1 });
    expect(lo).toBeGreaterThan(0.2);
    expect(lo).toBeLessThan(0.3); // padded below the data
    expect(hi).toBe(1); // clamped, not 1.07
  });
  it("gives a flat value breathing room", () => {
    const [lo, hi] = paddedDomain(0.5, 0.5);
    expect(hi).toBeGreaterThan(lo);
  });
});

describe("chartFrame margin convention", () => {
  it("reserves left margin for declared tick labels + title (no magic numbers)", () => {
    const bare = chartFrame({ width: 300, height: 200 });
    const withY = chartFrame({ width: 300, height: 200, y: { ticks: true, title: true } });
    expect(withY.margin.left).toBeGreaterThan(bare.margin.left);
    // declaring a y axis shrinks the plot from the left but not the top/right
    expect(withY.plot.x).toBe(withY.margin.left);
    expect(withY.plot.width).toBeLessThan(bare.plot.width);
  });

  it("derives total height from plotHeight + reserved axis bands", () => {
    const frame = chartFrame({ width: 360, plotHeight: 76, x: { ticks: true, title: true } });
    // total height = top pad + plot + (pad + tick row + title band)
    expect(frame.plot.height).toBe(76);
    expect(frame.height).toBeGreaterThan(76);
    // the bottom axis title sits below the tick row, inside the frame
    expect(frame.anchors.title.xY).toBeGreaterThan(frame.anchors.ticks.xY);
    expect(frame.anchors.title.xY).toBeLessThanOrEqual(frame.height);
  });

  it("honors a fixed gutter size (e.g. a left row-label column)", () => {
    const frame = chartFrame({ width: 360, plotHeight: 60, y: { size: 150 } });
    expect(frame.margin.left).toBe(150);
    expect(frame.plot.x).toBe(150);
  });

  it("scales map the domain edges to the plot edges", () => {
    const frame = chartFrame({ width: 200, height: 100, xDomain: [-4, 4], yDomain: [0, 1] });
    expect(frame.xScale(-4)).toBeCloseTo(frame.plot.x);
    expect(frame.xScale(4)).toBeCloseTo(frame.plot.right);
    expect(frame.xScale(0)).toBeCloseTo(frame.plot.cx);
    expect(frame.yScale(1)).toBeCloseTo(frame.plot.y); // top
    expect(frame.yScale(0)).toBeCloseTo(frame.plot.bottom); // bottom
  });

  it("insets the scale range so edge values don't touch the plot border", () => {
    const frame = chartFrame({ width: 200, height: 100, yDomain: [0, 1], insetY: 8 });
    expect(frame.yScale(1)).toBeCloseTo(frame.plot.y + 8); // top value sits 8px in
    expect(frame.yScale(0)).toBeCloseTo(frame.plot.bottom - 8);
  });
});

// Display preparation must not change the supplied cohort or its statistical results.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { adaptivePairKind, distributionBins, finiteDomain, pairedPoints, sharedFacetYDomain } from "./plotData";
import { ScatterChart } from "./ScatterChart";
import { curvePath } from "./PlotMarks";

describe("shared plot data", () => {
  it("preserves row identity, aligned missingness and weights", () => {
    const rows = [[1, 2, NaN], [NaN, 8, 3], [4, 5, 6], [9, Infinity, 1]];
    expect(pairedPoints(rows, 0, 1, [2, 3, 4, 5])).toEqual([
      { x: 1, y: 2, index: 0, weight: 2 }, { x: 4, y: 5, index: 2, weight: 4 }
    ]);
    expect(rows[0]![2]).toBeNaN();
  });
  it("draws all 2501 supplied rows and extreme values without fitting a regression", () => {
    const points = Array.from({ length: 2501 }, (_, index) => ({ x: index, y: index === 2500 ? 1e6 : index, weight: 1, index }));
    const html = renderToStaticMarkup(createElement(ScatterChart, { points, xLabel: "A", yLabel: "B", xDomain: [0, 100], yDomain: [0, 100] }));
    expect(html.match(/data-row=/g)).toHaveLength(2501);
    expect(html).not.toContain("scatter-regression");
    expect(html).not.toContain("NaN");
    const last = html.match(/data-row="2500"[^>]*cx="([^"]+)" cy="([^"]+)"/)!;
    expect(Number(last[1])).toBeLessThan(280);
    expect(Number(last[2])).toBeGreaterThanOrEqual(10);
  });
  it("covers empty, constant and full finite domains", () => {
    expect(finiteDomain([NaN, Infinity])).toEqual([-1, 1]);
    const constant = finiteDomain([7, 7]);
    expect(constant[0]).toBeLessThan(7); expect(constant[1]).toBeGreaterThan(7);
    expect(finiteDomain([0, 1, -1e9, 1e9])).toEqual([-1.12e9, 1.12e9]);
  });
  it("normalizes density by bin width, mass by finite weight, and preserves counts", () => {
    const values = [0, NaN, 2], weights = [1, 900, 3];
    const density = distributionBins(values, [0, 2], "density", weights);
    expect(density).toHaveLength(24);
    expect(density.reduce((sum, b) => sum + b.value * (b.high - b.low), 0)).toBeCloseTo(1, 12);
    expect(distributionBins(values, [-.5, 2.5], "probability", weights, 3).map(b => b.value)).toEqual([.25, 0, .75]);
    expect(distributionBins(values, [-.5, 2.5], "count", weights, 3).map(b => b.value)).toEqual([1, 0, 3]);
    expect(distributionBins([], [0, 1]).every(b => b.value === 0)).toBe(true);
  });
  it("does not interpret categorical codes as numeric outcomes", () => {
    expect(adaptivePairKind("categorical", "continuous")).toBe("groups");
    expect(adaptivePairKind("binary", "categorical")).toBe("unavailable");
    expect(adaptivePairKind("categorical", "binary")).toBe("unavailable");
    expect(adaptivePairKind("continuous", "binary")).toBe("risk");
    expect(adaptivePairKind("count", "continuous")).toBe("scatter");
  });
  it("breaks lines across unavailable values", () => {
    expect(curvePath([{ x: 1, y: 2 }, { x: 2, y: NaN }, { x: 3, y: 4 }], x => x, y => y)).toBe("M1,2  M3,4");
  });
});


it("uses full shared facet scales even for estimates beyond probability bounds", () => {
  const domain = sharedFacetYDomain([
    { points: [{ x: 0, y: 100, index: 0, weight: 1 }], summaries: [] },
    { points: [], summaries: [{ group: 0, label: "Estimated", tone: "untreated", mean: 1.2, lower: -.5, upper: 1.8, nEff: 20, points: [] }] }
  ], true);
  expect(domain[0]).toBeLessThan(-.5);
  expect(domain[1]).toBeGreaterThan(100);
});
