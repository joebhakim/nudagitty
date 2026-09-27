import { analyzeGraph, legacyExampleDocument, runSimulation } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { computeStructuralDiagnosis } from "./modules";

describe("computeStructuralDiagnosis on Lord's paradox", () => {
  it("reads the gain-score pattern as an estimand split (Lord's), not generic confounding", () => {
    const document = legacyExampleDocument("lords-paradox");
    if (!document) throw new Error("missing");
    const simulation = runSimulation(document.graph, document.simulation);
    const analysis = analyzeGraph(document.graph);
    const out = computeStructuralDiagnosis({ analysis, document, simulation });
    if (!out) throw new Error("no diagnosis");

    // gain-score pattern detected (Pretest shares the Posttest unit) => estimand split
    expect(out.badge).toBe("estimand split");
    const labels = out.metrics.map((metric) => metric.label);
    expect(labels).toContain("crude contrast");
    expect(labels).toContain("simulated do() benchmark");
    expect(labels).toContain("change-score (gain)");
    expect(out.conclusion).toContain("Lord's paradox");
    expect(out.conclusion).toContain("change score");
    // The result keeps the target and next action, not a machine-role dump.
    const bullets = Object.fromEntries(out.bullets.map((bullet) => [bullet.label, bullet.text]));
    expect(bullets.Estimand).toContain("pretest score");
    expect(bullets.Action).toContain("Choose the estimand");
    expect(bullets.Structure).toBeUndefined();
  });

  it("does not claim partial adjustment identifies the policy example", () => {
    const document = legacyExampleDocument("policy-event-study");
    if (!document) throw new Error("missing");
    const simulation = runSimulation(document.graph, document.simulation);
    const analysis = analyzeGraph(document.graph);
    const out = computeStructuralDiagnosis({ analysis, document, simulation });
    if (!out) throw new Error("no diagnosis");

    expect(analysis.totalEffect.valid).toBe(false);
    expect(out.badge).toBe("not identified");
    expect(out.conclusion).toContain("Effect not identified");
    expect(out.conclusion).not.toContain("Adjusting identifies");
    expect(out.metrics.map((metric) => metric.label)).toContain("simulated do() benchmark");
    const bullets = Object.fromEntries(out.bullets.map((bullet) => [bullet.label, bullet.text]));
    expect(bullets.Estimand).toContain("donor pool quality");
    expect(bullets.Action).toContain("current set");
  });
});
