import { describe, expect, it } from "vitest";
import { thermometersComparisonDocument, thermometersDocument } from "../examples/twoThermometers";
import { documentFromDataFrameV3 } from "../data/import";
import { THERMOMETERS_DATASET, THERMOMETERS_ROWS, THERMOMETERS_SEED } from "../data/two-thermometers";
import { addEdge, addNode, createNode } from "../graph/index";
import { applyDgpCommand } from "../model/commands";
import { gaussianMeasurementLikelihood } from "./gaussianMeasurement";
import { bindInferenceRun, compileGraphInference, createInferenceRunArtifact, statisticalModelFromEquationDgp } from "./graphDocument";
import { runInference } from "./inference";
import { calibratedMeasurementModel, measurementModelCandidate } from "./measurementModel";
import { generateReferenceSample } from "../simulation/referenceDgp";

function setup(original = thermometersDocument()) {
  const result = applyDgpCommand(original, { kind: "set_statistical_model",
    model: Object.keys(original.dgp.statisticalModel!.factors).length ? original.dgp.statisticalModel! : calibratedMeasurementModel(original) });
  if (!result.ok) throw new Error(result.conflict.message);
  const document = result.document;
  return { original, document, ...compileGraphInference(document, ["temperature", "thermometer_A", "thermometer_B"]) };
}

describe("calibrated Gaussian measurement model", () => {
  it("keeps latent fitting scope explicit and refuses disconnected or data-free selections", () => {
    const { document } = setup();
    expect(() => compileGraphInference(document, [])).toThrow("Select variables");
    expect(() => compileGraphInference(document, ["thermometer_A"])).toThrow("select this latent");
    expect(() => compileGraphInference(document, ["temperature"])).toThrow("Select observed variables");
    const paired = compileGraphInference(document, ["temperature", "thermometer_A", "thermometer_B"]);
    expect(paired.selection.nodeIds).toEqual(["temperature", "thermometer_A", "thermometer_B"]);
    const fixed = structuredClone(document);
    fixed.dgp.statisticalModel!.parameters.forEach(p => { if (p.id.startsWith("sem:temperature:")) p.fixed = p.initial; });
    expect(compileGraphInference(fixed, ["thermometer_A"]).selection.nodeIds).toEqual(["thermometer_A"]);
  });

  it("keeps comparison observations identical and generator truth separate from the unfitted analyst model", () => {
    const document = thermometersComparisonDocument();
    expect(Object.values(document.data.datasets).map(d => d.data)).toEqual(Object.values(thermometersDocument().data.datasets).map(d => d.data));
    expect(document.data.attachments).toEqual(thermometersDocument().data.attachments);
    expect(document.data.attachments.map(a => a.nodeId)).toEqual(["thermometer_A", "thermometer_B"]);
    expect(document.scenario.valueSources?.temperature).toEqual({ kind: "unassigned" });
    expect(document.scenario.runBindings).toEqual([]);
    expect(document.dgp.statisticalModel!.parameters.filter(p => p.fixed === undefined)).toHaveLength(4);
    expect(document.referenceDgp!.dgp.statisticalModel!.parameters.every(p => p.fixed !== undefined)).toBe(true);
    const regenerated = generateReferenceSample(document, THERMOMETERS_ROWS, THERMOMETERS_SEED);
    expect(regenerated.columns).toEqual(THERMOMETERS_DATASET.columns);
    expect(regenerated.rows).toEqual(THERMOMETERS_DATASET.rows);
    const referenceNoise = document.referenceDgp!.dgp.statisticalModel!.parameters.find(p => p.id === "sem:thermometer_A:sd")!;
    referenceNoise.fixed = 3;
    expect(document.dgp.statisticalModel!.parameters.find(p => p.id === referenceNoise.id)!.fixed).toBeUndefined();
    expect(Object.values(document.data.datasets).map(d => d.data)).toEqual(Object.values(thermometersDocument().data.datasets).map(d => d.data));
    expect(document.data.attachments).toEqual(thermometersDocument().data.attachments);
  });

  it("recognizes the same model built from an imported table and pairs complete rows", () => {
    const table = THERMOMETERS_DATASET;
    const imported = documentFromDataFrameV3({ nRows: table.rows.length,
      columns: ["reading_one", "reading_two"].map((name, j) => ({ name, type: "continuous", values: table.rows.map(r => r[j]!), missing: table.rows.map((_, i) => j === 0 && i === 2) })) });
    let graph = addNode(imported.graph, createNode("shared", { x: 0, y: 0 }, { latent: true }));
    graph = addEdge(addEdge(graph, "shared", "reading_one", "directed"), "shared", "reading_two", "directed");
    const added = applyDgpCommand(imported, { kind: "replace_graph", graph });
    if (!added.ok) throw new Error(added.conflict.message);
    expect(added.document.scenario.valueSources?.shared).toEqual({ kind: "unassigned" });
    expect(measurementModelCandidate(added.document)?.rows).toHaveLength(159);
    const specified = applyDgpCommand(added.document, { kind: "set_statistical_model", model: calibratedMeasurementModel(added.document) });
    if (!specified.ok) throw new Error(specified.conflict.message);
    const compiled = compileGraphInference(specified.document, ["shared", "reading_one", "reading_two"]);
    expect(compiled.selection.excludedRows).toBe(1);
    expect(gaussianMeasurementLikelihood(compiled.model, compiled.data)).not.toBeNull();
    expect(Object.values(compiled.data)[0]!.rows[2]).toEqual(table.rows[3]);
    expect(specified.document.data).toEqual(imported.data);
  });

  it("requires explicit replacement to recover a partially specified measurement model", () => {
    const original = thermometersComparisonDocument();
    const partial = applyDgpCommand(original, { kind: "set_statistical_model", model: statisticalModelFromEquationDgp(original, ["thermometer_A"]) });
    if (!partial.ok) throw new Error(partial.conflict.message);
    const before = structuredClone(partial.document);
    expect(measurementModelCandidate(before)!.unmodeled.map(n => n.id).sort()).toEqual(["temperature", "thermometer_B"]);
    expect(() => compileGraphInference(before, ["temperature", "thermometer_A", "thermometer_B"])).toThrow("temperature: distribution missing");
    expect(() => calibratedMeasurementModel(before)).toThrow("Probability laws already exist");
    const model = calibratedMeasurementModel(before, { replaceExisting: true });
    expect(before).toEqual(partial.document);
    const specified = applyDgpCommand(before, { kind: "set_statistical_model", model });
    if (!specified.ok) throw new Error(specified.conflict.message);
    expect(measurementModelCandidate(specified.document)!.unmodeled).toEqual([]);
    const compiled = compileGraphInference(specified.document, ["temperature", "thermometer_A", "thermometer_B"]);
    expect(gaussianMeasurementLikelihood(compiled.model, compiled.data)).not.toBeNull();
    expect(compiled.model.parameters.filter(p => p.fixed === undefined)).toHaveLength(4);
    expect(specified.document.data).toEqual(before.data);
    expect(specified.document.referenceDgp).toEqual(before.referenceDgp);
  });

  it("integrates out the shared latent and agrees with the explicit bivariate Normal density", () => {
    const { model, data } = setup();
    const marginal = gaussianMeasurementLikelihood(model, data)!;
    const parameters = Object.fromEntries(model.parameters.map(p => [p.id, [Number(p.fixed ?? p.initial)]]));
    parameters["sem:temperature:intercept"] = [20];
    parameters["sem:temperature:sd"] = [2];
    parameters["sem:thermometer_A:sd"] = [0.8];
    parameters["sem:thermometer_B:sd"] = [1.2];
    const rows = Object.values(data)[0]!.rows;
    const a = 4.64, b = 5.44, covariance = 4, determinant = a * b - covariance ** 2;
    const expected = rows.reduce((sum, [x, y]) => sum - Math.log(2 * Math.PI) - 0.5 * Math.log(determinant)
      - 0.5 * (b * (x! - 20) ** 2 + a * (y! - 20) ** 2 - 2 * covariance * (x! - 20) * (y! - 20)) / determinant, 0);
    expect(marginal.logLikelihood(parameters)).toBeCloseTo(expected, 9);
    const variance = 1 / (1 / 4 + 1 / 0.64 + 1 / 1.44);
    const expectedTemperature = variance * (20 / 4 + rows[0]![0]! / 0.64 + rows[0]![1]! / 1.44);
    expect(marginal.latentSummaries(parameters)[0]!.mean).toBeCloseTo(expectedTemperature, 10);
    expect(marginal.latentSummaries(parameters)[0]!.standardDeviation).toBeCloseTo(Math.sqrt(variance), 10);
    // Row pairing matters, even though the two marginal histograms are unchanged.
    const shuffled = structuredClone(data);
    const table = Object.values(shuffled)[0]!;
    table.rows = table.rows.map((row, i) => [row[0]!, table.rows[table.rows.length - 1 - i]![1]!]);
    expect(gaussianMeasurementLikelihood(model, shuffled)!.logLikelihood(parameters)).toBeLessThan(expected - 100);
  });

  it.each([
    ["original workshop", thermometersDocument],
    ["generator comparison", thermometersComparisonDocument]
  ] as const)("%s jointly fits four quantities and retains observations and row inference", (_, createDocument) => {
    const { original, document, model, data, selection, compatibilitySignature } = setup(createDocument());
    expect(document.data).toEqual(original.data);
    expect(document.scenario.valueSources).toEqual(original.scenario.valueSources);
    expect(model.parameters.filter(p => p.fixed === undefined)).toHaveLength(4);
    const response = runInference({ model, data, selection, compatibilitySignature, plan: {
      id: "measurement-test", method: "mle", seed: 12, predictive: { variableIds: model.variables.filter(v => v.role === "observed").map(v => v.id), draws: 10 }
    } });
    expect(response.run.diagnostics.converged).toBe(true);
    // Independent SciPy multivariate_normal.logpdf + BFGS reference, same paired rows.
    const reference = { "sem:temperature:intercept": 19.7742953547, "sem:temperature:sd": 1.8114521782,
      "sem:thermometer_A:sd": 0.6921992532, "sem:thermometer_B:sd": 1.3193001340 };
    for (const [id, value] of Object.entries(reference)) expect(response.run.point[id]![0]).toBeCloseTo(value, 4);
    expect(response.run.diagnostics.objective).toBeCloseTo(-621.582867407, 6);
    expect(response.run.latentSummaries).toHaveLength(160);
    expect(response.predictive?.series.every(s => s.observed.length === 160 && s.replicated.every(r => r.length === 160))).toBe(true);
    const artifact = createInferenceRunArtifact(response.run);
    const bound = bindInferenceRun(document, response.run, selection, compatibilitySignature, artifact.hash, "point");
    expect(bound.ok).toBe(true);
    expect(bound.document.data).toEqual(original.data);
    expect(bound.document.referenceDgp).toEqual(original.referenceDgp);
    expect(bound.document.scenario.valueSources?.temperature?.kind).toBe("fitted_model");
    const repeat = bindInferenceRun(bound.document, response.run, selection, compatibilitySignature, artifact.hash, "point");
    expect(repeat.ok).toBe(true);
    const changed = structuredClone(bound.document.dgp.statisticalModel!);
    changed.parameters.find(p => p.id.endsWith(":coefficient"))!.fixed = 0.9;
    const edited = applyDgpCommand(bound.document, { kind: "set_statistical_model", model: changed });
    if (!edited.ok) throw new Error(edited.conflict.message);
    expect(edited.document.scenario.runBindings).toHaveLength(0);
    expect(edited.document.scenario.valueSources?.temperature?.kind).toBe("unassigned");
    expect(edited.document.scenario.valueSources?.thermometer_A?.kind).toBe("preserve_rows");
    expect(edited.document.data).toEqual(original.data);
  });

  it("refuses the quick optimizer when calibration becomes free or laws become nonlinear", () => {
    const { model, data } = setup();
    const uncalibrated = structuredClone(model);
    const slope = uncalibrated.parameters.find(p => p.id.endsWith(":coefficient"))!;
    delete slope.fixed;
    slope.initial = 1;
    expect(gaussianMeasurementLikelihood(uncalibrated, data)).toBeNull();
    expect(() => runInference({ model: uncalibrated, data, plan: { id: "refuse", method: "mle", seed: 1 } })).toThrow(/non-marginalized/);
    const nonlinear = structuredClone(model);
    const distribution = nonlinear.variables.find(v => v.role === "observed")!.distribution!;
    if (distribution.family !== "normal") throw new Error("Expected Normal");
    distribution.location = { kind: "power", left: distribution.location, right: { kind: "constant", value: 2 } };
    expect(gaussianMeasurementLikelihood(nonlinear, data)).toBeNull();
  });
});
