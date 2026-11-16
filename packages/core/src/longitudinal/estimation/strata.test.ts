import { expect, it } from "vitest";
import { parseCsvToDataFrame } from "../../data/frame";
import { documentFromDataFrameV3 } from "../../data/import";
import { createDefaultAnalysisPlan, type AnalysisCovariateEncoding } from "../../model/analysisPlan";
import { hydrateModelDocument } from "../../model/lifecycle";
import { legacyComputationDocument } from "../../compatibility/computationDocument";
import { observedAnalysisSample } from "../../analysis/observedSample";
import { cohortFromSimulationResult } from "../extract";
import { analyzeAdjustment, deriveAdjustmentSpecFromPlan } from "../adjustment";
import { binaryProbabilityTable, buildBinners, probabilityFromTable } from "../internal";

// 80 complete, equally weighted rows; no smoothing, clipping or fitted nuisance models.
// Native L has one row per stratum. With a split at 40, each half contains both arms.
// Independently hand-calculated: one bin gives arm means 34.5 and 49.5 (-15);
// split at 40 gives standardized means 44 and 39 (+5), including L=40 in the upper bin.
const csv = "A,Y,L\n" + Array.from({ length: 80 }, (_, l) => {
  const a = Number(l < 40 ? l % 4 !== 0 : l % 4 === 0);
  return `${a},${l + 5 * a},${l}`;
}).join("\n");
const original = documentFromDataFrameV3(parseCsvToDataFrame(csv));
const cohort = cohortFromSimulationResult(observedAnalysisSample(original, ["A", "Y", "L"])!);

function comparison(encoding: AnalysisCovariateEncoding, modelSource: "canvas" | "legacy" = "canvas") {
  const document = structuredClone(original);
  const plan = { ...createDefaultAnalysisPlan(document.graph, { treatments: ["A"], outcome: "Y" }, {
    kind: "adjusted", covariates: [{ nodeId: "L", encoding }]
  }), modelSource };
  document.analysis = { questionSpace: { exposureCandidates: ["A"], outcomeCandidates: ["Y"] }, plans: [plan] };
  const restored = hydrateModelDocument(JSON.parse(JSON.stringify(document)))!.document;
  expect(restored.analysis.plans[0]!.view).toEqual(plan.view);
  expect(restored.data).toEqual(document.data);
  const legacy = legacyComputationDocument(restored, plan);
  const spec = deriveAdjustmentSpecFromPlan(legacy, restored.analysis.plans[0]!)!;
  const result = analyzeAdjustment(legacy, spec, cohort)!;
  return (id: string) => result.estimates.find(e => e.id === id)!;
}

it("honors persisted cutpoints and exact native strata end to end, without automatic support repair", () => {
  const native = comparison({ kind: "native" });
  expect(native("stratified").estimate).toBeNull();
  expect(native("stratified").diagnostics.join(" ")).toContain("80 of 80 strata");
  for (const cutpoints of [[], [100]]) {
    const one = comparison({ kind: "bins", cutpoints });
    expect(one("stratified").estimate).toBe(-15);
    expect(one("stratified").arms.map(a => a.mean)).toEqual([34.5, 49.5]);
    expect(one("naive").estimate).toBe(-15);
  }
  const two = comparison({ kind: "bins", cutpoints: [40] });
  expect(two("stratified").estimate).toBe(5);
  expect(two("stratified").arms.map(a => a.mean)).toEqual([44, 39]);
  expect(two("stratified").diagnostics.join(" ")).toContain("cutpoints [40]");
  expect(two("naive").estimate).toBe(-15);
});

it("uses the same explicit grouping for legacy propensity tables without changing outcome models", () => {
  expect(comparison({ kind: "native" }, "legacy")("ipw").estimate).toBeNull();
  const one = comparison({ kind: "bins", cutpoints: [] }, "legacy");
  const two = comparison({ kind: "bins", cutpoints: [40] }, "legacy");
  expect(one("ipw").estimate).toBeCloseTo(-15, 12);
  expect(two("ipw").estimate).toBeCloseTo(5, 12);
  expect(one("outcome_regression").estimate).toBeCloseTo(two("outcome_regression").estimate!, 12);
  const table = binaryProbabilityTable(cohort, "A", 1, ["L"], 0, { L: { kind: "bins", cutpoints: [40] } });
  expect(probabilityFromTable(table, { L: 39 })).toBe(.75);
  expect(probabilityFromTable(table, { L: 40 })).toBe(.25);
});

it("does not merge many categorical levels or nearby numeric values under Native", () => {
  const native = buildBinners(["L"]).get("L")!;
  expect(new Set(Array.from({ length: 20 }, (_, L) => native({ L }))).size).toBe(20);
  expect(native({ L: 1 })).not.toBe(native({ L: 1 + 1e-8 }));
});
