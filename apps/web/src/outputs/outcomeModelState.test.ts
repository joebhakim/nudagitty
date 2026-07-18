import { describe, expect, it } from "vitest";
import { outcomeModelSpecForAnalysis, withOutcomeModelSpecForAnalysis } from "./outcomeModelState";
import type { OutcomeModelSpec } from "@nudagitty/core";

const spec = (outcome: string): OutcomeModelSpec => ({
  version: 1,
  exposure: { kind: "node", id: "X" },
  outcome: { kind: "node", id: outcome },
  response: { family: "gaussian", link: "identity" },
  terms: [{ predictor: { kind: "node", id: "X" }, target: { kind: "node", id: outcome }, role: "exposure", basis: { kind: "linear" } }],
  modifiers: [],
  engine: "parametric"
});

describe("analysis-scoped outcome-model specifications", () => {
  it("keeps exposure-outcome pairs independent and reconciles against current defaults", () => {
    const y1 = { ...spec("Y1"), terms: [{ ...spec("Y1").terms[0]!, basis: { kind: "quadratic" as const } }] };
    const state = withOutcomeModelSpecForAnalysis({}, "doc", { x: "X", y: "Y1" }, y1);

    expect(outcomeModelSpecForAnalysis(state, "doc", { x: "X", y: "Y1" }, spec("Y1")).terms[0]?.basis.kind).toBe("quadratic");
    expect(outcomeModelSpecForAnalysis(state, "doc", { x: "X", y: "Y2" }, spec("Y2")).terms[0]?.basis.kind).toBe("linear");
  });
});
