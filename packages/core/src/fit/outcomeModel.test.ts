import { describe, expect, it } from "vitest";
import type { LongitudinalCohort } from "../longitudinal/index";
import type { OutcomeModelSpec, OutcomeTermSpec } from "./outcomeModel";
import { compatibleOutcomeResponses, fitOutcomeModelSpec, nodeModelRef } from "./outcomeModel";

const target = nodeModelRef("Y");
const term = (id: string, role: OutcomeTermSpec["role"], basis: OutcomeTermSpec["basis"]): OutcomeTermSpec => ({
  predictor: nodeModelRef(id), target, role, basis
});
const spec = (terms: OutcomeTermSpec[], patch: Partial<OutcomeModelSpec> = {}): OutcomeModelSpec => ({
  version: 1,
  exposure: nodeModelRef("X"),
  outcome: target,
  response: { family: "gaussian", link: "identity" },
  terms,
  modifiers: [],
  engine: "parametric",
  ...patch
});
const cohort = (rows: Array<Record<string, number>>): LongitudinalCohort => ({
  result: {} as LongitudinalCohort["result"],
  rows,
  weights: rows.map(() => 1),
  sampleSize: rows.length
});

describe("compositional outcome-model compiler", () => {
  it("does not silently initialize ordinal or proportion outcomes as Gaussian", () => {
    expect(compatibleOutcomeResponses("ordinal")).toEqual(["unsupported"]);
    expect(compatibleOutcomeResponses("proportion")).toEqual(["unsupported", "gaussian_identity"]);
  });

  it("resolves C1 quadratic without silently changing linear C2", () => {
    const rows = Array.from({ length: 80 }, (_, index) => {
      const x = index % 2;
      const c1 = index / 10 - 4;
      const c2 = (index % 9) - 4;
      return { X: x, C1: c1, C2: c2, Y: 2 * x + 3 * c1 + 4 * c1 ** 2 - c2 };
    });
    const fitted = fitOutcomeModelSpec(cohort(rows), spec([
      term("X", "exposure", { kind: "categorical" }),
      term("C1", "adjustment", { kind: "quadratic" }),
      term("C2", "adjustment", { kind: "linear" })
    ]));
    expect(fitted.ok).toBe(true);
    if (!fitted.ok) return;
    expect(fitted.model.resolvedTerms.find((item) => item.predictor === "C1")?.columns).toEqual(["C1", "C1^2"]);
    expect(fitted.model.resolvedTerms.find((item) => item.predictor === "C2")?.columns).toEqual(["C2"]);
    expect(fitted.model.predict(rows[20]!, new Map([["X", 1]])) - fitted.model.predict(rows[20]!, new Map([["X", 0]]))).toBeCloseTo(2, 5);
  });

  it("refuses redundant Gaussian predictors instead of adding a hidden penalty", () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      X: index % 2, C1: index, C2: 2 * index, Y: 1 + 3 * (index % 2) + index
    }));
    const fitted = fitOutcomeModelSpec(cohort(rows), spec([
      term("X", "exposure", { kind: "categorical" }),
      term("C1", "adjustment", { kind: "linear" }),
      term("C2", "adjustment", { kind: "linear" })
    ]));
    expect(fitted.ok).toBe(false);
    if (!fitted.ok) {
      expect(fitted.reason).toContain("rank-deficient");
      expect(fitted.diagnostics[0]?.kind).toBe("refusal");
    }
  });

  it("keeps nuisance shape separate from a quadratic effect modifier", () => {
    const rows = Array.from({ length: 120 }, (_, index) => {
      const x = index % 2;
      const c = (index % 15) / 3 - 2;
      return { X: x, C: c, Y: 1 + c + x * (2 + 3 * c ** 2) };
    });
    const modelSpec = spec([
      term("X", "exposure", { kind: "categorical" }),
      term("C", "adjustment", { kind: "linear" })
    ], {
      modifiers: [{ modifier: nodeModelRef("C"), modifies: { predictor: nodeModelRef("X"), target }, basis: { kind: "quadratic" } }]
    });
    const fitted = fitOutcomeModelSpec(cohort(rows), modelSpec);
    expect(fitted.ok).toBe(true);
    if (!fitted.ok) return;
    const effectAt = (c: number) => fitted.model.predict({ X: 0, C: c }, new Map([["X", 1]])) - fitted.model.predict({ X: 0, C: c }, new Map([["X", 0]]));
    expect(effectAt(0)).toBeCloseTo(2, 4);
    expect(effectAt(2)).toBeCloseTo(14, 4);
    expect(fitted.model.resolvedTerms.find((item) => item.predictor === "C")?.columns).toEqual(["C"]);
  });

  it("stores deterministic resolved knots for restricted cubic splines", () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ X: index / 10, Y: Math.sin(index / 10) }));
    const spline = { kind: "restricted_cubic_spline" as const, degreesOfFreedom: 4, knots: { kind: "quantiles" as const, probabilities: [0.05, 0.275, 0.5, 0.725, 0.95] } };
    const first = fitOutcomeModelSpec(cohort(rows), spec([term("X", "exposure", spline)]));
    const second = fitOutcomeModelSpec(cohort(rows), spec([term("X", "exposure", spline)]));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.model.resolvedTerms[0]?.knots).toEqual(second.model.resolvedTerms[0]?.knots);
    expect(first.model.resolvedTerms[0]?.columns).toHaveLength(4);
  });

  it("refuses an incompatible response instead of silently fitting another family", () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({ X: index % 2, Y: index % 3 }));
    const fitted = fitOutcomeModelSpec(cohort(rows), spec([term("X", "exposure", { kind: "categorical" })], {
      response: { family: "bernoulli", link: "logit" }
    }));
    expect(fitted.ok).toBe(false);
    if (fitted.ok) return;
    expect(fitted.reason).toContain("[0,1]");
    expect(fitted.diagnostics[0]?.kind).toBe("refusal");
  });

  it("makes an unimplemented outcome support an explicit refusal", () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({ X: index % 2, Y: index % 4 }));
    const fitted = fitOutcomeModelSpec(cohort(rows), spec([term("X", "exposure", { kind: "categorical" })], {
      response: { family: "unsupported", reason: "Ordinal outcome regression is not implemented." }
    }));
    expect(fitted.ok).toBe(false);
    if (!fitted.ok) expect(fitted.reason).toContain("Ordinal");
  });

  it("returns count-model predictions on the natural mean scale", () => {
    const rows = Array.from({ length: 80 }, (_, index) => {
      const x = index % 4;
      return { X: x, Y: Math.exp(0.2 + 0.3 * x) };
    });
    const fitted = fitOutcomeModelSpec(cohort(rows), spec([term("X", "exposure", { kind: "linear" })], {
      response: { family: "poisson", link: "log" }
    }));
    expect(fitted.ok).toBe(true);
    if (!fitted.ok) return;
    expect(fitted.model.predict(rows[0]!, new Map([["X", 3]]))).toBeCloseTo(Math.exp(1.1), 3);
  });
});
