import { plasmodeSources } from "../compatibility/dataQueries";
import type { CopulaBlock } from "../stats/copula/types";
import type { LegacyGraphDocument } from "../compatibility/types";

/**
 * THE DEPENDENCE LADDER — the same philosophy as the outcome-model ladder, applied to the joint.
 *
 * Smallest hypothesis class by default; climbing changes the KIND of assumption, not whether you make one.
 * The three mechanisms that used to look like rivals (independent / copula / plasmode) are the RUNGS of one
 * ladder — which is what makes the whole redesign coherent rather than three features behind one glyph.
 *
 * Rung 5 (replay) sits at the top for the same reason `forest` tops the outcome ladder: it is nonparametric
 * and cannot lie about shape — AND it cannot extrapolate, cannot be tuned, and cannot answer a
 * counterfactual-joint question. Naming that ceiling is what keeps the ladder honest instead of a ranking.
 *
 * PROVENANCE is orthogonal to the rung: a Gaussian vine can be AUTHORED (τ = 0.4, a guess) or FITTED (τ̂ from
 * data). The old cloud looked "data-learned" whether or not it was; the ladder says which.
 */
export type DependenceRung = 0 | 1 | 2 | 3 | 4 | 5;

export interface DependenceRungInfo {
  rung: DependenceRung;
  label: string;
  /** The hypothesis class, one line — what the UI shows next to the label. */
  hypothesisClass: string;
  /** The diagnostic that licenses climbing TO this rung. */
  unlockedBy: string;
}

export const DEPENDENCE_LADDER: readonly DependenceRungInfo[] = [
  { rung: 0, label: "Independent", hypothesisClass: "nothing co-varies — every covariate drawn on its own", unlockedBy: "the honest default when you have no reason to couple" },
  { rung: 1, label: "Gaussian, one ρ", hypothesisClass: "one correlation for every pair; no tails", unlockedBy: "the covariates clearly move together, but you have one number, not a matrix" },
  { rung: 2, label: "Gaussian vine", hypothesisClass: "a separate rank correlation per pair; still no tail dependence", unlockedBy: "the pairs differ — some strongly coupled, some barely" },
  { rung: 3, label: "+ Clayton / Gumbel / Frank, rotations", hypothesisClass: "tail dependence and asymmetry — joint extremes, not just joint averages", unlockedBy: "the tails are heavier than a Gaussian would allow (co-crashes, co-spikes)" },
  { rung: 4, label: "+ mixtures, moderated τ", hypothesisClass: "dependence that varies by regime — τ as a function of another variable", unlockedBy: "evidence the coupling itself shifts with a covariate" },
  { rung: 5, label: "Replay (plasmode)", hypothesisClass: "nonparametric — it IS the data's joint, exactly", unlockedBy: "you have the real rows AND never need to perturb them — the ceiling, and un-tunable" }
] as const;

export type DependenceProvenance = "authored" | "fitted";

export interface DependenceState {
  rung: DependenceRung;
  provenance: DependenceProvenance;
  /** For copula blocks: the node ids it couples. For replay: the covariates that share a row source. */
  memberIds: string[];
  fittedFrom?: string;   // the dataset name, when provenance is "fitted"
}

/** Which rung a copula BLOCK sits on, by inspecting its families / moderation / per-pair spread. */
export function copulaBlockRung(block: CopulaBlock): DependenceRung {
  const edges = block.edges.flat();
  if (edges.length === 0) return 0;
  const isModerated = edges.some((e) => e.components.some((c) => c.tau.by !== null) || (e.components.length > 1 && e.weights.some((w) => w.by !== null)));
  const isMixture = edges.some((e) => e.components.length > 1);
  if (isModerated || isMixture) return 4;
  const families = new Set(edges.flatMap((e) => e.components.map((c) => c.family)));
  const rotated = edges.some((e) => e.components.some((c) => (c.rotation ?? 0) !== 0));
  const nonGaussian = [...families].some((f) => f !== "gaussian" && f !== "independence");
  if (nonGaussian || rotated) return 3;
  // Gaussian only: rung 1 if every Tree-1 τ is equal (an equicorrelated block, the ρ-slider shape), else 2.
  const tree1 = block.edges[0] ?? [];
  const taus = tree1.map((e) => e.components[0]?.tau.constant ?? 0);
  const deeperNonZero = block.edges.slice(1).some((tree) => tree.some((e) => Math.abs(e.components[0]?.tau.constant ?? 0) > 1e-6));
  const equicorrelated = taus.every((t) => Math.abs(t - (taus[0] ?? 0)) < 1e-6) && !deeperNonZero;
  return equicorrelated ? 1 : 2;
}

/** Read the document's dependence: the rung it is on and where the numbers came from. Null when independent. */
export function dependenceState(document: LegacyGraphDocument): DependenceState | null {
  const block = document.simulation.copulaBlocks?.[0];
  if (block && block.nodes.length >= 2) {
    return {
      rung: copulaBlockRung(block),
      provenance: block.provenance?.kind ?? "authored",
      memberIds: block.nodes,
      ...(block.provenance?.kind === "fitted" ? { fittedFrom: block.provenance.dataset } : {})
    };
  }
  // A plasmode row-source coupling ≥2 covariates is rung 5 (replay). Its provenance is the data, by definition.
  const source = plasmodeSources(document).find((s) => s.covariates.length >= 2);
  if (source) return { rung: 5, provenance: "fitted", memberIds: source.covariates.map((c) => c.nodeId), fittedFrom: source.dataset };
  return null;
}
