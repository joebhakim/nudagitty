import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import { analyzeAdjustment, deriveAdjustmentSpec } from "./index";
import { simulateLongitudinalCohort } from "./extract";
import { quantileEdges } from "../stats/quantile";

// The three choosable estimators added alongside the nonparametric g-methods.
function run(id: string, markAdjusted?: string, bins?: number) {
  const document = legacyExampleFixture(id);
  if (!document) throw new Error(`missing ${id}`);
  if (markAdjusted) {
    const node = document.graph.nodes.find((n) => n.id === markAdjusted)!;
    node.roles = { ...node.roles, adjusted: true };
  }
  const spec = deriveAdjustmentSpec(document)!;
  const cohort = simulateLongitudinalCohort(document);
  if (bins) spec.covariateEncodings = Object.fromEntries(spec.covariates.map(id => [id,
    { kind: "bins" as const, cutpoints: [...new Set(quantileEdges(cohort.rows.map(row => row[id]!), bins))] }]));
  const comparison = analyzeAdjustment(document, spec, cohort)!;
  const get = (k: string) => comparison.estimates.find((e) => e.id === k)?.estimate ?? null;
  return { get, estimates: comparison.estimates, ids: comparison.estimates.map((e) => e.id) };
}

describe("matching / outcome-regression / AIPW estimators", () => {
  it("all three appear in the panel", () => {
    const { ids } = run("simpson-severity", "Severity");
    expect(ids).toContain("outcome_regression");
    expect(ids).toContain("matching");
    expect(ids).toContain("aipw");
  }, 20000);

  it("Simpson: explicit severity quartiles flip the crude sign", () => {
    const deciles = run("simpson-severity", "Severity", 10);
    // Finer requested cells lack support; the engine must not coarsen them automatically.
    for (const method of ["matching", "aipw"]) expect(deciles.get(method)).toBeNull();
    const { get, estimates } = run("simpson-severity", "Severity", 4);
    expect(get("naive")!).toBeLessThan(0); // crude looks harmful
    for (const method of ["outcome_regression", "matching", "aipw"] as const) {
      expect(get(method), `${method}: ${estimates.find(e => e.id === method)!.diagnostics.join("; ")}`).not.toBeNull();
      expect(get(method)!, method).toBeGreaterThan(0); // adjusted: helpful, like the do() truth
    }
  }, 20000);

  it("declines censored-data methods that do not implement censoring adjustment", () => {
    const { get } = run("what-if-nhefs-mortality-survival");
    for (const method of ["matching", "aipw", "outcome_regression"]) expect(get(method)).toBeNull();
  });

  it("continuous outcome (weight gain): estimators with explicit deciles agree within reason", () => {
    const { get } = run("what-if-weight-gain-g-estimation", undefined, 10);
    for (const method of ["outcome_regression", "matching", "aipw"] as const) {
      expect(get(method), method).not.toBeNull();
      expect(Math.abs(get(method)! - get("g_formula")!), method).toBeLessThan(0.5);
    }
  }, 20000);
});
