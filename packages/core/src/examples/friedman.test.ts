import { describe, expect, it } from "vitest";
import { friedmanDocument } from "./friedman";
import { copyReferenceModelForm } from "../model/copyModelForm";
import { applyModelFacetCommand, modelEdgeFacets, modelFacetDocument } from "../model/modelFacets";
import { updateStatisticalParameter } from "../model/statisticalModel";
import { hydrateModelDocument } from "../model/lifecycle";
import { bindInferenceRun, compileGraphInference } from "../probabilistic/graphDocument";
import { runInference } from "../probabilistic/inference";
import { evaluateExpression } from "../probabilistic/expression";
import { regenerateReferenceObservations, suppliedModelParameters } from "../simulation/referenceDgp";
import { generateReferenceSample } from "../simulation/referenceDgp";
import { modelPredictionComparison } from "../simulation/modelComparison";
import { describeDatasetAsset } from "../data/assets";

function fit(document: ReturnType<typeof friedmanDocument>) {
  const request = compileGraphInference(document, ["Y"]);
  const { run } = runInference({ ...request, plan: { id: "reference", method: "mle", seed: 1 } });
  return { request, run };
}

describe("Friedman model comparison", () => {
  it("implements the published function and matches independent NumPy OLS for both specifications", () => {
    const document = friedmanDocument();
    const generator = modelFacetDocument(document, "dgp"), distribution = generator.dgp.statisticalModel!.factors["factor:Y"]!.distribution;
    if (distribution.family !== "normal") throw new Error("Expected a Normal response.");
    const variables = { X1: .2, X2: .7, X3: .8, X4: .4, X5: .6, X6: .9 };
    expect(evaluateExpression(distribution.location, { variables, parameters: suppliedModelParameters(generator) }))
      .toBeCloseTo(10 * Math.sin(Math.PI * .2 * .7) + 20 * (.8 - .5) ** 2 + 10 * .4 + 5 * .6, 12);
    const linear = fit(document).run;
    // NumPy 2.5.4 linalg.lstsq, unweighted, intercept, no regularization; see docs/friedman-workshop.md.
    const linearIds = ["Y:intercept", "Y:X1", "Y:X2", "Y:X3", "Y:X4", "Y:X6", "Y:sd"];
    const linearExpected = [3.9924767584218706, 5.782512790010054, 6.259991427515028, -.9893371676339546, 9.717831609149481, -.2999310520053555, 3.108547996884021];
    linearIds.forEach((id, i) => expect(linear.point[id]![0]).toBeCloseTo(linearExpected[i]!, 9));
    expect(linear.diagnostics.converged).toBe(true);
    const repaired = copyReferenceModelForm(document, "Y");
    expect(repaired.data).toEqual(document.data);
    expect(repaired.referenceDgp).toEqual(document.referenceDgp);
    const correct = fit(repaired).run;
    const correctIds = ["Y:intercept", "Y:X1:X2", "Y:X3", "Y:X4", "Y:X5", "Y:sd"];
    const correctExpected = [-.16940357020464544, 10.010874357571698, 20.136686625420225, 10.182931730021455, 5.0672829371641175, .9806603642088217];
    correctIds.forEach((id, i) => expect(correct.point[id]![0]).toBeCloseTo(correctExpected[i]!, 9));
  });

  it("preserves observations and the other specification through edits, fitting, persistence and explicit regeneration", () => {
    const document = friedmanDocument();
    expect(modelEdgeFacets(document)["directed:X5->Y"]).toEqual({ dgp: true, analyst: false });
    expect(modelEdgeFacets(document)["directed:X6->Y"]).toEqual({ dgp: false, analyst: true });
    const { run, request } = fit(document);
    const bound = bindInferenceRun(document, run, request.selection, request.compatibilitySignature, "artifact:test");
    expect(bound.ok).toBe(true);
    const changed = applyModelFacetCommand(bound.document, "dgp", { kind: "set_statistical_model",
      model: updateStatisticalParameter(document.referenceDgp!.dgp.statisticalModel!, "Y:X4", { fixed: 30 }) });
    if (!changed.ok) throw new Error(changed.conflict.message);
    expect(changed.document.data).toEqual(document.data);
    expect(changed.document.dgp).toEqual(bound.document.dgp);
    expect(changed.document.scenario).toEqual(bound.document.scenario);
    const restored = hydrateModelDocument(JSON.parse(JSON.stringify(changed.document)))!.document;
    expect(restored.referenceDgp).toEqual(changed.document.referenceDgp);
    expect(restored.data).toEqual(changed.document.data);
    const regenerated = regenerateReferenceObservations(restored, 500, 1991);
    const before = Object.values(document.data.datasets)[0]!.data!, after = regenerated.data.datasets[regenerated.referenceDgp!.sample!.datasetId]!.data!;
    expect(after.rows[0]!.slice(0, 6)).toEqual(before.rows[0]!.slice(0, 6));
    expect(after.rows[0]![6]! - before.rows[0]![6]!).toBeCloseTo(20 * before.rows[0]![3]!, 10);
    expect(regenerated.scenario.runBindings?.[0]?.stale).toBe(true);
    expect(friedmanDocument().data).toEqual(document.data);
  });

  it("removes an interaction when one of its dependency arrows is deleted, without editing the other model", () => {
    const document = copyReferenceModelForm(friedmanDocument(), "Y");
    const result = applyModelFacetCommand(document, "analyst", { kind: "replace_graph", graph: {
      ...document.graph, edges: document.graph.edges.filter(e => e.source !== "X1")
    } });
    if (!result.ok) throw new Error(result.conflict.message);
    expect(result.document.dgp.statisticalModel!.factors["factor:Y"]!.jointTerms).toEqual([]);
    expect(result.document.referenceDgp).toEqual(document.referenceDgp);
  });

  it("scores the paired rows and invalidates a fit when an observed input is rebound", () => {
    const document = friedmanDocument();
    const { run, request } = fit(document);
    const bound = bindInferenceRun(document, run, request.selection, request.compatibilitySignature, "artifact:test").document;
    const comparison = modelPredictionComparison(bound, "Y");
    expect(comparison.rows).toBe(500);
    expect(comparison.models.analyst.rmse).toBeCloseTo(3.108547996884021, 10);
    expect(comparison.models.analyst.rSquared).toBeCloseTo(.5737731441021652, 10);
    const attachment = bound.data.attachments.find(a => a.nodeId === "X1")!;
    const descriptor = structuredClone(bound.data.datasets[attachment.datasetId]!);
    descriptor.data!.rows[0]![0] = .9;
    Object.assign(descriptor, describeDatasetAsset(descriptor.id, descriptor.data!));
    const result = applyModelFacetCommand(bound, "analyst", { kind: "attach_observed_data", dataset: descriptor, attachment, rebind: true });
    if (!result.ok) throw new Error(result.conflict.message);
    expect(result.document.scenario.runBindings?.[0]?.stale).toBe(true);
    expect(result.document.referenceDgp).toEqual(bound.referenceDgp);
    expect(modelPredictionComparison(result.document, "Y").models.analyst.stale).toBe(true);
    expect(result.document.scenario.runBindings?.[0]?.point).toEqual(bound.scenario.runBindings?.[0]?.point);
  });

  it("refuses unidentified coefficients, invalid generator parameters, and unsupported generator sources", () => {
    const singular = friedmanDocument();
    Object.values(singular.data.datasets)[0]!.data!.rows.forEach(row => { row[1] = row[0]!; });
    expect(() => fit(singular)).toThrow(/rank deficient/);
    const invalid = friedmanDocument();
    const factor = invalid.referenceDgp!.dgp.statisticalModel!.factors["factor:X1"]!;
    factor.distribution = { family: "uniform", lower: { kind: "constant", value: 2 }, upper: { kind: "constant", value: 1 } };
    expect(() => generateReferenceSample(invalid, 5, 1)).toThrow(/Invalid uniform/);
    const replay = friedmanDocument();
    replay.referenceDgp!.scenario.valueSources!.X1 = { kind: "preserve_rows", attachmentId: replay.data.attachments[0]!.id };
    expect(() => generateReferenceSample(replay, 5, 1)).toThrow(/row replay/);
    const missing = copyReferenceModelForm(friedmanDocument(), "Y");
    missing.dgp.statisticalModel!.factors["factor:Y"]!.conditionalOn = ["X3", "X4", "X5"];
    missing.dgp.statisticalModel!.factors["factor:Y"]!.jointTerms = [];
    expect(() => fit(missing)).toThrow(/specify contributions/);
  });
});
