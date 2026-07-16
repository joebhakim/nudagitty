import { describe, expect, it } from "vitest";
import { outcomeModelForAnalysis, withOutcomeModelForAnalysis } from "./outcomeModelState";

describe("analysis-scoped outcome learner state", () => {
  it("keeps distinct outcomes and documents independent", () => {
    let state = {};
    state = withOutcomeModelForAnalysis(state, "doc-a", { x: "Treatment", y: "Y1" }, "gamma_log");
    state = withOutcomeModelForAnalysis(state, "doc-a", { x: "Treatment", y: "Y2" }, "two_part_identity");

    expect(outcomeModelForAnalysis(state, "doc-a", { x: "Treatment", y: "Y1" })).toBe("gamma_log");
    expect(outcomeModelForAnalysis(state, "doc-a", { x: "Treatment", y: "Y2" })).toBe("two_part_identity");
    expect(outcomeModelForAnalysis(state, "doc-b", { x: "Treatment", y: "Y1" })).toBe("ols");
  });

  it("preserves object identity for a repeated choice", () => {
    const state = withOutcomeModelForAnalysis({}, "doc", { x: "X", y: "Y" }, "ols");
    expect(withOutcomeModelForAnalysis(state, "doc", { x: "X", y: "Y" }, "ols")).toBe(state);
  });
});
