import { describe, expect, it } from "vitest";
import { setEdgeMechanism, setExampleSampleSize, setLinearCoefficient, setNode, setVariable } from "../examples/builders";
import { legacyExampleDocument } from "../examples/index";
import { createDefaultOutcomeModelSpec } from "../fit/outcomeModel";
import { parseModel } from "../graph/parser";
import { runSimulation } from "../simulation/index";
import { analyzeContinuousEffect } from "./continuousEffect";
import { computeDoseResponseCurves } from "./doseResponse";

// continuous-dose-response: Severity confounds Dose→Recovery.
//   Severity→Dose +1.6, Severity→Recovery −3.6, Dose→Recovery +0.8 (the truth).
// The crude slope of Recovery on Dose works out to ≈ −1.0 (WRONG SIGN); every valid
// adjustment (g-comp / GPS-IPW / AIPW / oracle) must recover ≈ +0.8.
describe("analyzeContinuousEffect", () => {
  const document = legacyExampleDocument("continuous-dose-response")!;
  const result = runSimulation(document.graph, document.simulation);
  const comparison = analyzeContinuousEffect(document.graph, document.simulation, result, { x: "Dose", y: "Recovery" });

  it("returns a comparison with all five methods and the confounder", () => {
    expect(comparison).not.toBeNull();
    expect(comparison!.covariates).toEqual(["Severity"]);
    expect(comparison!.methods.map((m) => m.id)).toEqual(["crude", "g-computation", "gps-ipw", "aipw", "oracle"]);
  });

  it("crude slope has the wrong sign (confounded)", () => {
    const crude = comparison!.methods.find((m) => m.id === "crude")!;
    expect(crude.slope).toBeLessThan(-0.5); // ≈ −1.0, confounding flips the sign
  });

  it("the outcome model (g-computation) recovers the true +0.8 slope (≈ oracle)", () => {
    const oracle = comparison!.methods.find((m) => m.id === "oracle")!;
    expect(oracle.slope).toBeCloseTo(0.8, 1);
    const gcomp = comparison!.methods.find((m) => m.id === "g-computation")!;
    expect(Math.abs(gcomp.slope - oracle.slope)).toBeLessThan(0.1);
  });

  it("AIPW is doubly robust: it recovers the truth even though the GPS weights are broken", () => {
    const oracle = comparison!.methods.find((m) => m.id === "oracle")!;
    const aipw = comparison!.methods.find((m) => m.id === "aipw")!;
    expect(Math.abs(aipw.slope - oracle.slope)).toBeLessThan(0.1);
  });

  it("GPS-IPW visibly degrades under the strained overlap (the positivity lesson)", () => {
    const oracle = comparison!.methods.find((m) => m.id === "oracle")!;
    const ipw = comparison!.methods.find((m) => m.id === "gps-ipw")!;
    // The stabilized density weights have (near-)infinite variance here, so IPW stays
    // badly confounded — far from the oracle, unlike g-comp/AIPW.
    expect(Math.abs(ipw.slope - oracle.slope)).toBeGreaterThan(0.3);
    expect(comparison!.overlap!.essFraction).toBeLessThan(0.1); // ≈ 3% — severe strain
    expect(comparison!.overlap!.maxWeight).toBeGreaterThan(50); // ≈ 247×
  });

  it("the standardized p10→p90 contrast is the slope times the dose swing", () => {
    const gcomp = comparison!.methods.find((m) => m.id === "g-computation")!;
    const [p10, p90] = comparison!.loHiDose;
    expect(gcomp.standardized).toBeCloseTo(gcomp.slope * (p90 - p10), 6);
  });
});

// A COUNT exposure (drawn Poisson) is ordered-numeric, so it rides the same dose-
// response estimator — proving the ordered-family generalization beyond continuous.
describe("analyzeContinuousEffect — count exposure", () => {
  const document = parseModel(`dag {
    Stress [adjusted]
    Coffee [exposure]
    Productivity [outcome]
    Stress -> Coffee
    Stress -> Productivity
    Coffee -> Productivity
  }`).document;
  setExampleSampleSize(document, 6000);
  setVariable(document, "Stress", { valueType: "continuous", unit: "z" });
  setVariable(document, "Coffee", { valueType: "count", unit: "cups" });
  setVariable(document, "Productivity", { valueType: "continuous", unit: "score" });
  setNode(document, "Stress", { distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
  setNode(document, "Coffee", { combiner: "poisson_log", intercept: Math.log(3), noise: { kind: "constant", value: 0 } });
  setNode(document, "Productivity", { intercept: 0, noise: { kind: "normal", mean: 0, sd: 1 } });
  setLinearCoefficient(document, "Stress", "Coffee", 0.35);        // more stress → more coffee (log-mean)
  setLinearCoefficient(document, "Stress", "Productivity", -2.2);  // stress hurts productivity (confounding)
  setLinearCoefficient(document, "Coffee", "Productivity", 0.5);   // TRUE effect: coffee helps
  const result = runSimulation(document.graph, document.simulation);
  const comparison = analyzeContinuousEffect(document.graph, document.simulation, result, { x: "Coffee", y: "Productivity" });

  it("treats the count exposure as an ordered dose and returns all five methods", () => {
    expect(comparison).not.toBeNull();
    expect(comparison!.methods.map((m) => m.id)).toEqual(["crude", "g-computation", "gps-ipw", "aipw", "oracle"]);
  });

  it("g-computation recovers the true +0.5/cup effect the crude slope misses", () => {
    const oracle = comparison!.methods.find((m) => m.id === "oracle")!;
    const gcomp = comparison!.methods.find((m) => m.id === "g-computation")!;
    const crude = comparison!.methods.find((m) => m.id === "crude")!;
    expect(oracle.slope).toBeGreaterThan(0.2);                    // truth is positive
    expect(Math.abs(gcomp.slope - oracle.slope)).toBeLessThan(0.15);
    expect(Math.abs(crude.slope - oracle.slope)).toBeGreaterThan(Math.abs(gcomp.slope - oracle.slope)); // crude more biased
  });
});

describe("analyzeContinuousEffect — selected dose shape", () => {
  const document = parseModel(`dag {
    Severity [adjusted]
    Dose [exposure]
    Recovery [outcome]
    Severity -> Dose
    Severity -> Recovery
    Dose -> Recovery
  }`).document;
  setExampleSampleSize(document, 8000);
  setVariable(document, "Severity", { valueType: "continuous", unit: "z" });
  setVariable(document, "Dose", { valueType: "continuous", unit: "mg" });
  setVariable(document, "Recovery", { valueType: "continuous", unit: "points" });
  setNode(document, "Severity", { distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
  setNode(document, "Dose", { intercept: 1, noise: { kind: "normal", mean: 0, sd: 0.8 } });
  setNode(document, "Recovery", { intercept: 0, noise: { kind: "normal", mean: 0, sd: 0.5 } });
  setLinearCoefficient(document, "Severity", "Dose", 0.9);
  setLinearCoefficient(document, "Severity", "Recovery", -1.2);
  setEdgeMechanism(document, "Dose", "Recovery", "quadratic", { beta1: 0.4, beta2: 1.1 });
  const result = runSimulation(document.graph, document.simulation);
  const linearSpec = createDefaultOutcomeModelSpec(document.graph, { exposure: "Dose", outcome: "Recovery", covariates: ["Severity"] });
  const quadraticSpec = { ...linearSpec, terms: linearSpec.terms.map((term) => term.predictor.id === "Dose" ? { ...term, basis: { kind: "quadratic" as const } } : term) };
  const linear = analyzeContinuousEffect(document.graph, document.simulation, result, { x: "Dose", y: "Recovery" }, { outcomeModelSpec: linearSpec })!;
  const quadratic = analyzeContinuousEffect(document.graph, document.simulation, result, { x: "Dose", y: "Recovery" }, { outcomeModelSpec: quadraticSpec })!;

  const rmseAgainstOracle = (comparison: NonNullable<typeof linear>): number => {
    const estimate = comparison.methods.find((method) => method.id === "g-computation")!.curve;
    const oracle = comparison.methods.find((method) => method.id === "oracle")!.curve;
    return Math.sqrt(estimate.reduce((sum, value, index) => sum + (value - oracle[index]!) ** 2, 0) / estimate.length);
  };

  it("records the selected term shape and changes both g-computation and AIPW", () => {
    expect(linear.outcomeModelSpec.terms.find((term) => term.predictor.id === "Dose")?.basis.kind).toBe("linear");
    expect(quadratic.outcomeModelSpec.terms.find((term) => term.predictor.id === "Dose")?.basis.kind).toBe("quadratic");
    expect(quadratic.methods.find((method) => method.id === "g-computation")!.curve)
      .not.toEqual(linear.methods.find((method) => method.id === "g-computation")!.curve);
    expect(quadratic.methods.find((method) => method.id === "aipw")!.curve)
      .not.toEqual(linear.methods.find((method) => method.id === "aipw")!.curve);
  });

  it("lets the quadratic model recover a genuinely curved dose-response", () => {
    expect(rmseAgainstOracle(quadratic)).toBeLessThan(rmseAgainstOracle(linear) * 0.25);
  });

  it("does not change the GPS-IPW treatment-model estimate", () => {
    expect(quadratic.methods.find((method) => method.id === "gps-ipw")!.curve)
      .toEqual(linear.methods.find((method) => method.id === "gps-ipw")!.curve);
  });

  it("uses the same selected dose shape for the scatter overlay", () => {
    const linearGcomp = linear.methods.find((method) => method.id === "g-computation")!;
    const quadraticGcomp = quadratic.methods.find((method) => method.id === "g-computation")!;
    const linearOverlay = computeDoseResponseCurves(document.graph, document.simulation, result, { x: "Dose", y: "Recovery" }, { adjustedCurve: { grid: linear.grid, values: linearGcomp.curve } })!;
    const quadraticOverlay = computeDoseResponseCurves(document.graph, document.simulation, result, { x: "Dose", y: "Recovery" }, { adjustedCurve: { grid: quadratic.grid, values: quadraticGcomp.curve } })!;
    expect(quadraticOverlay.adjusted).not.toEqual(linearOverlay.adjusted);

    const maxDifference = quadraticGcomp.curve.reduce(
      (largest, value, index) => Math.max(largest, Math.abs(value - quadraticOverlay.adjusted![index]!)),
      0
    );
    expect(maxDifference).toBeLessThan(0.01);
  });
});
