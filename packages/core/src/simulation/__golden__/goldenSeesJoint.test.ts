import { legacyExampleFixture } from "../../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import { copulaCorrelation, setCopulaBlock, setCopulaCorrelation } from "../../model/sources/copulaCommands";
import { runSimulation } from "../index";
import { simpleEdge } from "../../stats/copula/vine";
import type { CopulaBlock } from "../../stats/copula/types";
import type { LegacyGraphDocument } from "../../compatibility/types";
import { jointFingerprint } from "./jointFingerprint";

/**
 * THE MUTATION TEST — the exit criterion for "the golden net can see the joint".
 *
 * A characterisation net is only worth what its worst blind spot allows. This one had a big one: it locked
 * MARGINALS and DO-CONTRASTS, and *both of those are invariant to the dependence layer*.
 *
 *   - marginals survive any copula change (NORTA maps a uniform through the node's own distribution — this
 *     is literally what Sklar's theorem promises);
 *   - do-contrasts survive any copula change (g-computation is invariant to the joint of the confounders —
 *     `copulaBlock.test.ts` asserts this deliberately).
 *
 * So you could DELETE THE ENTIRE DEPENDENCE LAYER — set every τ to zero — and the old net would have moved
 * only in Monte-Carlo noise at the third decimal. A reviewer would `-u` it and never know.
 *
 * This test kills the copula and asserts:
 *   1. the JOINT fingerprint changes — loudly, so the net now catches it;
 *   2. the MARGINALS barely move — proving the old net really was blind, and that this is not paranoia.
 *
 * If (1) ever stops holding, the net has gone blind again and the redesign is unguarded. Do not delete this.
 */
const spearman = (doc: LegacyGraphDocument, a: string, b: string) => {
  const result = runSimulation(doc.graph, doc.simulation);
  const fp = jointFingerprint(doc.graph, result);
  return fp[`${a}~${b}`] ?? fp[`${b}~${a}`] ?? 0;
};
const meanOf = (doc: LegacyGraphDocument, id: string) =>
  runSimulation(doc.graph, doc.simulation).nodeStates[id]!.empirical.mean ?? NaN;
const sdOf = (doc: LegacyGraphDocument, id: string) =>
  Math.sqrt(runSimulation(doc.graph, doc.simulation).nodeStates[id]!.empirical.variance ?? NaN);

describe("the golden net can SEE a dependence regression", () => {
  it("VINE: killing the copula (τ → 0) moves the joint, and barely moves the marginals", () => {
    const live = legacyExampleFixture("confounder-joint-copula")!;
    const block = live.simulation.copulaBlocks![0]!;
    const [a, b] = [block.nodes[0]!, block.nodes[1]!];

    // The mutation: same block, same everything, τ = 0. The dependence layer is now a no-op.
    const dead: CopulaBlock = { ...block, edges: [[simpleEdge("gaussian", 0)]] };
    const killed = setCopulaBlock(JSON.parse(JSON.stringify(live)) as LegacyGraphDocument, dead);

    const before = spearman(live, a, b);
    const after = spearman(killed, a, b);
    expect(Math.abs(before)).toBeGreaterThan(0.4);   // the live example really is coupled (τ = 0.5)
    expect(Math.abs(after)).toBeLessThan(0.05);      // …and the mutant really is not
    expect(Math.abs(before - after)).toBeGreaterThan(0.4);   // ⇒ THE NET SEES IT

    // …and here is why it did NOT see it before. The marginals are essentially untouched by the mutation.
    for (const id of [a, b]) {
      const dm = Math.abs(meanOf(live, id) - meanOf(killed, id));
      const ds = Math.abs(sdOf(live, id) - sdOf(killed, id));
      expect(dm).toBeLessThan(0.1);   // NORTA preserves the marginal through ANY copula
      expect(ds).toBeLessThan(0.1);
    }
  }, 60000);

  it("ONE-FACTOR: dropping ρ to 0 moves the joint, and barely moves the marginals", () => {
    const live = legacyExampleFixture("positivity-correlated-confounders")!;
    expect(copulaCorrelation(live)).toBeGreaterThan(0.8);          // λ = 0.95 ⇒ ρ ≈ 0.90
    const killed = setCopulaCorrelation(live, 0);

    const before = spearman(live, "Confounder_A", "Confounder_B");
    const after = spearman(killed, "Confounder_A", "Confounder_B");
    expect(Math.abs(before)).toBeGreaterThan(0.8);
    expect(Math.abs(after)).toBeLessThan(0.05);
    expect(Math.abs(before - after)).toBeGreaterThan(0.8);         // ⇒ THE NET SEES IT

    for (const id of ["Confounder_A", "Confounder_B"]) {
      expect(Math.abs(meanOf(live, id) - meanOf(killed, id))).toBeLessThan(0.15);
      expect(Math.abs(sdOf(live, id) - sdOf(killed, id))).toBeLessThan(0.15);
    }
  }, 60000);

  it("the fingerprint is a RANK statistic — a changed MARGINAL must not masquerade as changed dependence", () => {
    // Why Spearman and not Pearson. Take the coupled example and change ONE marginal (normal → lognormal,
    // a monotone transform). The copula is untouched, so the dependence is untouched — and a rank statistic
    // must say so. Pearson would move, and a net built on it would cry regression at a marginal edit.
    const live = legacyExampleFixture("confounder-joint-copula")!;
    const block = live.simulation.copulaBlocks![0]!;
    const [a, b] = [block.nodes[0]!, block.nodes[1]!];

    const warped: LegacyGraphDocument = JSON.parse(JSON.stringify(live));
    const mech = warped.simulation.nodes[a]!;
    warped.simulation.nodes[a] = { ...mech, distribution: { kind: "lognormal", meanLog: 0, sdLog: 1 } };

    expect(Math.abs(spearman(live, a, b) - spearman(warped, a, b))).toBeLessThan(0.05);  // dependence: same
    expect(meanOf(warped, a)).not.toBeCloseTo(meanOf(live, a), 1);                        // marginal: changed
  }, 60000);
});
