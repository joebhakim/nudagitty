import { describe, expect, it } from "vitest";
import {
  allowedNoiseKinds,
  canonicalCombiner,
  defaultNoiseForModel,
  responseDrawNote,
  responseFormOptions,
  responseFormSummary,
  selectedResponseForm
} from "./generationSemantics";

describe("generation control semantics", () => {
  it("keeps family and legitimate response forms on one surface", () => {
    expect(responseFormOptions("binary").map((option) => option.kind)).toEqual(["bernoulli_logit", "noisy_or"]);
    expect(responseFormOptions("semicontinuous").map((option) => option.kind)).toEqual(["gamma_log", "positive_softplus"]);
    expect(responseFormOptions("binary")[0]?.equation).toContain("σ(η)");
    expect(selectedResponseForm("count", "bounded_logistic")).toBe("poisson_log");
    expect(canonicalCombiner("proportion")).toBe("bounded_logistic");
    expect(responseFormSummary("count", "poisson_log")).toContain("Poisson");
  });

  it("distinguishes response-draw stochasticity from a separate disturbance law", () => {
    expect(responseDrawNote("binary")).toContain("No separate ε distribution");
    expect(responseDrawNote("count")).toContain("Poisson");
    expect(responseDrawNote("continuous")).toBeNull();
    expect(allowedNoiseKinds("continuous", "additive")).toEqual(["normal", "constant"]);
  });

  it("uses Gamma amount noise only for the levels/softplus positive model", () => {
    expect(allowedNoiseKinds("semicontinuous", "positive_softplus")).toEqual(["gamma", "constant"]);
    expect(allowedNoiseKinds("positive", "positive_softplus")).toEqual(["normal", "constant"]);
    expect(defaultNoiseForModel("semicontinuous", "positive_softplus")).toEqual({ kind: "gamma", shape: 2, scale: 0.5 });
    expect(defaultNoiseForModel("semicontinuous", "gamma_log")).toEqual({ kind: "normal", mean: 0, sd: 1 });
  });
});
