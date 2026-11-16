import { describe, expect, it } from "vitest";
import { addNode, createNode, updateNode } from "../graph/index";
import { thermometersComparisonDocument } from "../examples/twoThermometers";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";
import { hydrateModelDocument } from "./lifecycle";
import { addReferenceDgp, applyModelFacetCommand, modelNodeFacets, recordedGeneratorDocument, referenceDgpSignature, setModelNodeMembership } from "./modelFacets";
import { generateReferenceSample, referenceGenerationScope, referenceGenerationIssue, generatorFromModel, regenerateReferenceObservations, useObservationDataset } from "../simulation/referenceDgp";
import { bindInferenceRun, compileGraphInference } from "../probabilistic/graphDocument";
import { runInference } from "../probabilistic/inference";
import { observedAnalysisSample } from "../analysis/observedSample";
import { setStatisticalFactorMarginal } from "./statisticalModel";

describe("observations and independent model membership", () => {
  it("records only selected outputs, simulates their ancestors, and leaves unrelated specifications intact", () => {
    const original = thermometersComparisonDocument();
    // An incomplete, unselected sibling must not block this sample.
    delete original.referenceDgp!.dgp.statisticalModel!.parameters.find(p => p.id === "sem:thermometer_A:sd")!.fixed;
    const before = structuredClone(original);
    expect(referenceGenerationIssue(original, ["thermometer_B"])).toBeNull();
    expect(referenceGenerationScope(original, ["thermometer_B"])).toEqual({ recordIds: ["thermometer_B"], requiredIds: ["thermometer_B", "temperature"] });
    expect(referenceGenerationIssue(original, ["temperature"])).toContain("Select observed");
    const sampled = regenerateReferenceObservations(original, 17, 9, ["thermometer_B"]);
    const recorded = sampled.data.datasets[sampled.referenceDgp!.sample!.datasetId]!.data!;
    expect(recorded.columns).toEqual(["thermometer_B"]);
    expect(recorded.rows).toHaveLength(17);
    expect(() => compileGraphInference(sampled, ["temperature", "thermometer_A", "thermometer_B"])).toThrow("multiple datasets");
    expect(() => compileGraphInference(sampled, ["temperature", "thermometer_A", "thermometer_B"])).toThrow("select the inputs and outputs together in Generator");
    expect(sampled.data.attachments.find(a => a.nodeId === "thermometer_A")!.datasetId).toBe(original.data.attachments.find(a => a.nodeId === "thermometer_A")!.datasetId);
    expect(sampled.dgp).toEqual(original.dgp);
    expect(sampled.referenceDgp!.dgp).toEqual(original.referenceDgp!.dgp);
    expect(original).toEqual(before);
    const marginal = applyModelFacetCommand(original, "dgp", { kind: "set_statistical_model",
      model: setStatisticalFactorMarginal(original.referenceDgp!.dgp.statisticalModel!, "thermometer_B", true) });
    if (!marginal.ok) throw new Error(marginal.conflict.message);
    expect(referenceGenerationScope(marginal.document, ["thermometer_B"]).requiredIds).toEqual(["thermometer_B"]);
    expect(generateReferenceSample(marginal.document, 17, 9, ["thermometer_B"]).rows).toHaveLength(17);
    expect(marginal.document.dgp).toEqual(original.dgp);
    expect(marginal.document.data).toEqual(original.data);
    expect(marginal.document.referenceDgp!.graph).toEqual(original.referenceDgp!.graph);
  });

  it("imports only observations; an analyst latent and a supplied generator are independent", () => {
    const original = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,2\n2,4\n3,6"));
    expect(modelNodeFacets(original).A).toEqual({ observed: true, analyst: false, dgp: false });
    const supplied = addReferenceDgp(original);
    expect(supplied.referenceDgp?.sample).toBeUndefined();
    expect(recordedGeneratorDocument(supplied, "A")).toBeNull();
    expect(supplied.referenceDgp?.graph.nodes).toEqual([]);
    const result = applyModelFacetCommand(supplied, "analyst", { kind: "replace_graph", graph: addNode(supplied.graph, createNode("V", { x: 0, y: 0 }, { latent: true })) });
    if (!result.ok) throw new Error(result.conflict.message);
    expect(result.document.data).toEqual(original.data);
    expect(result.document.referenceDgp).toEqual(supplied.referenceDgp);
    expect(modelNodeFacets(result.document).V).toEqual({ observed: false, analyst: true, dgp: false });
    expect(result.document.scenario.valueSources?.V).toEqual({ kind: "unassigned" });
    expect(Object.values(result.document.dgp.statisticalModel!.factors)).toEqual([]);
    expect(() => compileGraphInference(result.document, ["V"])).toThrow();
  });

  it("adding and removing members never changes the other specification or recorded rows", () => {
    const original = thermometersComparisonDocument();
    const result = applyModelFacetCommand(original, "analyst", { kind: "replace_graph", graph: addNode(original.graph, createNode("V", { x: 0, y: 0 }, { latent: true })) });
    if (!result.ok) throw new Error(result.conflict.message);
    expect(generateReferenceSample(result.document, 160, 20261030)).toEqual(generateReferenceSample(original, 160, 20261030));
    const noAnalystA = setModelNodeMembership(result.document, "analyst", "thermometer_A", false);
    expect(noAnalystA.data).toEqual(original.data);
    expect(noAnalystA.referenceDgp).toEqual(original.referenceDgp);
    expect(noAnalystA.graph.nodes.some(n => n.id === "thermometer_A")).toBe(true);
    expect(modelNodeFacets(noAnalystA).thermometer_A).toEqual({ dgp: true, analyst: false, observed: true });
    const noGeneratorB = setModelNodeMembership(original, "dgp", "thermometer_B", false);
    expect(noGeneratorB.data).toEqual(original.data);
    expect(noGeneratorB.dgp).toEqual(original.dgp);
    const latentChange = applyModelFacetCommand(original, "analyst", { kind: "replace_graph", graph: updateNode(original.graph, "thermometer_A", { roles: { ...original.graph.nodes.find(n => n.id === "thermometer_A")!.roles, latent: true } }) });
    if (!latentChange.ok) throw new Error(latentChange.conflict.message);
    expect(generateReferenceSample(latentChange.document, 10, 7)).toEqual(generateReferenceSample(original, 10, 7));

    expect(modelNodeFacets(noGeneratorB).thermometer_B).toEqual({ dgp: false, analyst: true, observed: true });
    const restored = hydrateModelDocument(JSON.parse(JSON.stringify(noAnalystA)))!.document;
    expect(restored.analystNodeIds).toEqual(noAnalystA.analystNodeIds);
    expect(restored.referenceDgp).toEqual(noAnalystA.referenceDgp);
  });

  it("copies fitted values into a generator independently of its training table", () => {
    const document = thermometersComparisonDocument();
    const request = compileGraphInference(document, ["temperature", "thermometer_A", "thermometer_B"]);
    const { run } = runInference({ ...request, plan: { id: "generator-copy", method: "mle", seed: 1 } });
    const bound = bindInferenceRun(document, run, request.selection, request.compatibilitySignature, "artifact:generator-copy");
    if (!bound.ok) throw new Error(bound.conflict ?? "Could not bind the fit.");
    const supplied = { ...bound.document, referenceDgp: generatorFromModel(bound.document) };
    expect(supplied.referenceDgp.dgp.statisticalModel!.parameters.every(p => p.fixed !== undefined)).toBe(true);
    const sampled = regenerateReferenceObservations(supplied, 20, 5);
    const again = regenerateReferenceObservations(sampled, 20, 5);
    expect(again.data.datasets[again.referenceDgp!.sample!.datasetId]!.data!.rows)
      .toEqual(sampled.data.datasets[sampled.referenceDgp!.sample!.datasetId]!.data!.rows);
  });

  it("generation saves provenance and old tables; plots and fits use the same chosen rows", () => {
    const original = thermometersComparisonDocument();
    const oldId = original.data.attachments[0]!.datasetId;
    const sampled = regenerateReferenceObservations(original, 37, 123);
    const newId = sampled.referenceDgp!.sample!.datasetId;
    expect(sampled.data.datasets[oldId]).toEqual(original.data.datasets[oldId]);
    expect(sampled.data.datasets[newId]!.generatedFrom?.signature).toBe(referenceDgpSignature(original.referenceDgp!));
    expect(sampled.data.datasets[newId]!.generatedFrom?.generator.dgp).toEqual(original.referenceDgp!.dgp);
    expect(compileGraphInference(sampled, ["temperature", "thermometer_A", "thermometer_B"]).selection.includedRows).toBe(37);
    expect(observedAnalysisSample(sampled, ["thermometer_A", "thermometer_B"])!.conditioning.totalSamples).toBe(37);
    const edited = structuredClone(sampled);
    edited.referenceDgp!.dgp.statisticalModel!.parameters[0]!.fixed = 999;
    expect(recordedGeneratorDocument(edited, "thermometer_A")!.dgp).toEqual(original.referenceDgp!.dgp);
    const restored = hydrateModelDocument(JSON.parse(JSON.stringify(edited)))!.document;
    expect(recordedGeneratorDocument(restored, "thermometer_A")!.dgp).toEqual(original.referenceDgp!.dgp);
    const selected = useObservationDataset(sampled, oldId);
    expect(compileGraphInference(selected, ["temperature", "thermometer_A", "thermometer_B"]).selection.includedRows).toBe(160);
    expect(observedAnalysisSample(selected, ["thermometer_A", "thermometer_B"])!.nodeStates.thermometer_A!.empirical.samples)
      .toEqual(original.data.datasets[oldId]!.data!.rows.map(row => row[0]));
    const noData = structuredClone(original);
    noData.data = { attachments: [], datasets: {}, derivations: [] };
    expect(() => compileGraphInference(noData, ["temperature", "thermometer_A", "thermometer_B"])).toThrow();
  });
});
