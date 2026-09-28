import type { EdgeMechanism } from "../../simulation/types";

// --- Copula / vine dependence model (functions live in copulaVine.ts) ---
export type CopulaFamily = "independence" | "gaussian" | "frank" | "clayton" | "gumbel";

export type CopulaRotation = 0 | 90 | 180 | 270;

export interface PairCopula { family: CopulaFamily; tau: number; rotation?: CopulaRotation }

/** A scalar that is constant (by === null) or a moderation curve of a conditioning variable's value. */
export interface Moderation { by: number | null; constant: number; mechanism?: EdgeMechanism }

export interface CopulaComponent { family: CopulaFamily; rotation: CopulaRotation; tau: Moderation }

export interface MixtureEdge { components: CopulaComponent[]; weights: Moderation[] }

/** A block of DAG nodes whose (root) marginals are coupled by a D-vine of mixture edges. */
export interface CopulaBlock {
  id: string;
  nodes: string[];          // DAG node ids in the block (roots)
  order: number[];          // D-vine order: line position → index into `nodes`
  edges: MixtureEdge[][];   // [tree][edge], truncatable
  depth: number;
  /**
   * The JOINT SOURCE: a real, latent DAG node that is the parent of every member via a `copula_draw` edge.
   *
   * It exists so the graph TELLS THE TRUTH. A copula coupling IS a latent common cause — the engine has
   * always known that (a do() on a coupled node severs its coupling, "because the copula is a latent common
   * cause"), but the graph did not contain one, so `analysis.ts` could not see the backdoor paths it opened.
   *
   * Absent ⇒ a LEGACY block from a share link written before this existed. Those still simulate correctly;
   * they just remain invisible to identification. `withJointSource` upgrades them.
   */
  source?: string;
  /**
   * WHERE THE NUMBERS CAME FROM — orthogonal to which rung the block is on. A Gaussian vine can be a GUESS
   * (τ = 0.4, authored) or LEARNED (τ̂ from a dataset). The old cloud looked data-learned either way; this is
   * what lets the UI say which. Absent ⇒ authored (the safe default: never claim data you did not use).
   */
  provenance?: { kind: "authored" } | { kind: "fitted"; dataset: string };
}
