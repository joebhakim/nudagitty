import { expect, it } from "vitest";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";
import { bindInferenceRun, compileGraphInference, statisticalModelFromEquationDgp } from "../probabilistic/graphDocument";
import { runInference } from "../probabilistic/inference";
import { nodeDistributionViews } from "../simulation/nodeDistributions";
import { createScenarioValueProvider } from "../simulation/scenarioSources";
import { invalidateFitsUsingObservations } from "./commands";
import { modelParameterPoint, setNodeValueChoice } from "./workingModel";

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
  invalidateFitsUsingObservations(orange, new Set(["A"]));
  expect(orange.scenario.runBindings?.[0]?.stale).toBe(true);
  expect(modelParameterPoint(orange)).toEqual(modelParameterPoint(fitted));
});

it("replays missing values in place rather than independently compressing paired columns", () => {
  const document = documentFromDataFrameV3(parseCsvToDataFrame("A,B\n1,10\n,20\n3,30"));
  // B is still an untouched imported column; both must use the same recorded row.
  const replay = setNodeValueChoice(document, "A", "data");
  const { provider } = createScenarioValueProvider(replay);
  const get = (id: string, row: number) => provider!({ nodeId: id, sampleIndex: row, values: {}, variable: document.graph.nodes.find(n => n.id === id)!.variable });
  expect(Number.isFinite(get("A", 1))).toBe(false);
  expect(get("B", 1)).toBe(20);
  expect(get("A", 2)).toBe(3);
});
