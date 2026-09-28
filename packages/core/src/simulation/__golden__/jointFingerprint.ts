import { spearmanCorrelation } from "../../stats/rank";
import type { GraphModel } from "../../graph/types";
import type { SimulationResult } from "../types";

/**
 * THE JOINT FINGERPRINT — what the golden net was blind to.
 *
 * Before this, the net snapshotted per-node mean/sd and the do()-contrasts. Both are INVARIANT to the
 * dependence layer:
 *
 *   - the MARGINALS survive any copula change, because NORTA maps a uniform through the node's own
 *     distribution — that is the entire point of Sklar's theorem;
 *   - the DO-CONTRASTS survive too, because g-computation is invariant to the joint of the confounders.
 *     `copulaBlock.test.ts` asserts exactly this on purpose.
 *
 * So you could set EVERY τ in the app to zero — delete the dependence layer outright — and the golden
 * snapshots would move only in Monte-Carlo noise at the third decimal. A reviewer would `-u` it.
 *
 * Meanwhile the net was maximally BRITTLE in the other direction: the vine consumes exactly d uniforms per
 * sample from the shared RNG stream, so any change to how many uniforms are drawn — even one that leaves the
 * distribution identical — desynchronises everything downstream and moves every number in every example.
 *
 * A net that screams at a no-op and sleeps through a regression is worse than no net, because it trains you
 * to `-u`. This is the fix.
 *
 * SPEARMAN, not Pearson: a rank correlation is a functional of the COPULA ALONE — invariant to any monotone
 * change of either margin. So this fingerprint answers exactly one question, "did the dependence change?",
 * and cannot be confused by a marginal that moved. (Pearson would conflate the two, which is precisely the
 * failure we are trying to make impossible.)
 */
const r6 = (x: number): number => (Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : 0);

/**
 * Rank correlation for EVERY pair of nodes. Deliberately exhaustive and mechanism-agnostic: it must keep
 * working across a redesign that moves dependence from a copula block to a latent node, so it may not be
 * keyed on the mechanism that happens to implement it today.
 */
export function jointFingerprint(graph: GraphModel, result: SimulationResult): Record<string, number> {
  const ids = graph.nodes.map((n) => n.id);
  const samples = new Map<string, number[]>();
  for (const id of ids) samples.set(id, result.nodeStates[id]?.empirical.samples ?? []);

  const out: Record<string, number> = {};
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = samples.get(ids[i]!) ?? [];
      const b = samples.get(ids[j]!) ?? [];
      if (a.length < 2 || b.length < 2) continue;
      out[`${ids[i]}~${ids[j]}`] = r6(spearmanCorrelation(a, b));
    }
  }
  return out;
}
