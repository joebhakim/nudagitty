import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  addReferenceDgp, applyModelFacetCommand, compileGraphInference, generateReferenceSample, modelFacetDocument,
  nodeDistributionViews, referenceGenerationIssue, replaceStatisticalFactorFamily, runInference, updateStatisticalParameter,
  documentFromDataFrameV3, parseCsvToDataFrame, setNodeValueChoice, activateDistributionSource, distributionData, fitDistribution
} from "@nudagitty/core";
import type { ModelDocument, StatisticalModelIntent } from "@nudagitty/core";
import { builtInDatasetDocument } from "../data/builtInDataset";
import { applyFit } from "../inference/fitResults";
import { GraphFactorEditor } from "../editing/StatisticalModelEditor";
import { ModelComparisonEditor, specifyFacetModel, connectModelParents } from "./ModelComparisonEditor";
import { DistributionSourcePanel } from "../sources/DistributionSourcePanel";

function changeGenerator(document: ModelDocument, model: StatisticalModelIntent) {
  const result = applyModelFacetCommand(document, "dgp", { kind: "set_statistical_model", model });
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}

it.each([
  { name: "severity", create: () => builtInDatasetDocument("severity-confounding"), labels: ["mild", "severe"], expected: [0.5, 0.5] },
  { name: "group", create: () => documentFromDataFrameV3(parseCsvToDataFrame("group\nred\nred\nblue\nblue\nblue\ngreen\ngreen\ngreen\ngreen\ngreen")),
    labels: ["red", "blue", "green"], expected: [0.2, 0.3, 0.5] }
])("specifies and fits $name category probabilities through the common editor without changing observations", ({ name, create, labels, expected }) => {
  const imported = create();
  const specified = specifyFacetModel(imported, "analyst", name);
  const factor = Object.values(specified.dgp.statisticalModel!.factors)[0]!;
  expect(factor.distribution.family).toBe("categorical");
  const request = compileGraphInference(specified, [name]);
  expect(request.model.parameters).toHaveLength(1);
  expect(request.model.parameters[0]).toMatchObject({ domain: { kind: "simplex" }, size: expected.length });
  expect(request.model.parameters[0]!.fixed).toBeUndefined();
  expect(request.model.parameters[0]!.prior).toBeUndefined();
  const response = runInference({ ...request, plan: { id: `categorical-${name}`, method: "mle", seed: 1 } });
  const estimates = response.run.point[request.model.parameters[0]!.id]!;
  expected.forEach((probability, index) => expect(estimates[index]).toBeCloseTo(probability, 5));
  const fitted = applyFit(specified, { id: response.run.id, modelTitle: specified.title, response });
  expect(fitted.data).toEqual(imported.data);
  expect(fitted.referenceDgp).toBeUndefined();
  const node = fitted.graph.nodes.find(n => n.id === name)!;
  expect(node.variable.categories).toEqual(labels);
  expect(nodeDistributionViews(fitted)[name]!.model?.method).toBe("mass");
  const html = renderToStaticMarkup(<GraphFactorEditor document={fitted} node={node} onChange={() => {}} />);
  expect(html).toContain("probabilities");
  expect(html).toContain("fitted");
  expect(html).not.toContain("Custom expression");
  expect(html).not.toContain("Normal");
  for (const label of labels) expect(html).toContain(`probabilities · ${label}`);
});

it("new generator values stay unspecified after fitting imported A and B, without replacing data or either fit", () => {
  let fitted = builtInDatasetDocument("two-thermometers");
  for (const id of ["thermometer_A", "thermometer_B"]) {
    fitted = specifyFacetModel(fitted, "analyst", id);
    const request = compileGraphInference(fitted, [id]);
    const response = runInference({ ...request, plan: { id: `generator-regression-${id}`, method: "mle", seed: 1 } });
    fitted = applyFit(fitted, { id: response.run.id, modelTitle: fitted.title, response });
  }
  const incomplete = specifyFacetModel(addReferenceDgp(fitted), "dgp", "thermometer_B");
  const model = incomplete.referenceDgp!.dgp.statisticalModel!;
  expect(model.parameters.every(p => p.fixed === undefined)).toBe(true);
  expect(referenceGenerationIssue(incomplete)).toContain("Specify all generator parameter values");
  expect(() => generateReferenceSample(incomplete, 160, 1)).toThrow("Specify all generator parameter values");
  expect(nodeDistributionViews(modelFacetDocument(incomplete, "dgp")).thermometer_B!.model).toBeNull();
  const html = renderToStaticMarkup(<ModelComparisonEditor document={incomplete} facet="dgp" selection={{ kind: "node", id: "thermometer_B" }}
    focus={null} onFacet={() => {}} onCommit={() => {}} />);
  expect(html).toContain("unspecified");
  expect(html).toContain('placeholder="?" value=""');
  expect(html).not.toContain("Estimate from data");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Generate new table<\/button>/);

  const factor = Object.values(model.factors)[0]!;
  if (factor.form?.kind !== "linear_response" || !factor.form.scaleParameterId) throw new Error("Expected a Normal model.");
  let supplied = updateStatisticalParameter(model, factor.form.interceptParameterId, { fixed: 20 });
  supplied = updateStatisticalParameter(supplied, factor.form.scaleParameterId, { fixed: 2 });
  const ready = changeGenerator(incomplete, supplied);
  expect(referenceGenerationIssue(ready)).toBeNull();
  const curve = nodeDistributionViews(modelFacetDocument(ready, "dgp")).thermometer_B!.model;
  expect(curve?.components).toEqual([{ weight: 1, mean: 20, variance: 4 }]);
  const sample = generateReferenceSample(ready, 160, 1);
  expect(sample.columns).toEqual(["thermometer_B"]);
  const mean = sample.rows.reduce((sum, row) => sum + row[0]!, 0) / sample.rows.length;
  expect(mean).toBeGreaterThan(18);
  expect(mean).toBeLessThan(22);
  const cleared = changeGenerator(ready, updateStatisticalParameter(supplied, factor.form.scaleParameterId, { fixed: undefined }));
  expect(referenceGenerationIssue(cleared)).toContain("Specify all generator parameter values");
  expect(nodeDistributionViews(modelFacetDocument(cleared, "dgp")).thermometer_B!.model).toBeNull();
  for (const document of [incomplete, ready, cleared]) {
    expect(document.data).toEqual(fitted.data);
    expect(document.dgp.statisticalModel).toEqual(fitted.dgp.statisticalModel);
    expect(document.scenario).toEqual(fitted.scenario);
  }
});

it("switching a generator to a mixture requires complete finite vectors, not its optimizer starts", () => {
  const document = specifyFacetModel(addReferenceDgp(builtInDatasetDocument("two-thermometers")), "dgp", "thermometer_B");
  let model = replaceStatisticalFactorFamily(document.referenceDgp!.dgp.statisticalModel!, "thermometer_B", "normal_mixture");
  expect(referenceGenerationIssue(changeGenerator(document, model))).toContain("Specify all generator parameter values");
  const form = Object.values(model.factors)[0]!.form;
  if (form?.kind !== "normal_mixture") throw new Error("Expected a mixture.");
  model = updateStatisticalParameter(model, form.weightParameterId, { fixed: 0.5 });
  model = updateStatisticalParameter(model, form.scalesParameterId, { fixed: [1, 2] });
  for (const values of [[18], [18, NaN], [18, 22]]) {
    const next = changeGenerator(document, updateStatisticalParameter(model, form.meansParameterId, { fixed: values }));
    if (values.length === 2 && values.every(Number.isFinite)) {
      expect(referenceGenerationIssue(next)).toBeNull();
      expect(generateReferenceSample(next, 5, 1).rows).toHaveLength(5);
    } else expect(() => generateReferenceSample(next, 5, 1)).toThrow("Specify all generator parameter values");
  }
});

it("node and edge editors show the same Data/DGP control without hiding the model", () => {
  let document = connectModelParents(builtInDatasetDocument("two-thermometers"), "analyst", "thermometer_B", ["thermometer_A"]);
  const request = compileGraphInference(document, ["thermometer_B"]);
  const response = runInference({ ...request, plan: { id: "source-controls", method: "mle", seed: 1 } });
  document = applyFit(document, { id: response.run.id, modelTitle: document.title, response });
  const edge = document.graph.edges.find(e => e.target === "thermometer_B")!;
  for (const choice of ["data", "dgp"] as const) {
    const selected = setNodeValueChoice(document, "thermometer_B", choice);
    for (const selection of [{ kind: "node", id: "thermometer_B" }, { kind: "edge", id: edge.id }] as const) {
      const html = renderToStaticMarkup(<ModelComparisonEditor document={selected} facet="analyst" selection={selection}
        focus={null} onFacet={() => {}} onCommit={() => {}} />);
      expect(html).toContain("Values supplied by");
      expect(html).toContain(`aria-label="thermometer_B: ${choice === "data" ? "Data" : "DGP"}" aria-pressed="true"`);
      expect(html).toContain("Normal");
      expect(html).toContain("Fitted");
    }
  }
});

it("the joint-source editor retains inactive distributions and names the variables that switch together", () => {
  const imported = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n2,12\n3,9\n4,15\n5,13"));
  const datasetId = imported.data.attachments[0]!.datasetId;
  const data = distributionData(imported, datasetId, ["A", "B"]);
  const dgp = activateDistributionSource(imported, { id: "joint", label: "Readings", datasetId, datasetFingerprint: data.fingerprint,
    members: data.members, fit: fitDistribution(data.rows, "gaussian") });
  const document = setNodeValueChoice(dgp, "A", "data");
  const html = renderToStaticMarkup(<DistributionSourcePanel document={document} selectedNodeIds={["A", "B"]}
    onCommit={() => {}} onClose={() => {}} onImport={() => {}} />);
  expect(html).toContain("DGP inactive");
  expect(html).toContain('aria-label="Readings: Data" aria-pressed="true"');
  expect(html).toContain("Switch together: <code>A</code><code>B</code>");
  expect(html).toContain("Refit this source");
});
