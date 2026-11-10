import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  addReferenceDgp, applyModelFacetCommand, compileGraphInference, generateReferenceSample, modelFacetDocument,
  nodeDistributionViews, referenceGenerationIssue, replaceStatisticalFactorFamily, runInference, updateStatisticalParameter
} from "@nudagitty/core";
import type { ModelDocument, StatisticalModelIntent } from "@nudagitty/core";
import { builtInDatasetDocument } from "../data/builtInDataset";
import { applyFit } from "../inference/fitResults";
import { ModelComparisonEditor, specifyFacetModel } from "./ModelComparisonEditor";

function changeGenerator(document: ModelDocument, model: StatisticalModelIntent) {
  const result = applyModelFacetCommand(document, "dgp", { kind: "set_statistical_model", model });
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}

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
    focus={null} onFacet={() => {}} onCommit={() => {}} onFit={() => {}} />);
  expect(html).toContain("unspecified");
  expect(html).toContain('placeholder="?" value=""');
  expect(html).not.toContain("Estimate from data");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Generate observations<\/button>/);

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
