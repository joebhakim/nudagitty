import { describe, expect, it } from "vitest";
import { RESPONSE_LAW_OPTIONS, responseLawId, responseLawOption, responseLawOptionsByFamily } from "./generationSemantics";

describe("response-law catalogue", () => {
  it("offers model laws grouped by outcome family", () => {
    expect(responseLawOptionsByFamily().find((group) => group.family === "binary")?.options.map((option) => option.id))
      .toEqual(["bernoulli_logit", "bernoulli_noisy_or"]);
    expect(responseLawOptionsByFamily().find((group) => group.family === "semicontinuous")?.options).toHaveLength(2);
  });

  it("uses the complete response equation as the selectable value", () => {
    expect(RESPONSE_LAW_OPTIONS.find((option) => option.id === "deterministic")?.equation)
      .toBe("Y = η (deterministic)");
    expect(RESPONSE_LAW_OPTIONS.find((option) => option.id === "bernoulli_logit")?.equation)
      .toBe("Y ~ Bernoulli(p = logistic(η))");
    expect(RESPONSE_LAW_OPTIONS.find((option) => option.id === "normal")?.equation)
      .toBe("Y ~ Normal(mean = η, sd = σ)");
    expect(RESPONSE_LAW_OPTIONS.find((option) => option.id === "two_part_gamma")?.equation)
      .toContain("Gamma(shape = k, scale = m)");
    expect(responseLawId({ kind: "bernoulli", probability: "noisy_or" })).toBe("bernoulli_noisy_or");
    expect(responseLawOption({ kind: "normal", sd: 3 })?.family).toBe("continuous");
  });
});
