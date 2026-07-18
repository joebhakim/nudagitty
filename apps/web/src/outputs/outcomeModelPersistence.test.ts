import { describe, expect, it } from "vitest";
import type { OutcomeModelSpec } from "@nudagitty/core";
import {
  analysisModelsForDocument,
  analysisModelsFromSnapshot,
  analysisModelsSnapshot,
  attachAnalysisModels
} from "./outcomeModelPersistence";

const spec = (outcome: string): OutcomeModelSpec => ({
  version: 1,
  exposure: { kind: "node", id: "X" },
  outcome: { kind: "node", id: outcome },
  response: { family: "gaussian", link: "identity" },
  terms: [{ predictor: { kind: "node", id: "X" }, target: { kind: "node", id: outcome }, role: "exposure", basis: { kind: "linear" } }],
  modifiers: [],
  engine: "parametric"
});

describe("outcome-model persistence", () => {
  it("scopes exported analysis models to one document", () => {
    const models = {
      [JSON.stringify(["doc-a", "X", "Y1"])]: spec("Y1"),
      [JSON.stringify(["doc-b", "X", "Y2"])]: spec("Y2")
    };
    expect(Object.keys(analysisModelsForDocument(models, "doc-a"))).toEqual([JSON.stringify(["doc-a", "X", "Y1"])]);
  });

  it("round-trips the versioned snapshot payload", () => {
    const models = { [JSON.stringify(["doc-a", "X", "Y1"])]: spec("Y1") };
    expect(analysisModelsFromSnapshot({ analysisModels: analysisModelsSnapshot(models) })).toEqual(models);
  });

  it("travels beside, rather than inside, the graph share payload", () => {
    const models = { [JSON.stringify(["doc-a", "X", "Y1"])]: spec("Y1") };
    const url = new URL(attachAnalysisModels("https://example.test/workbench#c=graph", models));
    const params = new URLSearchParams(url.hash.slice(1));
    expect(params.get("c")).toBe("graph");
    expect(params.get("analysis")).toBeTruthy();
  });
});
