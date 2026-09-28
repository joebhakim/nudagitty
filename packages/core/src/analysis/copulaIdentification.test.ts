import { describe, expect, it } from "vitest";
import {
  prepareDocument,
  setBinaryVariable,
  setContinuousVariable,
  setExampleSampleSize,
  setLinearCoefficient,
  setLogitNode,
  setNode
} from "../examples/builders";
import { parseModel } from "../graph/parser";
import { analyzeAdjustment, analyzeGraph, deriveAdjustmentSpec, runSimulation, spearmanCorrelation } from "../index";
import { setCopulaBlock } from "../model/sources/copulaCommands";
import { simpleEdge } from "../stats/copula/vine";
import type { CopulaBlock } from "../stats/copula/types";
import type { LegacyGraphDocument } from "../compatibility/types";

/**
 * A COPULA CREATES CONFOUNDING. THE IDENTIFICATION LAYER MUST SEE IT.
 *
 * A coupling IS a latent common cause — the engine has always said so (a do() on a coupled node severs its
 * coupling "because the copula is a latent common cause"). But the GRAPH contained no such cause, and
 * analysis.ts reads the graph. So the copula opened backdoor paths that identification could not see.
 *
 * The setup is embarrassingly ordinary, and that is what makes it dangerous:
 *
 *      X1 → T        X1 predicts treatment only
 *      X2 → Y        X2 predicts outcome only
 *      T  → Y        the effect: +1.0
 *      X1 ⟷ X2       a copula coupling
 *
 * NEITHER X1 NOR X2 IS INDIVIDUALLY A CONFOUNDER. X1 does not touch Y; X2 does not touch T. So the DAG
 * correctly reports no backdoor path FOR THE GRAPH IT CAN SEE — and is wrong, because the true graph is
 *
 *      T ← X1 ← U → X2 → Y
 *
 * which is wide open. Measured, before the joint source existed:
 *
 *      DAG's adjustment set   []
 *      truth (do-oracle)      +1.000
 *      AIPW using that set    +3.352      ← a 235% bias, inherited by every estimator
 *      adjust [X1] instead    +1.027      ← the fix was one variable away, and nothing said so
 *      adjust [X2] instead    +1.001
 */
const CODE = `dag {
  X1 [pos="-1,-1"]
  X2 [pos="1,-1"]
  T [exposure,pos="-1,0"]
  Y [outcome,pos="1,0"]
  X1 -> T
  X2 -> Y
  T -> Y
}`;

function build(tau: number, withSource: boolean): LegacyGraphDocument {
  const doc = prepareDocument(parseModel(CODE, "ident").document, 4);
  setExampleSampleSize(doc, 8000);
  setContinuousVariable(doc, "X1", "predicts treatment only", "z");
  setContinuousVariable(doc, "X2", "predicts outcome only", "z");
  setBinaryVariable(doc, "T", "treatment", "treated");
  setContinuousVariable(doc, "Y", "outcome", "y");
  setNode(doc, "X1", { distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
  setNode(doc, "X2", { distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
  setLogitNode(doc, "T", 0);
  setLinearCoefficient(doc, "X1", "T", 2.0);
  setNode(doc, "Y", { intercept: 0, noise: { kind: "normal", mean: 0, sd: 0.5 } });
  setLinearCoefficient(doc, "X2", "Y", 2.0);
  setLinearCoefficient(doc, "T", "Y", 1.0);          // THE TRUTH
  const block: CopulaBlock = { id: "cov", nodes: ["X1", "X2"], order: [0, 1], edges: [[simpleEdge("gaussian", tau)]], depth: 1 };
  // setCopulaBlock now ALWAYS attaches the joint source — you can no longer create a coupling the
  // identification layer cannot see. So the "before" state has to be built by hand, which is exactly what it
  // is: a LEGACY block, from a share link written before the latent existed. Those still simulate correctly;
  // they are just invisible to identification, which is the bug this phase exists to kill.
  if (!withSource) {
    return { ...doc, simulation: { ...doc.simulation, copulaBlocks: [block] } };
  }
  return setCopulaBlock(doc, block);
}

const oracle = (doc: LegacyGraphDocument) => {
  const at = (v: number) => runSimulation(doc.graph, { ...doc.simulation, seed: 4, overrides: { T: v } }).nodeStates["Y"]!.empirical.mean ?? NaN;
  return at(1) - at(0);
};
const estimate = (doc: LegacyGraphDocument, id: "naive" | "aipw" | "outcome_regression") => {
  const spec = deriveAdjustmentSpec(doc)!;
  return { spec, value: analyzeAdjustment(doc, spec)!.estimates.find((e) => e.id === id)!.estimate };
};

describe("a copula's latent common cause is IN THE GRAPH", () => {
  it("the coupling still generates the dependence — the joint source does not change the DGP", () => {
    const withSrc = build(0.8, true);
    const r = runSimulation(withSrc.graph, withSrc.simulation);
    const rho = spearmanCorrelation(r.nodeStates["X1"]!.empirical.samples ?? [], r.nodeStates["X2"]!.empirical.samples ?? []);
    expect(Math.abs(rho)).toBeGreaterThan(0.7);              // τ=0.8 ⇒ Spearman ≈ 0.93
    expect(oracle(withSrc)).toBeCloseTo(1.0, 1);             // …and the truth is still +1.0
  }, 60000);

  it("WITHOUT the joint source the DAG sees NO CONFOUNDING — and the estimator is 235% wrong", () => {
    const doc = build(0.8, false);
    // There is no path from T to Y through X1 and X2 in this graph, because there is nothing joining them.
    expect(analyzeGraph(doc.graph).biasingPaths).toEqual([]);   // "no confounding"
    expect(estimate(doc, "aipw").value!).toBeGreaterThan(3);    // +3.35 against a truth of +1.0
  }, 60000);

  it("WITH it, the backdoor T ← X1 ← U → X2 → Y is VISIBLE — the app stops saying 'no confounding'", () => {
    const doc = build(0.8, true);
    const biasing = analyzeGraph(doc.graph).biasingPaths;
    expect(biasing.length).toBeGreaterThan(0);
    // …and it is the RIGHT path: through the latent, via both coupled variables.
    const path = biasing.find((p) => p.includes("X1") && p.includes("X2"))!;
    expect(path).toBeDefined();
    expect(path.some((id) => id.startsWith("joint:"))).toBe(true);
  }, 60000);

  it("…and ADJUSTING as the DAG now advises recovers the truth: +3.352 → +1.00", () => {
    // The app never adjusts FOR you — deriveAdjustmentSpec uses the nodes the user marked `adjusted`. The
    // whole value of the fix is that it now TELLS you to, instead of reporting no confounding at all.
    const doc = build(0.8, true);
    const adjusted: LegacyGraphDocument = {
      ...doc,
      graph: { ...doc.graph, nodes: doc.graph.nodes.map((n) => (n.id === "X1" ? { ...n, roles: { ...n.roles, adjusted: true } } : n)) }
    };
    const { spec, value } = estimate(adjusted, "aipw");
    expect(spec.covariates).toContain("X1");
    expect(value!).toBeCloseTo(1.0, 0);                        // was +3.352
    expect(Math.abs(value! - oracle(adjusted))).toBeLessThan(0.3);
    expect(estimate(adjusted, "outcome_regression").value!).toBeCloseTo(1.0, 0);

    // …and the backdoor is now CLOSED, so the app stops warning about it.
    expect(analyzeGraph(adjusted.graph).biasingPaths).toEqual([]);
  }, 60000);

  it("a block at τ=0 is not a confounder in FACT — but the latent still reports the path", () => {
    // Honest about the approximation: the structural claim ("these share a hidden cause") is made by the
    // GRAPH, and the graph does not know the coupling strength. At τ=0 the path is open structurally and
    // empty numerically. That is conservative — it over-warns, and can never MISS confounding.
    const doc = build(0, true);
    expect(analyzeGraph(doc.graph).biasingPaths.length).toBeGreaterThan(0);   // still warns…
    expect(estimate(doc, "aipw").value!).toBeCloseTo(1.0, 0);                 // …though nothing was wrong
  }, 60000);
});
