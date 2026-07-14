import { directedParents } from "./graph";
import type { CopulaBlock, GraphModel, SimulationSpec } from "./types";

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

export function copulaBlockStatuses(graph: GraphModel, spec: SimulationSpec): CopulaBlockStatus[] {
  return (spec.copulaBlocks ?? []).map((block) => {
    const parented = block.nodes.filter((id) => directedParents(graph, id).length > 0);
    const degenerate = block.nodes.length < 2;
    return { block, parented, degenerate, active: !degenerate && parented.length === 0 };
  });
}

/** The blocks the engine will actually draw from. The ONLY definition — do not re-derive it inline. */
export function activeCopulaBlocks(graph: GraphModel, spec: SimulationSpec): CopulaBlock[] {
  return copulaBlockStatuses(graph, spec).filter((s) => s.active).map((s) => s.block);
}

/** The blocks that are authored, drawn on the canvas, and doing NOTHING. */
export function inertCopulaBlocks(graph: GraphModel, spec: SimulationSpec): CopulaBlockStatus[] {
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
