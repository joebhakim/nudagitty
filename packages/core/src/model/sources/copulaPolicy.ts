import { directedParents } from "../../graph/index";
import type { CopulaBlock } from "../../stats/copula/types";
import type { GraphModel } from "../../graph/types";
import type { SimulationSpec } from "../../simulation/types";

/**
 * IS THIS COPULA BLOCK ACTUALLY RUNNING?
 *
 * A block only applies when every one of its members is a ROOT. That restriction is CORRECT and worth
 * stating: a copula is a claim about how the world's EXOGENOUS variables happen to co-vary. It carries no
 * structural story and needs none. The moment a variable acquires a parent it is no longer exogenous, and its
 * dependence should come through the DAG — not through a joint that was authored on the assumption it had
 * none. Two mechanisms fighting over the same variable is not a feature.
 *
 * What was NOT correct was the silence. The check lived inline in `simulateEmpiricalDistributions`:
 *
 *     const blocks = (spec.copulaBlocks ?? []).filter((b) =>
 *       b.nodes.length >= 2 && b.nodes.every((id) => directedParents(graph, id).length === 0));
 *
 * `every` is all-or-nothing. Draw ONE arrow into ONE member of a five-variable block and the ENTIRE block is
 * dropped — every coupling stops applying — while the canvas keeps drawing the cloud and the couplings, and
 * the Joint Lab keeps showing the τ sliders you are still dragging. Exactly the disease we cured for replay:
 * the UI showing a thing the engine is ignoring.
 *
 * And the check was duplicated by omission: `simulateEmpiricalDistributions` guarded its analytic path on it,
 * while `runSimulation` did not guard `buildLinearGaussianJoint` at all — so under a copula block with a
 * selection condition, the engine could report an ANALYTIC conditioning computed from a joint that treats the
 * coupled roots as independent. Confidently wrong, via a path that did not know the copula existed.
 *
 * One predicate. Both callers read it. They cannot drift.
 */
export interface CopulaBlockStatus {
  block: CopulaBlock;
  /** Is the engine actually applying it? */
  active: boolean;
  /** Members that have acquired a directed parent — the reason it is inert. Empty when active. */
  parented: string[];
  /** True when the block has fewer than 2 members and so couples nothing. */
  degenerate: boolean;
}

export function copulaBlockStatuses(graph: GraphModel, spec: Pick<SimulationSpec, "copulaBlocks">): CopulaBlockStatus[] {
  return (spec.copulaBlocks ?? []).map((block) => {
    // "Exogenous" now means: no parents EXCEPT the block's own joint source. That source is the latent common
    // cause the copula has always been — it is in the graph so identification can see it, and it does not
    // make its children endogenous, any more than a plasmode row-index source does. Any OTHER parent still
    // disqualifies a member, for the reason the rule exists: the variable is no longer exogenous, and its
    // dependence should come through the DAG rather than through a joint authored on the assumption it had
    // none.
    const parented = block.nodes.filter((id) =>
      directedParents(graph, id).some((parent) => parent !== block.source));
    const degenerate = block.nodes.length < 2;
    return { block, parented, degenerate, active: !degenerate && parented.length === 0 };
  });
}

/** The joint-source node of every block that has one — the latent common causes, as real graph nodes. */
export function jointSourceIds(spec: Pick<SimulationSpec, "copulaBlocks">): Set<string> {
  return new Set((spec.copulaBlocks ?? []).map((b) => b.source).filter((id): id is string => Boolean(id)));
}

/**
 * IS THIS VARIABLE EXOGENOUS? — the predicate every "can it be coupled?" check must use.
 *
 * "No parents" was the right test until a coupling started putting a latent node in the graph. Now a coupled
 * variable HAS a parent — its own joint source — and it is still exogenous: that latent is the copula's own
 * structure, not a cause arriving from the DAG.
 *
 * Getting this wrong is not cosmetic. `rootCovariateIds` (the Couple tool) and `rootCovariates` (the joint
 * editor) both used the naive test, so the moment a block gained its source, every one of its members would
 * have vanished from the editor's variable list — and `blockToVine` returns null when the ids do not match,
 * so the editor would have silently seeded a DEFAULT vine (every τ = 0) and the first slider touch would have
 * WIPED the couplings.
 */
export function isExogenous(graph: GraphModel, spec: Pick<SimulationSpec, "copulaBlocks">, nodeId: string): boolean {
  const sources = jointSourceIds(spec);
  return directedParents(graph, nodeId).every((parent) => sources.has(parent));
}

/** Eligible editor variables; a block's own latent source does not make its members endogenous. */
export function copulaCovariateNodes(
  graph: GraphModel,
  spec: Pick<SimulationSpec, "copulaBlocks">,
  excluded: readonly string[] = graph.nodes.filter(node => node.roles.exposure || node.roles.outcome).map(node => node.id)
) {
  const excludedIds = new Set(excluded);
  return graph.nodes.filter(node => !node.roles.latent && !excludedIds.has(node.id) && isExogenous(graph, spec, node.id));
}

/** The blocks the engine will actually draw from. The ONLY definition — do not re-derive it inline. */
export function activeCopulaBlocks(graph: GraphModel, spec: Pick<SimulationSpec, "copulaBlocks">): CopulaBlock[] {
  return copulaBlockStatuses(graph, spec).filter((s) => s.active).map((s) => s.block);
}

/** The blocks that are authored, drawn on the canvas, and doing NOTHING. */
export function inertCopulaBlocks(graph: GraphModel, spec: Pick<SimulationSpec, "copulaBlocks">): CopulaBlockStatus[] {
  return copulaBlockStatuses(graph, spec).filter((s) => !s.active && !s.degenerate);
}

/** The sentence the engine and the UI both say, so they cannot describe the same state two ways. */
export function copulaInertReason(status: CopulaBlockStatus, labelOf: (id: string) => string = (id) => id): string {
  const names = status.parented.map(labelOf).join(", ");
  const plural = status.parented.length === 1;
  return (
    `The shared joint is NOT running: ${names} ${plural ? "now has a parent arrow" : "now have parent arrows"}, ` +
    `so ${plural ? "it is" : "they are"} no longer exogenous and the copula cannot apply. ` +
    `Every coupling in this block is inert — the variables are being drawn INDEPENDENTLY. ` +
    `Remove the arrow${plural ? "" : "s"}, or drop ${plural ? "that variable" : "those variables"} from the joint.`
  );
}

/** Node label resolver — so a diagnostic says "age", not "n_3". */
export function labelOf(graph: GraphModel): (id: string) => string {
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label || n.id]));
  return (id) => labels.get(id) ?? id;
}
