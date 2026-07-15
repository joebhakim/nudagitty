import { describe, it, expect } from "vitest";
import { exampleDocument } from "./examples";
import { runSimulation, analyzeGraph, deriveAdjustmentSpec, analyzeAdjustment, spearmanCorrelation, dependenceState, copulaCorrelation } from "./index";

/**
 * The four greenfield dependence examples — one per capability the redesign unlocked. These lock the LOAD-
 * BEARING claim of each, so a future change to the copula engine that quietly breaks the teaching point
 * fails here rather than in a user's face.
 */
describe("the dependence examples teach what they claim", () => {
  it("INVISIBLE CONFOUNDER: the copula opens a backdoor the DAG now SEES", () => {
    const doc = exampleDocument("copula-hidden-confounder")!;
    // The backdoor Treatment ← Provider ← joint → Frailty → Outcome is a path the identification layer lists.
    const path = analyzeGraph(doc.graph).biasingPaths.find((p) => p.includes("Provider") && p.includes("Frailty"));
    expect(path).toBeDefined();
    expect(path!.some((id) => id.startsWith("joint:"))).toBe(true);
    // Unadjusted, the estimator is badly biased; the true effect is +1.0.
    const spec = deriveAdjustmentSpec(doc)!;
    const aipw = analyzeAdjustment(doc, spec)!.estimates.find((e) => e.id === "aipw")!.estimate!;
    expect(aipw).toBeGreaterThan(2.5);   // ≈ +3.23 vs truth +1.0
  }, 60000);

  it("TAIL & OVERLAP: matched τ, but Clayton loads more mass into the joint-low corner", () => {
    const doc = exampleDocument("tail-overlap-positivity")!;
    const r = runSimulation(doc.graph, doc.simulation);
    const A = r.nodeStates["Risk_A"]!.empirical.samples ?? [], B = r.nodeStates["Risk_B"]!.empirical.samples ?? [];
    // It is genuinely coupled…
    expect(Math.abs(spearmanCorrelation(A, B))).toBeGreaterThan(0.8);
    // …and lower-tail: the joint-low corner is denser than a product of the marginals would give (15%×15% =
    // 2.25% ⇒ ~135 of 6000; Clayton concentrates far more there).
    const qa = [...A].sort((x, y) => x - y)[Math.floor(A.length * 0.15)]!;
    const qb = [...B].sort((x, y) => x - y)[Math.floor(B.length * 0.15)]!;
    const corner = A.filter((a, i) => a < qa && (B[i] ?? 0) < qb).length;
    expect(corner).toBeGreaterThan(2.25 / 100 * A.length * 1.5);   // ≥50% over independence
  }, 60000);

  it("FIT-THEN-PERTURB: the joint is FITTED, and the ρ knob is live", () => {
    const doc = exampleDocument("fit-joint-perturb")!;
    const state = dependenceState(doc)!;
    expect(state.provenance).toBe("fitted");
    expect(state.fittedFrom).toBe("lalonde-obs");
    // A 2-covariate fit is rung 1, so the single ρ knob is meaningful — and it recovered the real negative
    // coupling, not a guess.
    expect(state.rung).toBe(1);
    expect(copulaCorrelation(doc)!).toBeLessThan(0);   // LaLonde age~education is negatively coupled
  }, 60000);

  it("HIDDEN DEPENDENCE: pooled ≈ 0, within-regime ≈ ±0.8 — a single number can't see it", () => {
    const doc = exampleDocument("regime-hidden-dependence")!;
    expect(dependenceState(doc)!.rung).toBe(4);   // moderated τ
    const r = runSimulation(doc.graph, doc.simulation);
    const A = r.nodeStates["Conf_A"]!.empirical.samples ?? [], B = r.nodeStates["Conf_B"]!.empirical.samples ?? [], R = r.nodeStates["Regime"]!.empirical.samples ?? [];
    const within = (v: number) => {
      const a: number[] = [], b: number[] = [];
      A.forEach((x, i) => { if (R[i] === v) { a.push(x); b.push(B[i]!); } });
      return spearmanCorrelation(a, b);
    };
    expect(Math.abs(spearmanCorrelation(A, B))).toBeLessThan(0.1);   // POOLED: looks independent
    expect(within(0)).toBeLessThan(-0.7);                             // …but strongly −
    expect(within(1)).toBeGreaterThan(0.7);                          // …and strongly + within regimes
  }, 60000);
});
