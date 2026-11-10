import { expect, it } from "vitest";
import { fitGlm } from "../../fit/glm";
import { documentFromDataFrameV3 } from "../../data/import";
import { parseCsvToDataFrame } from "../../data/frame";
import { observedAnalysisSample } from "../../analysis/observedSample";
import { cohortFromSimulationResult } from "../extract";
import { aipwEstimate } from "./estimators/aipw";
import { ipwEstimate } from "./estimators/ipw";
import { matchingEstimate } from "./estimators/matching";
import { gEstimationEstimate } from "./estimators/gEstimation";
import { stratifiedEstimate } from "./estimators/stratified";
import type { GMethodsComparisonConfig } from "../types";

const strategy = (value: number) => ({ id: String(value), label: String(value), description: "", kind: "static" as const, assignments: [{ variable: "A", value }], rules: [] });
const left = strategy(1), right = strategy(0);
const cohort = (csv: string) => cohortFromSimulationResult(observedAnalysisSample(documentFromDataFrameV3(parseCsvToDataFrame(csv)), ["A", "Y", "L"])!);
const config: GMethodsComparisonConfig = { treatmentVariables: ["A"], timeVaryingCovariates: ["L"], outcome: "Y", outcomeScale: "mean", ipwNormalization: "horvitz_thompson",
  models: { source: "canvas", outcome: { ok: true, description: "fixed zero mean", model: { predict: () => 0 } },
    propensity: { ok: true, description: "supplied probabilities", model: { probability: (_, row) => row.L! } } } };

it("fits an unpenalized logistic likelihood and refuses separation and singular designs", () => {
  const x = [0,0,0,0,1,1,1,1].map(v => [1,v]), y = [0,0,0,1,0,1,1,1];
  const fitted = fitGlm(x, y, y.map(() => 1), "bernoulli");
  expect(fitted.ok).toBe(true);
  if (fitted.ok) { expect(fitted.coefficients[0]).toBeCloseTo(Math.log(1/3), 9); expect(fitted.coefficients[1]).toBeCloseTo(Math.log(9), 9); }
  expect(fitGlm(x, [0,0,0,0,1,1,1,1], y.map(() => 1), "bernoulli").ok).toBe(false);
  expect(fitGlm(x.map(r => [...r,r[1]!]), y, y.map(() => 1), "bernoulli").ok).toBe(false);
  expect(fitGlm(x, y.map(() => 1), y.map(() => 1), "bernoulli").ok).toBe(false);
});

it("uses probabilities below the former floors and refuses support loss without trimming", () => {
  const data = cohort("A,Y,L\n1,100,0.001\n" + Array(9).fill("0,2,0.5").join("\n"));
  const missing = aipwEstimate(data, { ...config, models: undefined, modelSource: "canvas" }, left, right);
  expect(missing.estimate).toBeNull();
  expect(missing.diagnostics.join(" ")).toContain("No legacy nuisance model was substituted");
  for (const fn of [aipwEstimate, ipwEstimate]) expect(fn(data, config, left, right).estimate).toBeCloseTo(9996.4, 8);
  data.rows[0]!.L = 0;
  for (const fn of [aipwEstimate, ipwEstimate, matchingEstimate]) expect(fn(data, config, left, right).estimate).toBeNull();
  const unsupported = cohort("A,Y,L\n0,1,0\n1,3,0\n1,9,1");
  expect(stratifiedEstimate(unsupported, config, left, right).estimate).toBeNull();
});

it("matching standardizes both potential means over the actual population, and g-estimation supplies only a contrast", () => {
  const data = cohort("A,Y,L\n1,10,0.1\n1,100,0.8\n1,120,0.8\n0,1,0.1");
  const matched = matchingEstimate(data, config, left, right);
  expect(matched.estimate).toBe(59);
  expect(matched.arms.map(a => a.mean)).toEqual([60,1]);
  data.weights = [1,2,1,3];
  const g = gEstimationEstimate(data, config, left, right);
  // Hand-computed weighted moment: (.9*10 + 2*.2*100 + .2*120 - 3*.1*1) / (.9 + 2*.2 + .2).
  expect(g.estimate).toBeCloseTo(72.7/1.5, 10);
  expect(g.arms.map(a => a.mean)).toEqual([null,null]);
});
