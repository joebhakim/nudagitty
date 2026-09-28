import { describe, expect, it } from "vitest";
import { bindInferenceRun, compileGraphInference, createInferenceRunArtifact, probabilisticModelToGraphDocument, PROBABILISTIC_EXAMPLES, runInference, updateStatisticalRelation } from "@nudagitty/core";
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

  it("labels authored statistical terms as working and follows quadratic basis edits", () => {
    const { document, edgeId } = fixture();
    expect(statisticalEdgeDisplays(document, {})[edgeId]?.context).toBe("working β");
    const model = document.dgp.statisticalModel!;
    const relation = model.relations![edgeId]!;
    model.parameters.push({ id: "quadratic", domain: { kind: "real" }, initial: -0.2 });
    document.dgp.statisticalModel = updateStatisticalRelation(model, {
      ...relation, basis: { kind: "quadratic", center: 70 }, coefficientParameterIds: ["beta", "quadratic"]
    });
    const display = statisticalEdgeDisplays(document, {})[edgeId]!;
    expect(display.context).toBe("working β₁, β₂");
    expect(display.mechanism.kind).toBe("quadratic");
    expect(display.mechanism.beta2).toBe(-0.2);
    expect(display.value).toBe("+0.06, -0.2");
  });

  it("labels posterior summaries and never substitutes an old SEM number for an unavailable fit", () => {
    const { document, compilation, response, edgeId } = fixture();
    const run = { ...response.run, method: "metropolis" as const, draws: [{ chain: 0, iteration: 0, values: response.run.point }] };
    const artifact = createInferenceRunArtifact(run);
    const bound = bindInferenceRun(document, run, compilation.selection, compilation.compatibilitySignature, artifact.hash);
    expect(statisticalEdgeDisplays(bound.document, {})[edgeId]?.value).toBe("unavailable");
    const artifacts = { [artifact.hash]: artifact };
    expect(statisticalEdgeDisplays(bound.document, artifacts)[edgeId]?.context).toBe("posterior mean β");
    bound.document.dgp.statisticalModel!.parameters.find((parameter) => parameter.id === "beta")!.initial = 5;
    const incompatible = statisticalEdgeDisplays(bound.document, artifacts)[edgeId]!;
    expect(incompatible.value).toBe("unavailable");
    expect(incompatible.hasCoefficients).toBe(false);
    expect(incompatible.mechanism.coefficient).toBe(0);
  });
});
