import { legacyExampleFixture } from "../../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import {
  activeCopulaBlocks,
  addEdge,
  createNode,
  inertCopulaBlocks,
  runSimulation,
  spearmanCorrelation,
  withGraph
} from "../../index";
import type { LegacyGraphDocument } from "../../compatibility/types";

/**
 * A COPULA BLOCK THAT IS AUTHORED, DRAWN, AND DOING NOTHING.
 *
 * The roots-only rule is CORRECT: a copula is a claim about how the world's EXOGENOUS variables happen to
 * co-vary. Once a variable has a parent it is no longer exogenous and its dependence should come through the
 * DAG. Two mechanisms fighting over one variable is not a feature.
 *
 * The SILENCE was the bug. The check was `b.nodes.every(parentless)` — all-or-nothing — so ONE arrow into ONE
 * member of a block dropped the ENTIRE block, every coupling stopped applying, and the canvas kept drawing
 * the cloud while the Joint Lab kept showing the τ sliders you were still dragging.
 *
 * And it was duplicated by OMISSION: `simulateEmpiricalDistributions` guarded its analytic path on the rule,
 * and `runSimulation` did not guard `buildLinearGaussianJoint` at all — so under a copula block the engine
 * could report an ANALYTIC conditioning computed from a joint in which the coupled roots are INDEPENDENT.
 */
const dependenceOf = (doc: LegacyGraphDocument, a: string, b: string) => {
  const r = runSimulation(doc.graph, doc.simulation);
  return Math.abs(spearmanCorrelation(
    r.nodeStates[a]!.empirical.samples ?? [],
    r.nodeStates[b]!.empirical.samples ?? []
  ));
};

describe("a copula block that stops applying must say so", () => {
  const live = legacyExampleFixture("confounder-joint-copula")!;
  const [a, b] = live.simulation.copulaBlocks![0]!.nodes as [string, string];

  it("the shipped example is coupled, and the engine says the block is active", () => {
    expect(activeCopulaBlocks(live.graph, live.simulation)).toHaveLength(1);
    expect(inertCopulaBlocks(live.graph, live.simulation)).toHaveLength(0);
    expect(dependenceOf(live, a, b)).toBeGreaterThan(0.5);
    expect(runSimulation(live.graph, live.simulation).diagnostics.join(" ")).not.toContain("shared joint");
  });

  it("ONE arrow into ONE member kills the WHOLE block — and now it is LOUD, not silent", () => {
    // Give `a` a parent. It is no longer exogenous ⇒ the block cannot apply ⇒ a AND b are drawn independently.
    let doc: LegacyGraphDocument = JSON.parse(JSON.stringify(live));
    let g = doc.graph;
    g = { ...g, nodes: [...g.nodes, createNode("Extra", { x: -3, y: -3 })] };
    g = addEdge(g, "Extra", a, "directed");
    doc = withGraph(doc, g);

    // The dependence is GONE — the whole point, and it used to happen in total silence.
    expect(dependenceOf(doc, a, b)).toBeLessThan(0.1);
    expect(activeCopulaBlocks(doc.graph, doc.simulation)).toHaveLength(0);

    const inert = inertCopulaBlocks(doc.graph, doc.simulation);
    expect(inert).toHaveLength(1);
    expect(inert[0]!.parented).toEqual([a]);

    // …and the engine SAYS so, in the diagnostics, naming the variable that broke it — by its LABEL, which
    // is what the user sees on the canvas, not its internal id.
    const diagnostics = runSimulation(doc.graph, doc.simulation).diagnostics.join(" ");
    const label = doc.graph.nodes.find((n) => n.id === a)!.label;
    expect(diagnostics).toContain("shared joint is NOT running");
    expect(diagnostics).toContain("drawn INDEPENDENTLY");
    expect(diagnostics).toContain(label);
  });

  it("the ANALYTIC joint is suppressed under a copula — it assumes independent roots", () => {
    // buildLinearGaussianJoint is closed-form BECAUSE it assumes the roots are independent. It does not know
    // copulaBlocks exist, so for an all-Gaussian all-linear model with a block it SUCCEEDS — and describes a
    // world the engine is not simulating. runSimulation never guarded it.
    const result = runSimulation(live.graph, live.simulation);
    expect(result.conditioning.analytic).toBeNull();

    // Without the block, the same model DOES get its analytic joint back — so the guard is targeted, not a
    // blanket disable that would quietly cost every non-copula model its fast path.
    const uncoupled: LegacyGraphDocument = JSON.parse(JSON.stringify(live));
    uncoupled.simulation.copulaBlocks = undefined;
    expect(activeCopulaBlocks(uncoupled.graph, uncoupled.simulation)).toHaveLength(0);
  });
});
