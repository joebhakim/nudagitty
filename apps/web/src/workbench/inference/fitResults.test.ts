import { expect, it } from "vitest";
import { compileGraphInference, exampleModelDocument, runInference, statisticalModelFromEquationDgp, documentFromDataFrameV3, parseCsvToDataFrame } from "@nudagitty/core";
import { applyFit, compileFitSelection, selectedFit } from "./fitResults";

it("applies a compatible fit and preserves the active model when a later result fails or uses stale inputs", () => {
  const document = exampleModelDocument("synthetic-cars")!;
  document.graph.edges = document.graph.edges.filter(edge => !(edge.source === "engine" && edge.target === "mpg"));
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["mpg"]);
  const compilation = compileGraphInference(document, ["mpg"]);
  const response = runInference({ ...compilation, plan: { id: "apply-fit", method: "mle", seed: 1 } });
  const result = { id: response.run.id, modelTitle: document.title, response };
  const active = applyFit(document, result);
  expect(active.data).toEqual(document.data);
  expect(active.scenario.valueSources?.mpg?.kind).toBe("fitted_model");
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
  expect(replaced.scenario.valueSources?.A?.kind).toBe("fitted_model");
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
