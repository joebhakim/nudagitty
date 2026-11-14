import { describe, expect, it } from "vitest";
import { describeDatasetAsset } from "../data/assets";
import { OLD_FAITHFUL_DATASET } from "../data/old-faithful";
import { createNode, edgeId } from "../graph/index";
import { createModelDocument } from "../model/document";
import { applyDgpCommand } from "../model/commands";
import { causalGraphProjection } from "../model/semantics";
import { updateStatisticalRelation } from "../model/statisticalModel";
import { runGraphDocumentSimulation } from "../simulation/index";
import { EIGHT_SCHOOLS_MODEL, OLD_FAITHFUL_JOINT_MODEL, PROBABILISTIC_EXAMPLES } from "./examples";
import {
  bindInferenceRun,
  compileGraphInference,
  probabilisticModelToGraphDocument,
  statisticalCompatibilitySignature,
  statisticalModelFromEquationDgp
} from "./graphDocument";
import { runInference } from "./inference";
import type { InferenceRun, InferenceRunArtifact, ModelData, ProbabilisticModel } from "./types";

const constant = (value: number) => ({ kind: "constant" as const, value });
const parameter = (parameterId: string) => ({ kind: "parameter" as const, parameterId });

describe("graph-native probability factors", () => {
  it("promotes a selected ordinary linear-normal SEM equation into a fit-ready factor", () => {
    const edge = { id: edgeId("X", "Y", "directed"), source: "X", target: "Y", kind: "directed" as const };
    const document = createModelDocument({
      kind: "dag",
      nodes: [createNode("X", { x: 0, y: 0 }), createNode("Y", { x: 160, y: 0 })],
      edges: [edge]
    });
    const dataset = { name: "xy", source: "test", columns: ["x", "y"], rows: [[0, 1], [1, 3], [2, 5]], covariates: ["x"], outcome: "y" };
    const identity = describeDatasetAsset("xy", dataset);
    document.data.datasets.xy = { id: "xy", name: "xy", storage: "carried", data: dataset, ...identity };
    document.data.attachments = [
      { id: "a:x", nodeId: "X", datasetId: "xy", column: "x" },
      { id: "a:y", nodeId: "Y", datasetId: "xy", column: "y" }
    ];
    document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["Y"]);
    const factor = document.dgp.statisticalModel.factors["factor:Y"]!;
    expect(factor.distribution.family).toBe("normal");
    expect(factor.form).toMatchObject({ kind: "linear_response", family: "normal" });
    expect(factor.conditionalOn).toEqual(["X"]);
    expect(factor.relationIds).toEqual([edge.id]);
    expect(document.dgp.statisticalModel.relations?.[edge.id]).toMatchObject({
      sourceNodeId: "X",
      targetNodeId: "Y",
      basis: { kind: "linear", center: 0 }
    });
    expect(compileGraphInference(document, ["Y"]).selection.includedRows).toBe(3);
  });

  it("migrates common embedded expressions into node forms and edge-owned terms", () => {
    const document = probabilisticModelToGraphDocument(OLD_FAITHFUL_JOINT_MODEL, { faithful: OLD_FAITHFUL_DATASET });
    const model = document.dgp.statisticalModel!;
    expect(model.schemaVersion).toBe(2);
    expect(model.factors["factor:waiting"]?.form).toMatchObject({
      kind: "normal_mixture",
      weightParameterId: "mix",
      meansParameterId: "wait_mu",
      scalesParameterId: "wait_sigma"
    });
    expect(model.factors["factor:eruptions"]?.form).toMatchObject({
      kind: "linear_response",
      family: "normal",
      interceptParameterId: "alpha",
      scaleParameterId: "eruption_sigma"
    });
    const edge = edgeId("waiting", "eruptions", "directed");
    expect(model.relations?.[edge]).toMatchObject({
      factorId: "factor:eruptions",
      basis: { kind: "linear", center: 70 },
      coefficientParameterIds: ["beta"]
    });
    const changed = updateStatisticalRelation(model, {
      ...model.relations![edge]!,
      basis: { kind: "linear", center: 65 }
    });
    expect(JSON.stringify(changed.factors["factor:eruptions"]?.distribution)).toContain('"value":65');
  });

  it("compiles a conditional selected factor without fitting its observed parent marginal", () => {
    const document = probabilisticModelToGraphDocument(OLD_FAITHFUL_JOINT_MODEL, { faithful: OLD_FAITHFUL_DATASET });
    const compiled = compileGraphInference(document, ["eruptions"]);
    expect(compiled.selection.factorIds).toEqual(["factor:eruptions"]);
    expect(compiled.selection.includedRows).toBe(272);
    expect(compiled.model.variables.find((variable) => variable.id === "waiting")?.role).toBe("input");
    expect(compiled.model.parameters.map((entry) => entry.id)).toEqual(["alpha", "beta", "eruption_sigma"]);
    expect(causalGraphProjection(document).edges).toHaveLength(0);
  });

  it("preserves observed graph inputs row-coherently while generating modeled descendants", () => {
    const example = PROBABILISTIC_EXAMPLES.find((candidate) => candidate.id === "eight-schools")!;
    const document = probabilisticModelToGraphDocument(EIGHT_SCHOOLS_MODEL, example.data);
    document.scenario.generatedRows = 120;
    const simulation = runGraphDocumentSimulation(document);
    expect(simulation.nodeStates.school?.empirical.samples.slice(0, 10)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1]);
    expect(simulation.nodeStates.standard_error?.empirical.samples.slice(0, 8)).toEqual([15, 10, 16, 11, 9, 11, 10, 18]);
    expect(simulation.nodeStates.effect?.empirical.samples).toHaveLength(120);
  });

  it("uses an explicitly bound point run as the generator without replaying attached rows", () => {
    const model: ProbabilisticModel = {
      schemaVersion: 1,
      id: "coin-graph",
      title: "Coin graph",
      defaultDatasetId: "coin",
      defaultRows: 500,
      parameters: [{ id: "p", domain: { kind: "unit_interval" }, initial: 0.5 }],
      variables: [{
        id: "heads",
        role: "observed",
        observation: { datasetId: "coin", column: "heads" },
        distribution: { family: "bernoulli", probability: parameter("p") }
      }]
    };
    const data: ModelData = { coin: { name: "coin", source: "test", columns: ["heads"], rows: [[1], [1], [1], [0]], covariates: [] } };
    const document = probabilisticModelToGraphDocument(model, data);
    const compilation = compileGraphInference(document, ["heads"]);
    const response = runInference({ model: compilation.model, data: compilation.data, plan: { id: "mle", method: "mle", seed: 7 }, selection: compilation.selection, compatibilitySignature: compilation.compatibilitySignature });
    const bound = bindInferenceRun(document, response.run, compilation.selection, compilation.compatibilitySignature, "inline");
    expect(bound.ok).toBe(true);
    const simulation = runGraphDocumentSimulation(bound.document);
    expect(simulation.nodeStates.heads?.empirical.samples).toHaveLength(500);
    expect(simulation.nodeStates.heads?.empirical.mean).toBeGreaterThan(0.65);
    expect(simulation.nodeStates.heads?.empirical.mean).toBeLessThan(0.85);

    // Activating a later result replaces the generator, not the authored model
    // or observed data, and repeated activation does not accumulate bindings.
    const rerun = { ...response.run, id: "refitted-coin", point: { p: [0] } };
    const replaced = bindInferenceRun(bound.document, rerun, compilation.selection, compilation.compatibilitySignature, "refitted-inline");
    expect(replaced.ok).toBe(true);
    expect(replaced.document.scenario.runBindings?.map((binding) => binding.runId)).toEqual([rerun.id]);
    expect(runGraphDocumentSimulation(replaced.document).nodeStates.heads?.empirical.samples).toEqual(Array(500).fill(0));
    expect(replaced.document.dgp).toEqual(document.dgp);
    expect(replaced.document.data).toEqual(document.data);
    expect(bound.document.scenario.runBindings?.[0]?.runId).toBe(response.run.id);
    const repeated = bindInferenceRun(replaced.document, rerun, compilation.selection, compilation.compatibilitySignature, "refitted-inline");
    expect(repeated.ok).toBe(true);
    expect(repeated.document.scenario.runBindings).toHaveLength(1);

    // Editing a fitted observed law must not silently generate from optimizer starting values.
    const edited = structuredClone(replaced.document.dgp.statisticalModel!);
    edited.parameters[0]!.initial = 0.9;
    const invalidated = applyDgpCommand(replaced.document, { kind: "set_statistical_model", model: edited });
    expect(invalidated.ok).toBe(true);
    if (!invalidated.ok) return;
    expect(invalidated.document.scenario.runBindings).toHaveLength(0);
    expect(invalidated.document.scenario.valueSources?.heads).toEqual({
      kind: "preserve_rows", attachmentId: document.data.attachments[0]!.id
    });
    expect(invalidated.document.data).toEqual(document.data);
    expect(runGraphDocumentSimulation(invalidated.document).nodeStates.heads?.empirical.samples.slice(0, 8))
      .toEqual([1, 1, 1, 0, 1, 1, 1, 0]);
  });

  it("uses one posterior parameter vector across the whole row", () => {
    const model: ProbabilisticModel = {
      schemaVersion: 1,
      id: "row-coherence",
      title: "Row coherence",
      defaultRows: 120,
      parameters: [{ id: "mu", domain: { kind: "real" }, initial: 0 }],
      variables: ["X", "Y"].map((id) => ({
        id,
        role: "generated" as const,
        distribution: { family: "normal" as const, location: parameter("mu"), scale: constant(1e-6) }
      }))
    };
    const document = probabilisticModelToGraphDocument(model, {});
    const run: InferenceRun = {
      schemaVersion: 1, id: "posterior", planId: "posterior", modelId: model.id,
      modelFingerprint: "model", dataFingerprint: "data", createdAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:00.000Z", status: "completed", method: "metropolis",
      estimates: [], point: { mu: [0] },
      draws: [
        { chain: 0, iteration: 0, values: { mu: [-5] } },
        { chain: 0, iteration: 1, values: { mu: [5] } }
      ],
      diagnostics: { converged: true, iterations: 2, warnings: [] }
    };
    const factorIds = ["factor:X", "factor:Y"];
    const parameterIds = ["mu"];
    const signature = statisticalCompatibilitySignature(document, factorIds, parameterIds);
    const bound = bindInferenceRun(document, run, {
      factorIds, nodeIds: ["X", "Y"], parameterIds, attachmentIds: [], includedRows: 0, excludedRows: 0
    }, signature, "posterior", "posterior_draw_per_row");
    const artifact: InferenceRunArtifact = { schemaVersion: 1, hash: "posterior", run };
    const simulation = runGraphDocumentSimulation(bound.document, { posterior: artifact });
    const xs = simulation.nodeStates.X!.empirical.samples;
    const ys = simulation.nodeStates.Y!.empirical.samples;
    expect(xs.every((value, index) => Math.sign(value) === Math.sign(ys[index]!))).toBe(true);
    expect(new Set(xs.map(Math.sign))).toEqual(new Set([-1, 1]));

    const partial = bindInferenceRun(bound.document, { ...run, id: "partial-refit" }, {
      factorIds: ["factor:X"], nodeIds: ["X"], parameterIds, attachmentIds: [], includedRows: 0, excludedRows: 0
    }, signature, "partial");
    expect(partial.ok).toBe(false);
    expect(partial.conflict).toContain("shares estimated parameters");
    expect(partial.document).toBe(bound.document);
  });

  it("refuses to silently fall back to authored equations when a selected fitted artifact is missing", () => {
    const model: ProbabilisticModel = {
      schemaVersion: 1,
      id: "missing-artifact",
      title: "Missing artifact",
      defaultRows: 20,
      parameters: [{ id: "mu", domain: { kind: "real" }, initial: 0 }],
      variables: [{ id: "Y", role: "generated", distribution: { family: "normal", location: parameter("mu"), scale: constant(1) } }]
    };
    const document = probabilisticModelToGraphDocument(model, {});
    const run: InferenceRun = {
      schemaVersion: 1, id: "lost", planId: "lost", modelId: model.id,
      modelFingerprint: "model", dataFingerprint: "data", createdAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:00.000Z", status: "completed", method: "metropolis",
      estimates: [], point: { mu: [0] }, draws: [{ chain: 0, iteration: 0, values: { mu: [2] } }],
      diagnostics: { converged: true, iterations: 1, warnings: [] }
    };
    const factorIds = ["factor:Y"];
    const parameterIds = ["mu"];
    const signature = statisticalCompatibilitySignature(document, factorIds, parameterIds);
    const bound = bindInferenceRun(document, run, {
      factorIds, nodeIds: ["Y"], parameterIds, attachmentIds: [], includedRows: 0, excludedRows: 0
    }, signature, "not-in-store", "posterior_draw_per_dataset");
    const simulation = runGraphDocumentSimulation(bound.document);
    expect(simulation.nodeStates).toEqual({});
    expect(simulation.diagnostics.join(" ")).toContain("artifact lost is unavailable");
  });
});
