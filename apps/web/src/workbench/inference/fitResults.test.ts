import { expect, it } from "vitest";
import { applyDgpCommand, compileGraphInference, exampleModelDocument, hydrateModelDocument, nodeDistributionViews, replaceStatisticalFactorFamily, runInference, setStatisticalFactorMarginal, statisticalModelFromEquationDgp, documentFromDataFrameV3, parseCsvToDataFrame } from "@nudagitty/core";
import { applyFit, compileFitSelection, selectedFit } from "./fitResults";
import { modelEdgeLabel, modelSummary } from "../modeling/modelSummary";
import { statisticalEdgeDisplays } from "../canvas/statisticalEdgeDisplay";

it("applies a compatible fit and preserves the active model when a later result fails or uses stale inputs", () => {
  const document = exampleModelDocument("synthetic-cars")!;
  document.graph.edges = document.graph.edges.filter(edge => !(edge.source === "engine" && edge.target === "mpg"));
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["mpg"]);
  const compilation = compileGraphInference(document, ["mpg"]);
  const response = runInference({ ...compilation, plan: { id: "apply-fit", method: "mle", seed: 1 } });
  const result = { id: response.run.id, modelTitle: document.title, response };
  const active = applyFit(document, result);
  expect(active.data).toEqual(document.data);
  expect(active.scenario.valueSources?.mpg?.kind).toBe("preserve_rows");
  const before = structuredClone(active);
  const failed = structuredClone(result);
  failed.response.run.diagnostics.converged = false;
  expect(() => applyFit(active, failed)).toThrow("did not converge");
  const changedModel = structuredClone(active);
  changedModel.dgp.statisticalModel!.parameters[0]!.fixed = 0;
  const modelBefore = structuredClone(changedModel);
  expect(() => applyFit(changedModel, result)).toThrow("model or data changed");
  expect(changedModel).toEqual(modelBefore);
  const changedData = structuredClone(active);
  changedData.data.datasets[compilation.model.defaultDatasetId!]!.data!.rows[0]![0]! += 1;
  const dataBefore = structuredClone(changedData);
  expect(() => applyFit(changedData, result)).toThrow("model or data changed");
  expect(changedData).toEqual(dataBefore);
  expect(active).toEqual(before);
});


it("a partial refit retires the whole overlapping run while preserving the other specification and data", () => {
  const document = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,2\n2,4\n3,3\n4,5\n5,4"));
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["A", "B"]);
  const joint = compileGraphInference(document, ["A", "B"]);
  const response = runInference({ ...joint, plan: { id: "joint", method: "mle", seed: 1 } });
  const active = applyFit(document, { id: response.run.id, modelTitle: document.title, response });
  const part = compileGraphInference(active, ["A"]);
  const next = runInference({ ...part, plan: { id: "partial", method: "mle", seed: 1 } });
  const replaced = applyFit(active, { id: next.run.id, modelTitle: document.title, response: next });
  expect(replaced.scenario.runBindings?.map(binding => binding.runId)).toEqual([next.run.id]);
  expect(replaced.scenario.valueSources?.A?.kind).toBe("preserve_rows");
  expect(replaced.scenario.valueSources?.B?.kind).toBe("preserve_rows");
  expect(replaced.dgp).toEqual(active.dgp);
  expect(replaced.data).toEqual(active.data);
  expect(active.scenario.runBindings).toHaveLength(1);
  const runs = [{ id: next.run.id, modelTitle: document.title, response: next }, { id: response.run.id, modelTitle: document.title, response }];
  expect(selectedFit(runs, "A", active)?.id).toBe(response.run.id);
});


it("independent fits retain each variable's available observations instead of listwise deleting across selections", () => {
  const document = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,2\n2,\n3,4\n,5"));
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["A", "B"]);
  const parts = compileFitSelection(document, ["A", "B"], "mle");
  expect(parts.map(p => [p.selection.nodeIds, p.selection.includedRows])).toEqual([[["A"], 3], [["B"], 3]]);
});

it("fits a marginal beside an unspecified latent without deleting the graph or parent choices", () => {
  const original = exampleModelDocument("two-thermometers")!;
  original.dgp.statisticalModel = statisticalModelFromEquationDgp(original, ["thermometer_A"]);
  const model = original.dgp.statisticalModel;
  expect(() => compileGraphInference(original, ["thermometer_A"])).toThrow("temperature: distribution missing");
  const edited = applyDgpCommand(original, { kind: "set_statistical_model", model: setStatisticalFactorMarginal(model, "thermometer_A", true) });
  if (!edited.ok) throw new Error(edited.conflict.message);
  const compilation = compileGraphInference(edited.document, ["thermometer_A"]);
  expect(compilation.model.variables.map(v => v.id)).toEqual(["thermometer_A"]);
  expect(compilation.model.parameters).toHaveLength(2);
  const response = runInference({ ...compilation, plan: { id: "connected-marginal", method: "mle", seed: 1 } });
  const active = applyFit(edited.document, { id: response.run.id, modelTitle: original.title, response });
  const data = compilation.data[compilation.model.defaultDatasetId!]!;
  const column = data.columns.indexOf("thermometer_A"), values = data.rows.map(row => row[column]!);
  const mean = values.reduce((sum, x) => sum + x, 0) / values.length;
  const sd = Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / values.length);
  expect(response.run.point["sem:thermometer_A:intercept"]![0]).toBeCloseTo(mean, 6);
  expect(response.run.point["sem:thermometer_A:sd"]![0]).toBeCloseTo(sd, 6);
  expect(active.graph).toEqual(original.graph);
  expect(active.data).toEqual(original.data);
  expect(active.dgp.statisticalModel!.relations).toEqual(model.relations);
  expect(active.dgp.statisticalModel!.parameters).toEqual(model.parameters);
  const edge = active.graph.edges.find(edge => edge.target === "thermometer_A")!.id;
  expect(modelSummary(active, "thermometer_A")!.terms).toEqual([]);
  expect(modelEdgeLabel(active, edge)).toBe("not used");
  expect(statisticalEdgeDisplays(active, {})[edge]!.value).toBe("not used");
  const density = nodeDistributionViews(active).thermometer_A!.model!;
  expect(density.method).toBe("density");
  expect(density.components[0]!.mean).toBeCloseTo(mean, 6);
  expect(density.components[0]!.variance).toBeCloseTo(sd ** 2, 6);
  const reloaded = hydrateModelDocument(JSON.parse(JSON.stringify(active)))!.document;
  expect(compileGraphInference(reloaded, ["thermometer_A"]).model.variables).toEqual(compilation.model.variables);
  expect(setStatisticalFactorMarginal(reloaded.dgp.statisticalModel!, "thermometer_A", false)).toEqual(model);
  const mixture = replaceStatisticalFactorFamily(active.dgp.statisticalModel!, "thermometer_A", "normal_mixture");
  expect(mixture.factors["factor:thermometer_A"]!.conditionalOn).toEqual([]);
  expect(mixture.relations).toEqual(model.relations);
  expect(() => setStatisticalFactorMarginal(mixture, "thermometer_A", false)).toThrow("supports parent contributions");
});
