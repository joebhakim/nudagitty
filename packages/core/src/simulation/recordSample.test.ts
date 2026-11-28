import { setNodeValueChoice } from "../model/workingModel";
import { expect, it } from "vitest";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";
import { recordedGeneratorDocument } from "../model/modelFacets";
import { runGraphDocumentSimulation } from "./core";
import { recordCurrentSample } from "./recordSample";
import { currentRowPlan } from "./rowSources";

it("uses each paired row once, records without changing fit inputs, and freezes inputs with the source", () => {
  const doc = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n2,20\n3,30"));
  doc.scenario.generatedRows = 1000;
  const sample = runGraphDocumentSimulation(doc);
  expect(sample.nodeStates.A!.empirical.samples).toEqual([1, 2, 3]);
  expect(sample.nodeStates.B!.empirical.samples).toEqual([10, 20, 30]);
  const saved = recordCurrentSample(doc, sample);
  expect(saved.document.scenario).toEqual(doc.scenario);
  expect(saved.document.data.attachments.slice(0, 2)).toEqual(doc.data.attachments);
  const descriptor = saved.document.data.datasets[saved.datasetId]!;
  expect(descriptor.data!.rows).toEqual([[1, 10], [2, 20], [3, 30]]);
  const selected = structuredClone(saved.document);
  selected.data.attachments.sort((a, b) => Number(b.datasetId === saved.datasetId) - Number(a.datasetId === saved.datasetId));
  selected.scenario.overrides.A = 99;
  const frozen = recordedGeneratorDocument(selected, "A")!;
  expect(runGraphDocumentSimulation(frozen).nodeStates.A!.empirical.samples).toEqual([1, 2, 3]);
  expect(descriptor.generatedFrom!.generator.data).toBeDefined();
});

it("does not implicitly join unrelated tables", () => {
  const doc = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n2,20"));
  const a = doc.data.attachments[1]!;
  doc.data.datasets.other = { ...doc.data.datasets[a.datasetId]!, id: "other" };
  a.datasetId = "other";
  expect(currentRowPlan(doc).issue).toContain("different recorded tables");
  expect(runGraphDocumentSimulation(doc).nodeStates).toEqual({});
});

it("retains missing-cell positions through forward replay", () => {
  const doc = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n,20\n3,30"));
  const sample = runGraphDocumentSimulation(doc);
  expect(sample.nodeStates.A!.empirical.samples).toEqual([1, NaN, 3]);
  expect(sample.nodeStates.B!.empirical.samples).toEqual([10, 20, 30]);
  expect(sample.conditioning.totalSamples).toBe(3);
});

it("walks Data/Data, Data/DGP, DGP/DGP and DGP/Data without changing recorded inputs", () => {
  let doc = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n2,20\n3,30"));
  const original = structuredClone(doc.data);
  const c = (value: number) => ({ kind: "constant" as const, value });
  doc.dgp.statisticalModel = { schemaVersion: 2, plates: [], relations: {}, parameters: [], factors: {
    A: { id: "A", nodeId: "A", conditionalOn: [], relationIds: [], distribution: { family: "normal", location: c(0), scale: c(1) } },
    B: { id: "B", nodeId: "B", conditionalOn: ["A"], relationIds: [], distribution: { family: "normal", location: { kind: "multiply", values: [c(10), { kind: "variable", variableId: "A" }] }, scale: c(.1) } }
  } };
  doc.scenario.generatedRows = 40;
  doc = setNodeValueChoice(doc, "B", "dgp");
  const mixed = runGraphDocumentSimulation(doc);
  expect(mixed.nodeStates.A!.empirical.samples).toEqual([1, 2, 3]);
  mixed.nodeStates.B!.empirical.samples.forEach((value, i) => expect(Math.abs(value - 10 * (i + 1))).toBeLessThan(.5));
  const kept = recordCurrentSample(doc, mixed);
  expect(kept.document.data.attachments.slice(0, 2)).toEqual(original.attachments);
  doc = setNodeValueChoice(doc, "A", "dgp");
  expect(runGraphDocumentSimulation(doc).nodeStates.A!.empirical.samples).toHaveLength(40);
  expect(() => recordCurrentSample(doc, mixed)).toThrow("updating");
  doc = setNodeValueChoice(doc, "B", "data");
  expect(runGraphDocumentSimulation(doc).nodeStates.B!.empirical.samples).toEqual([10, 20, 30]);
  doc = setNodeValueChoice(doc, "A", "data");
  expect(runGraphDocumentSimulation(doc).nodeStates.A!.empirical.samples).toEqual([1, 2, 3]);
  expect(doc.data).toEqual(original);
});
