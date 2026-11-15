import { expect, it } from "vitest";
import {
  addEdge, applyModelFacetCommand, compileGraphInference, documentFromDataFrameV3, hydrateModelDocument,
  nodeDistributionViews, parseCsvToDataFrame, runInference, setStatisticalParameterFunction,
  updateStatisticalParameter, replaceStatisticalFactorFamily, setStatisticalFactorIntercept,
  setStatisticalFactorMarginal, exampleModelDocument, gaussianMeasurementLikelihood
} from "@nudagitty/core";
import type { ModelDocument } from "@nudagitty/core";
import { applyFit } from "../inference/fitResults";
import { connectModelParents, specifyFacetModel } from "./ModelComparisonEditor";
import { modelSummary } from "./modelSummary";

function fit(document: ModelDocument) {
  const compiled = compileGraphInference(document, ["Y"]);
  const response = runInference({ ...compiled, plan: { id: "compact-reference", method: "mle", seed: 7, optimization: { starts: 2, maxIterations: 1500 } } });
  expect(response.run.status).toBe("completed");
  expect(response.run.diagnostics.converged).not.toBe(false);
  return applyFit(document, { id: response.run.id, modelTitle: document.title, response });
}

it("omitting the intercept fits regression through the origin, survives reload and restores its saved specification", () => {
  const imported = documentFromDataFrameV3(parseCsvToDataFrame("X,Y\n1,2\n2,5\n3,5\n4,8"));
  const specified = connectModelParents(imported, "analyst", "Y", ["X"]);
  const before = specified.dgp.statisticalModel!;
  const omitted = setStatisticalFactorIntercept(before, "Y", false);
  const factor = Object.values(omitted.factors)[0]!;
  if (factor.form?.kind !== "linear_response") throw Error("Missing response");
  const edited = applyModelFacetCommand(specified, "analyst", { kind: "set_statistical_model", model: omitted });
  if (!edited.ok) throw Error(edited.conflict.message);
  expect(compileGraphInference(edited.document, ["Y"]).model.parameters.map(p => p.id)).not.toContain(factor.form.interceptParameterId);
  const fitted = fit(edited.document), point = fitted.scenario.runBindings![0]!.point!;
  expect(Object.keys(point)).not.toContain(factor.form.interceptParameterId);
  expect(point[omitted.relations!["directed:X->Y"]!.coefficientParameterIds[0]!]![0]).toBeCloseTo(59 / 30, 9);
  expect(point[factor.form.scaleParameterId!]![0]).toBeCloseTo(Math.sqrt(59 / 120), 9);
  expect(modelSummary(fitted, "Y")!.intercept).toBeNull();
  const restored = hydrateModelDocument(JSON.parse(JSON.stringify(fitted)))!.document;
  expect(restored.dgp.statisticalModel).toEqual(omitted);
  expect(restored.data).toEqual(imported.data);
  expect(setStatisticalFactorIntercept(omitted, "Y", true)).toEqual(before);
  const marginal = Object.values(setStatisticalFactorMarginal(omitted, "Y", true).factors)[0]!.distribution;
  if (marginal.family !== "normal") throw Error("Missing Normal");
  expect(marginal.location).toEqual({ kind: "constant", value: 0 });
  const changedFamily = Object.values(replaceStatisticalFactorFamily(omitted, "Y", "student_t").factors)[0]!.form;
  expect(changedFamily?.kind === "linear_response" && changedFamily.omitIntercept).toBe(true);

  const measurement = exampleModelDocument("two-thermometers-comparison")!;
  measurement.dgp.statisticalModel = setStatisticalFactorIntercept(setStatisticalFactorIntercept(measurement.dgp.statisticalModel!, "thermometer_A", false), "thermometer_B", false);
  const joint = compileGraphInference(measurement, ["temperature", "thermometer_A", "thermometer_B"]);
  expect(gaussianMeasurementLikelihood(joint.model, joint.data)).not.toBeNull();
});

it("a canvas arrow and batch picker create the same unfitted law; fitting recovers independent OLS coefficients", () => {
  const rows = Array.from({ length: 16 }, (_, i) => { const x = i % 4, z = Math.floor(i / 4); return [x, z, 1 + 2 * x + 3 * z + (i % 2 ? 1 : -1) * (z % 2 ? 1 : -1)]; });
  const imported = documentFromDataFrameV3(parseCsvToDataFrame("X,Z,Y\n" + rows.map(r => r.join(",")).join("\n")));
  const connected = applyModelFacetCommand(imported, "analyst", { kind: "replace_graph", graph: addEdge(addEdge(imported.graph, "X", "Y"), "Z", "Y") });
  if (!connected.ok) throw Error(connected.conflict.message);
  const picked = connectModelParents(imported, "analyst", "Y", ["X", "Z"]);
  expect(picked.dgp.statisticalModel).toEqual(connected.document.dgp.statisticalModel);
  expect(Object.values(picked.dgp.statisticalModel!.factors)).toHaveLength(1);
  expect(picked.dgp.statisticalModel!.parameters.every(p => p.fixed === undefined && p.prior === undefined)).toBe(true);
  const fitted = fit(picked), point = fitted.scenario.runBindings![0]!.point!;
  const factor = Object.values(fitted.dgp.statisticalModel!.factors)[0]!;
  if (factor.form?.kind !== "linear_response") throw Error("Missing response form");
  expect(point[factor.form.interceptParameterId]![0]).toBeCloseTo(1, 9);
  expect(point[factor.form.scaleParameterId!]![0]).toBeCloseTo(1, 9);
  for (const relation of Object.values(fitted.dgp.statisticalModel!.relations!)) expect(point[relation.coefficientParameterIds[0]!]![0]).toBeCloseTo(relation.sourceNodeId === "X" ? 2 : 3, 9);
  expect(fitted.data).toEqual(imported.data);
  expect(() => connectModelParents(picked, "analyst", "X", ["Y"])).toThrow("cycle");
});

it("declared categorical parents use K−1 indicators and recover group means without ordinal coding", () => {
  const imported = documentFromDataFrameV3(parseCsvToDataFrame("group,Y\nred,0.5\nred,1.5\nblue,2.5\nblue,3.5\ngreen,5.5\ngreen,6.5"));
  const specified = connectModelParents(imported, "analyst", "Y", ["group"]);
  const relation = Object.values(specified.dgp.statisticalModel!.relations!)[0]!;
  expect(relation.basis).toEqual({ kind: "indicator", center: 0, levels: [1, 2] });
  const fitted = fit(specified), point = fitted.scenario.runBindings![0]!.point!;
  expect(relation.coefficientParameterIds.map(id => point[id]![0])).toEqual(expect.arrayContaining([expect.closeTo(2, 9), expect.closeTo(5, 9)]));
  expect(fitted.data).toEqual(imported.data);
});

it("scale-only parents fit the actual heteroskedastic likelihood, survive reload and disappear with their edge", () => {
  const rows = Array.from({ length: 40 }, (_, i) => `${i < 20 ? 0 : 1},${(i % 2 ? 1 : -1) * (i < 20 ? 1 : 2)}`);
  const imported = documentFromDataFrameV3(parseCsvToDataFrame("X,Y\n" + rows.join("\n")));
  let specified = connectModelParents(specifyFacetModel(imported, "analyst", "Y", "normal"), "analyst", "Y", ["X"], "scale_predictor");
  let model = setStatisticalParameterFunction(specified.dgp.statisticalModel!, "Y", "scale", "exp");
  const factor = Object.values(model.factors)[0]!;
  if (factor.form?.kind !== "linear_response") throw Error("Missing response");
  model = updateStatisticalParameter(model, factor.form.scaleParameterId!, { initial: 0.2 });
  const changed = applyModelFacetCommand(specified, "analyst", { kind: "set_statistical_model", model });
  if (!changed.ok) throw Error(changed.conflict.message);
  specified = changed.document;
  expect(Object.keys(model.relations!)).toHaveLength(0);
  expect(factor.scaleRelations).toHaveLength(1);
  const asserted = applyModelFacetCommand(specified, "analyst", { kind: "set_relation_semantics", edgeId: factor.scaleRelations![0]!.edgeId, statistical: true, causal: true });
  if (!asserted.ok) throw Error(asserted.conflict.message);
  specified = asserted.document;
  expect(Object.keys(specified.dgp.statisticalModel!.relations!)).toHaveLength(0);
  const fitted = fit(specified), point = fitted.scenario.runBindings![0]!.point!;
  expect(point[factor.form.interceptParameterId]![0]).toBeCloseTo(0, 3);
  expect(point[factor.form.scaleParameterId!]![0]).toBeCloseTo(0, 3);
  expect(point[factor.scaleRelations![0]!.coefficientParameterIds[0]!]![0]).toBeCloseTo(Math.log(2), 3);
  expect(nodeDistributionViews(fitted).Y!.model?.density?.inputs).toHaveLength(40);
  expect(nodeDistributionViews(fitted).Y!.model?.moments?.variance).toBeCloseTo(2.5, 3);
  const restored = hydrateModelDocument(JSON.parse(JSON.stringify(fitted)))!.document;
  expect(restored.dgp.statisticalModel).toEqual(fitted.dgp.statisticalModel);
  const removed = applyModelFacetCommand(restored, "analyst", { kind: "replace_graph", graph: { ...restored.graph, edges: [] } });
  if (!removed.ok) throw Error(removed.conflict.message);
  expect(Object.values(removed.document.dgp.statisticalModel!.factors)[0]!.scaleRelations).toHaveLength(0);
  expect(removed.document.scenario.runBindings).toHaveLength(0);
  expect(removed.document.data).toEqual(imported.data);
  // A family with no scale must not leave a stale exp wrapper on a newly created scale.
  const poisson = replaceStatisticalFactorFamily(removed.document.dgp.statisticalModel!, "Y", "poisson_log");
  const normal = replaceStatisticalFactorFamily(poisson, "Y", "normal");
  const resetForm = Object.values(normal.factors)[0]!.form;
  if (resetForm?.kind !== "linear_response") throw Error("Missing response");
  expect(resetForm.scaleTransform).toBeUndefined();
  expect(normal.parameters.find(p => p.id === resetForm.scaleParameterId)?.domain.kind).toBe("positive");
});
