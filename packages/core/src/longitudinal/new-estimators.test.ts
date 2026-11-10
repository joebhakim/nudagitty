import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import { analyzeAdjustment, deriveAdjustmentSpec } from "./index";

// The three choosable estimators added alongside the nonparametric g-methods.
function run(id: string, markAdjusted?: string) {
  const document = legacyExampleFixture(id);
  if (!document) throw new Error(`missing ${id}`);
  if (markAdjusted) {
    const node = document.graph.nodes.find((n) => n.id === markAdjusted)!;
    node.roles = { ...node.roles, adjusted: true };
  }
  const spec = deriveAdjustmentSpec(document)!;
  const comparison = analyzeAdjustment(document, spec)!;
  const get = (k: string) => comparison.estimates.find((e) => e.id === k)?.estimate ?? null;
  return { get, ids: comparison.estimates.map((e) => e.id) };
}

describe("matching / outcome-regression / AIPW estimators", () => {
  it("all three appear in the panel", () => {
    const { ids } = run("simpson-severity", "Severity");
    expect(ids).toContain("outcome_regression");
    expect(ids).toContain("matching");
    expect(ids).toContain("aipw");
  }, 20000);

  it("Simpson: all three flip the crude sign (adjusting reveals treatment helps)", () => {
    const { get } = run("simpson-severity", "Severity");
    expect(get("naive")!).toBeLessThan(0); // crude looks harmful
    for (const method of ["outcome_regression", "matching", "aipw"] as const) {
      expect(get(method)!, method).toBeGreaterThan(0); // adjusted: helpful, like the do() truth
    }
  }, 20000);

  it("declines censored-data methods that do not implement censoring adjustment", () => {
    const { get } = run("what-if-nhefs-mortality-survival");
    for (const method of ["matching", "aipw", "outcome_regression"]) expect(get(method)).toBeNull();
  });

  it("continuous outcome (weight gain): estimators agree within reason", () => {
    const { get } = run("what-if-weight-gain-g-estimation");
    for (const method of ["outcome_regression", "matching", "aipw"] as const) {
      expect(Math.abs(get(method)! - get("g_formula")!), method).toBeLessThan(0.5);
    }
  }, 20000);
});
