import { describe, expect, it } from "vitest";
import { applyDgpCommand, bindInferenceRun, compileGraphInference, createInferenceRunArtifact, exampleModelDocument, probabilisticModelToGraphDocument, PROBABILISTIC_EXAMPLES, runInference, updateStatisticalRelation } from "@nudagitty/core";
import { statisticalEdgeDisplays } from "./statisticalEdgeDisplay";

function fixture() {
  const example = PROBABILISTIC_EXAMPLES.find((entry) => entry.id === "old-faithful-joint")!;
  const document = probabilisticModelToGraphDocument(example.model, example.data);
  const compilation = compileGraphInference(document, ["eruptions"]);
  const response = runInference({
    ...compilation,
    plan: { id: "edge-display", method: "mle", seed: 12, optimization: { starts: 1, maxIterations: 1000 } }
  });
  const edgeId = document.graph.edges.find((edge) => edge.target === "eruptions")!.id;
  return { document, compilation, response, edgeId };
}

describe("statistical edge display", () => {
  it("distinguishes an unset coefficient from an explicitly authored one, including one and zero", () => {
    const document = exampleModelDocument("synthetic-cars")!;
    const edge = document.graph.edges[0]!;
    expect(Object.values(statisticalEdgeDisplays(document, {})).map(display => display.value)).toEqual(Array(5).fill("?"));
    for (const value of [1, 0]) {
      const result = applyDgpCommand(document, { kind: "set_parameter", ref: { kind: "edge_coefficient", edgeId: edge.id }, value });
      expect(result.ok).toBe(true);
      if (result.ok) expect(statisticalEdgeDisplays(result.document, {})[edge.id]).toBeUndefined();
    }
  });

  it("shows the active fitted predictor coefficient without changing authored values", () => {
    const { document, compilation, response, edgeId } = fixture();
    const before = structuredClone(document);
    const bound = bindInferenceRun(document, response.run, compilation.selection, compilation.compatibilitySignature, "inline");
    const display = statisticalEdgeDisplays(bound.document, {})[edgeId]!;
    expect(display.context).toBe("fitted β");
    expect(display.mechanism.coefficient).toBe(response.run.point.beta![0]);
    expect(display.mechanism.coefficient).toBeCloseTo(0.0756, 3);
    expect(display.value).toContain("0.075");
    expect(display.title).toContain("centered at 70");
    expect(document).toEqual(before);
    expect(bound.document.dgp).toEqual(before.dgp);
    bound.document.scenario.valueSources!.eruptions = { kind: "equation" };
    expect(statisticalEdgeDisplays(bound.document, {})[edgeId]).toBeUndefined();
  });

  it("never displays optimizer starts as supplied coefficients and follows explicitly fixed quadratic terms", () => {
    const { document, edgeId } = fixture();
    expect(statisticalEdgeDisplays(document, {})[edgeId]).toMatchObject({ value: "?", unestimated: true });
    const model = document.dgp.statisticalModel!;
    const relation = model.relations![edgeId]!;
    model.parameters.push({ id: "quadratic", domain: { kind: "real" }, initial: -0.2 });
    document.dgp.statisticalModel = updateStatisticalRelation(model, {
      ...relation, basis: { kind: "quadratic", center: 70 }, coefficientParameterIds: ["beta", "quadratic"]
    });
    const display = statisticalEdgeDisplays(document, {})[edgeId]!;
    expect(display.context).toBe("β₁, β₂");
    expect(display.value).toBe("?");
    document.scenario.valueSources!.eruptions = { kind: "preserve_rows", attachmentId: document.data.attachments.find(a => a.nodeId === "eruptions")!.id };
    expect(statisticalEdgeDisplays(document, {})[edgeId]).toMatchObject({ value: "?", unestimated: true });
    // An optimizer starting value is not an estimate. Explicit fixed coefficients are supplied values.
    for (const id of ["beta", "quadratic"]) {
      const parameter = document.dgp.statisticalModel!.parameters.find(p => p.id === id)!;
      parameter.fixed = parameter.initial;
    }
    expect(statisticalEdgeDisplays(document, {})[edgeId]).toMatchObject({ context: "fixed β₁, β₂", value: "+0.06, -0.2" });
    expect(statisticalEdgeDisplays(document, {})[edgeId]?.mechanism).toMatchObject({ kind: "quadratic", beta2: -0.2 });
  });

  it("labels posterior summaries and never substitutes an old SEM number for an unavailable fit", () => {
    const { document, compilation, response, edgeId } = fixture();
    const run = { ...response.run, method: "metropolis" as const, draws: [{ chain: 0, iteration: 0, values: response.run.point }] };
    const artifact = createInferenceRunArtifact(run);
    const bound = bindInferenceRun(document, run, compilation.selection, compilation.compatibilitySignature, artifact.hash);
    expect(statisticalEdgeDisplays(bound.document, {})[edgeId]?.value).toBe("?");
    const artifacts = { [artifact.hash]: artifact };
    expect(statisticalEdgeDisplays(bound.document, artifacts)[edgeId]?.context).toBe("posterior mean β");
    bound.document.dgp.statisticalModel!.parameters.find((parameter) => parameter.id === "beta")!.initial = 5;
    const incompatible = statisticalEdgeDisplays(bound.document, artifacts)[edgeId]!;
    expect(incompatible.value).toBe("?");
    expect(incompatible.hasCoefficients).toBe(false);
    expect(incompatible.mechanism.coefficient).toBe(0);
  });
});
