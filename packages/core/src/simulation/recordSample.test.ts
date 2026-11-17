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
