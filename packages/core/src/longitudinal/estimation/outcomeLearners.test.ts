import { legacyExampleFixture } from "../../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import { analyzeAdjustment, deriveAdjustmentSpec, OUTCOME_LEARNERS, outcomeLearner, specificationMatch } from "../../index";

// Scientific reference checks for the authored LaLonde worlds. Each distinct analysis
// is computed once; all its estimator outputs are reused. Algorithm correctness with
// adequate overlap is checked separately in outcomeLearnerCorrectness.test.ts.
type Spec = NonNullable<ReturnType<typeof deriveAdjustmentSpec>>;
const documents = new Map<string, NonNullable<ReturnType<typeof legacyExampleFixture>>>();
const analyses = new Map<string, NonNullable<ReturnType<typeof analyzeAdjustment>>>();
function document(id = "lalonde-fit-recover-2part") {
  if (!documents.has(id)) documents.set(id, legacyExampleFixture(id)!);
  return documents.get(id)!;
}
function analysis(outcomeModel: Spec["outcomeModel"], covariateBasis: Spec["covariateBasis"] = "linear", id = "lalonde-fit-recover-2part") {
  const key = JSON.stringify([id, outcomeModel, covariateBasis]);
  if (!analyses.has(key)) {
    const doc = structuredClone(document(id));
    analyses.set(key, analyzeAdjustment(doc, { ...deriveAdjustmentSpec(doc)!, outcomeModel, covariateBasis })!);
  }
  return analyses.get(key)!;
}
function estimate(model: Spec["outcomeModel"], basis: Spec["covariateBasis"] = "linear", id?: string, estimator = "outcome_regression") {
  return analysis(model, basis, id).estimates.find(result => result.id === estimator)!.estimate!;
}

describe("outcome learner capabilities", () => {
  it("defaults to the smallest available class and identifies planned/cross-fitted learners", () => {
    const rungs = OUTCOME_LEARNERS.map(learner => learner.rung);
    expect([...rungs].sort((a, b) => a - b)).toEqual(rungs);
    for (const requested of [undefined, "forest", "gam"] as const) expect(outcomeLearner(requested).id).toBe("ols");
    expect(outcomeLearner("two_part").id).toBe("two_part");
    for (const learner of OUTCOME_LEARNERS) {
      expect(Boolean(learner.fit)).toBe(learner.status === "usable");
      expect(learner.hypothesisClass).toBeTruthy();
      if (learner.status === "planned") expect(learner.unlockedBy).toBeTruthy();
    }
    expect(OUTCOME_LEARNERS.find(learner => learner.id === "forest")!.needsCrossFitting).toBe(true);
    expect(OUTCOME_LEARNERS.filter(learner => learner.needsCrossFitting).every(learner => learner.rung >= 5)).toBe(true);
  });
});

describe("LaLonde scientific references", () => {
  it("additional polynomial terms do not repair this outcome-family mismatch", () => {
    const values = (["linear", "quadratic", "cubic"] as const).map(basis => estimate("ols", basis));
    [3460, 3634, 3635].forEach((reference, i) => expect(values[i]).toBeCloseTo(reference, -2));
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(400);
    for (const value of values) expect(Math.abs(value - 1794)).toBeGreaterThan(1000);
  });

  it("the identity two-part learner recovers the homogeneous effect; misspecified learners do not", () => {
    const right = estimate("two_part_identity");
    expect(right).toBeCloseTo(1814, -2);
    expect(Math.abs(right - 1794)).toBeLessThan(150);
    // Correct outcome form does not make inverse weighting defined at empirical e=0/1.
    expect(analysis("two_part_identity").estimates.find(result => result.id === "aipw")!.estimate).toBeNull();
    for (const [model, reference] of [["ols", 3460], ["ols_interactions", -2790], ["two_part", -1715], ["ppml", 3921]] as const) {
      const got = estimate(model);
      expect(got).toBeCloseTo(reference, -2);
      expect(Math.abs(got - 1794)).toBeGreaterThan(1000);
      expect(Math.abs(got - 1794)).toBeGreaterThan(5 * Math.abs(right - 1794));
    }
  });

  it("gamma-log refuses a zero spike", () => {
    const result = analysis("gamma_log").estimates.find(result => result.id === "outcome_regression")!;
    expect(result.estimate).toBeNull();
    expect(result.diagnostics?.[0]).toContain("Gamma GLM");
    expect(result.diagnostics?.[0]).toContain("no mass at zero");
    expect(OUTCOME_LEARNERS.find(learner => learner.id === "gamma_log")!.requires).toBeTruthy();
  });

  it("heterogeneity and poor overlap invalidate the homogeneous recovery story", () => {
    expect(estimate("two_part_identity", "linear", "lalonde-heterogeneous")).toBeCloseTo(2703, -2);
    const got = estimate("two_part_identity_interactions", "linear", "lalonde-heterogeneous");
    expect(got).toBeCloseTo(4352, -2);
    expect(Math.abs(got - 1794)).toBeGreaterThan(1000);
    expect(specificationMatch(document(), "two_part_identity")).toBe("exact");
    expect(specificationMatch(document("lalonde-heterogeneous"), "two_part_identity")).toBe("family");
    expect(specificationMatch(document("lalonde-heterogeneous"), "two_part_identity_interactions")).toBe("exact");
  });
});
