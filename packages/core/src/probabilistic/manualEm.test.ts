import { expect, it } from "vitest";
import reference from "../data/faithful-em-reference.json";
import { faithfulEmDocument } from "../examples/faithfulEm";
import { nodeDistributionViews } from "../simulation/nodeDistributions";
import { hydrateModelDocument } from "../model/lifecycle";
import { setNodeValueChoice } from "../model/workingModel";
import { editManualEmParameter, inspectManualEm, stepManualEm } from "./manualEm";
import { specifyNormalMixtureGraph } from "./manualEm";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";
import { statisticalModelFromEquationDgp } from "./graphDocument";
import { replaceStatisticalFactorFamily } from "../model/statisticalModel";

const ids = ["Z", "eruptions"];
it("reproduces all 29 independent E/M iterations, including each row's memberships", () => {
  let document = faithfulEmDocument();
  const observations = structuredClone(document.data);
  for (const target of reference.iterations) {
    const state = inspectManualEm(document, ids);
    if (state.error !== null) throw new Error(state.error);
    expect(state.state.iteration).toBe(target.iteration);
    expect(state.state.logLikelihood).toBeCloseTo(target.logLikelihood, 9);
    for (let k = 0; k < 2; k++) {
      expect(state.point[state.spec.weightsId]![k]).toBeCloseTo(target.parameters[k]![0]!, 10);
      expect(state.point[state.spec.meansId]![k]).toBeCloseTo(target.parameters[k]![1]!, 10);
      expect(state.point[state.spec.scalesId]![k]).toBeCloseTo(target.parameters[k]![2]!, 10);
    }
    document = stepManualEm(document, ids, "expectation");
    const e = document.scenario.runBindings![0]!.em!.lastE!;
    e.weights.forEach((row, i) => row.forEach((value, k) => expect(value).toBeCloseTo(target.responsibilities[i]![k]!, 10)));
    e.masses.forEach((value, k) => expect(value).toBeCloseTo(target.masses[k]!, 9));
    expect(document.data).toEqual(observations);
    expect(document.scenario.valueSources!.eruptions!.kind).toBe("preserve_rows");
    if (target.iteration < 29) document = stepManualEm(document, ids, "maximization");
  }
  expect(document.scenario.runBindings![0]!.em!.converged).toBe(true);
  expect(nodeDistributionViews(document).eruptions!.model?.method).toBe("density");
});

it("persists phase and current point; source toggles do not change EM; edits invalidate pending E", () => {
  const initial = faithfulEmDocument();
  expect(() => stepManualEm(initial, ids, "maximization")).toThrow("E-step first");
  const e = stepManualEm(initial, ids, "expectation");
  const restored = hydrateModelDocument(JSON.parse(JSON.stringify(e)))!.document;
  const orange = setNodeValueChoice(restored, "eruptions", "dgp");
  const m = stepManualEm(orange, ids, "maximization");
  expect(m.scenario.runBindings![0]!.point!["mixture:means"]![0]).toBeCloseTo(2.328197586045, 10);
  const edited = editManualEmParameter(e, ids, "mixture:means", [2.5, 4]);
  expect(edited.scenario.runBindings![0]!.em!.lastE).toBeUndefined();
  expect(() => stepManualEm(edited, ids, "maximization")).toThrow("E-step first");
  const reset = stepManualEm(m, ids, "reset");
  expect(reset.scenario.runBindings![0]!.point).toEqual(initial.scenario.runBindings![0]!.point);
  expect(reset.data).toEqual(initial.data);
  expect(() => editManualEmParameter(m, ids, "mixture:sds", [0, 1])).toThrow("positive SDs");
});

it("respects fixed means and uses them in the variance update", () => {
  const initial = faithfulEmDocument();
  initial.dgp.statisticalModel!.parameters.find(p => p.id === "mixture:means")!.fixed = [2, 4.5];
  const e = stepManualEm(initial, ids, "expectation");
  const m = stepManualEm(e, ids, "maximization");
  expect(m.scenario.runBindings![0]!.point!["mixture:means"]).toEqual([2, 4.5]);
  const sigma = m.scenario.runBindings![0]!.point!["mixture:sds"]![0]!;
  expect(sigma ** 2).toBeCloseTo(.749067520854 ** 2 + (2.328197586045 - 2) ** 2, 10);
});

it("exposes an imported variable's existing mixture as actual editable factors", () => {
  const original = documentFromDataFrameV3(parseCsvToDataFrame("X\n1\n1.2\n1.5\n4\n4.5\n5"));
  original.dgp.statisticalModel = replaceStatisticalFactorFamily(statisticalModelFromEquationDgp(original, ["X"]), "X", "normal_mixture", { mean: 3, sd: 1 });
  const document = specifyNormalMixtureGraph(original, "X");
  const scope = document.scenario.runBindings![0]!.em!.nodeIds;
  const start = inspectManualEm(document, scope);
  if (start.error !== null) throw new Error(start.error);
  expect(start.point[start.spec.meansId]).toEqual([2, 4]);
  expect(start.point[start.spec.weightsId]).toEqual([.35, .65]);
  const next = stepManualEm(stepManualEm(document, scope, "expectation"), scope, "maximization");
  expect(next.data).toEqual(original.data);
  expect(next.scenario.runBindings![0]!.em!.iteration).toBe(1);
  next.graph.edges = next.graph.edges.filter(e => e.source !== start.spec.latentId);
  expect(inspectManualEm(next, scope).error).toContain("Restore the component");
});

it("discards pending memberships when observations change, including their missing-row positions", () => {
  const document = stepManualEm(faithfulEmDocument(), ids, "expectation");
  document.data.datasets["faithful-eruptions"]!.data!.rows[0]![0] = Number.NaN;
  const state = inspectManualEm(document, ids);
  if (state.error !== null) throw new Error(state.error);
  expect(state.state.phase).toBe("expectation");
  expect(state.state.lastE).toBeUndefined();
  expect(state.rowIndexes[0]).toBe(1);
  expect(() => stepManualEm(document, ids, "maximization")).toThrow("E-step first");
});
