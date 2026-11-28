import { expect, it } from "vitest";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";
import { bindInferenceRun, compileGraphInference, statisticalModelFromEquationDgp } from "../probabilistic/graphDocument";
import { runInference } from "../probabilistic/inference";
import { nodeDistributionViews } from "../simulation/nodeDistributions";
import { createScenarioValueProvider } from "../simulation/scenarioSources";
import { invalidateFitsUsingObservations } from "./commands";
import { modelParameterPoint, nodeValueChoice, setNodeValueChoice } from "./workingModel";
import { activateDistributionSource, distributionData } from "./sources/distribution";
import { fitDistribution } from "../fit/distributions";
import { runGraphDocumentSimulation } from "../simulation/index";

it("fits recorded values independently of forward source, and retains parameters when the data is replaced", () => {
  const document = documentFromDataFrameV3(parseCsvToDataFrame("A\n1\n2\n4\n5"));
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["A"]);
  const compilation = compileGraphInference(document, ["A"]);
  const { run } = runInference({ ...compilation, plan: { id: "fit", method: "mle", seed: 1 } });
  const fitted = bindInferenceRun(document, run, compilation.selection, compilation.compatibilitySignature, "inline").document;
  expect(fitted.scenario.valueSources?.A?.kind).toBe("preserve_rows");
  expect(nodeDistributionViews(fitted).A?.model?.method).toBe("density");
  const orange = setNodeValueChoice(fitted, "A", "dgp");
  expect(orange.data).toEqual(fitted.data);
  expect(compileGraphInference(orange, ["A"]).data).toEqual(compilation.data);
  expect(setNodeValueChoice(orange, "A", "data").scenario.runBindings).toEqual(fitted.scenario.runBindings);
  orange.scenario.overrides.A = 99;
  const intervenedData = setNodeValueChoice(orange, "A", "data");
  expect(nodeValueChoice(intervenedData, "A")).toMatchObject({ active: "data", override: 99 });
  expect(runGraphDocumentSimulation(intervenedData).nodeStates.A!.empirical.samples.every(value => value === 99)).toBe(true);
  delete intervenedData.scenario.overrides.A;
  expect(nodeValueChoice(intervenedData, "A")).toMatchObject({ active: "data" });
  expect(nodeValueChoice(intervenedData, "A").override).toBeUndefined();
  expect(intervenedData.data).toEqual(fitted.data);
  expect(intervenedData.scenario.runBindings).toEqual(fitted.scenario.runBindings);
  invalidateFitsUsingObservations(orange, new Set(["A"]));
  expect(orange.scenario.runBindings?.[0]?.stale).toBe(true);
  expect(modelParameterPoint(orange)).toEqual(modelParameterPoint(fitted));
});

it("replays missing values in place rather than independently compressing paired columns", () => {
  const document = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n,20\n3,30"));
  document.scenario.valueSources = { A: { kind: "unassigned" } };
  // B is still an untouched imported column; both must use the same recorded row.
  const replay = setNodeValueChoice(document, "A", "data");
  const { provider } = createScenarioValueProvider(replay);
  const get = (id: string, row: number) => provider!({ nodeId: id, sampleIndex: row, values: {}, variable: document.graph.nodes.find(n => n.id === id)!.variable });
  expect(Number.isFinite(get("A", 1))).toBe(false);
  expect(get("B", 1)).toBe(20);
  expect(get("A", 2)).toBe(3);
});

it("reselecting Data preserves explicit resampling and legacy replay settings", () => {
  const document = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n2,20\n3,30"));
  expect(setNodeValueChoice(document, "A", "data")).toBe(document);
  const blockId = Object.keys(document.dgp.empiricalBlocks)[0]!;
  document.scenario.valueSources = { A: { kind: "resample_rows", blockId } };
  expect(setNodeValueChoice(document, "A", "data")).toBe(document);
});

it("switches saved joint sources together without discarding their fit, including after reload", () => {
  const imported = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n2,12\n3,9\n4,15\n5,13"));
  imported.graph.nodes.find(node => node.id === "A")!.label = "First reading";
  const datasetId = imported.data.attachments[0]!.datasetId;
  const data = distributionData(imported, datasetId, ["A", "B"]);
  const source = { id: "joint", label: "Readings", datasetId, datasetFingerprint: data.fingerprint,
    members: data.members, fit: fitDistribution(data.rows, "gaussian") };
  const dgp = activateDistributionSource(imported, source);
  const before = runGraphDocumentSimulation(dgp);
  const recorded = setNodeValueChoice(dgp, "B", "data");
  for (const id of ["A", "B"]) {
    expect(nodeValueChoice(recorded, id)).toMatchObject({ active: "data", members: ["A", "B"], memberLabels: ["First reading", "B"] });
  }
  expect(recorded.scenario.distributionSources).toEqual(dgp.scenario.distributionSources);
  expect(recorded.data).toEqual(dgp.data);
  const restored = setNodeValueChoice(JSON.parse(JSON.stringify(recorded)), "A", "dgp");
  for (const id of ["A", "B"]) {
    expect(nodeValueChoice(restored, id).active).toBe("dgp");
    expect(runGraphDocumentSimulation(restored).nodeStates[id]!.empirical.samples).toEqual(before.nodeStates[id]!.empirical.samples);
  }
  const partial = { ...source, id: "partial", members: source.members.slice(0, 1), fit: fitDistribution(data.rows.map(row => [row[0]!]), "normal") };
  expect(() => activateDistributionSource(recorded, partial)).toThrow("every member");
  const replacement = activateDistributionSource(recorded, { ...source, id: "replacement" });
  expect(Object.keys(replacement.scenario.distributionSources!)).toEqual(["replacement"]);
  const missing = structuredClone(recorded);
  missing.data.attachments = missing.data.attachments.filter(a => a.nodeId !== "A");
  expect(nodeValueChoice(missing, "B").dataIssue).toContain("First reading");
  expect(() => setNodeValueChoice({ ...missing, scenario: dgp.scenario }, "B", "data")).toThrow("First reading");
});
