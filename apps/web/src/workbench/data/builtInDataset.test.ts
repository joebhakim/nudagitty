import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { builtInDatasets, csvFromDataset, modelNodeFacets, observedAnalysisSample } from "@nudagitty/core";
import { builtInDatasetDocument } from "./builtInDataset";

it("imports the published severity table as observations only and preserves its exact contrast targets", () => {
  const csv = readFileSync(new URL("../../../public/datasets/severity-confounding.csv", import.meta.url), "utf8");
  expect(csv.trimEnd()).toBe(csvFromDataset("severity-confounding"));
  expect(builtInDatasets().find(d => d.id === "severity-confounding")).toMatchObject({ rows: 200, columns: 3 });
  const document = builtInDatasetDocument("severity-confounding");
  expect(document.referenceDgp).toBeUndefined();
  expect(document.analystNodeIds).toEqual([]);
  expect(Object.values(document.dgp.statisticalModel?.factors ?? {})).toEqual([]);
  expect(document.scenario.runBindings).toEqual([]);
  expect(document.graph.nodes.filter(n => !n.roles.latent).map(n => n.id)).toEqual(["severity", "treatment", "recovery"]);
  expect(document.graph.nodes.find(n => n.id === "severity")!.variable.categories).toEqual(["mild", "severe"]);
  expect(document.graph.edges.every(e => document.dgp.edgeRealizations[e.id]?.kind === "source_relation")).toBe(true);
  const facets = modelNodeFacets(document);
  for (const id of ["severity", "treatment", "recovery"]) {
    expect(facets[id]).toEqual({ observed: true, analyst: false, dgp: false });
    expect(document.graph.nodes.find(n => n.id === id)!.roles).toMatchObject({ exposure: false, outcome: false, adjusted: false });
  }
  const observed = observedAnalysisSample(document, ["severity", "treatment", "recovery"])!;
  expect(observed.conditioning.totalSamples).toBe(200);
  const severity = observed.nodeStates.severity!.empirical.samples;
  const treatment = observed.nodeStates.treatment!.empirical.samples;
  const recovery = observed.nodeStates.recovery!.empirical.samples;
  const counts = (a: number, s?: number) => {
    const rows = recovery.filter((_, i) => treatment[i] === a && (s === undefined || severity[i] === s));
    return [rows.reduce((sum, y) => sum + y, 0), rows.length];
  };
  expect(counts(0, 0)).toEqual([56, 80]);
  expect(counts(1, 0)).toEqual([16, 20]);
  expect(counts(0, 1)).toEqual([4, 20]);
  expect(counts(1, 1)).toEqual([24, 80]);
  expect(counts(0)).toEqual([60, 100]);
  expect(counts(1)).toEqual([40, 100]);
  const rate = (a: number, s?: number) => { const [y, n] = counts(a, s); return y! / n!; };
  expect(rate(1) - rate(0)).toBeCloseTo(-0.2, 12);
  const weights = [0, 1].map(s => severity.filter(x => x === s).length / severity.length);
  const standardized = (a: number) => weights.reduce((sum, weight, s) => sum + weight * rate(a, s), 0);
  expect(standardized(1)).toBeCloseTo(0.55, 12);
  expect(standardized(0)).toBeCloseTo(0.45, 12);
});
