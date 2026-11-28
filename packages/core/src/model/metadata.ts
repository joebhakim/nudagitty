import type { ImposedEffect } from "../imposedEffect/types";
import type { LongitudinalMetadata } from "../longitudinal/metadata";

export interface SourceCitation {
  id: string;
  label: string;
  authors: string;
  title: string;
  year: string;
  url: string;
  chapter: string;
  section: string;
  reference: string;
  note: string;
}

/** Scientific basis for an arrow. This is independent of how its numerical coefficient was obtained. */
export interface CausalEdgeAssertion {
  origin: "source_supported" | "analyst_authored" | "user_authored" | "legacy_unspecified";
  support: "explicit" | "interpretive" | "none";
  certainty: "asserted" | "timing_uncertain";
  sourceIds: string[];
  note?: string;
}

export interface CausalQuestionScope {
  treatments: string[];
  outcomes: string[];
}

export interface CausalModelMetadata {
  /** Partial is the honest default. Working-complete is an adopted assumption, never inferred from density. */
  status: "partial" | "working_complete";
  completeFor: CausalQuestionScope[];
  edgeAssertions: Record<string, CausalEdgeAssertion>;
}

export interface GraphDocumentMetadata {
  longitudinal: LongitudinalMetadata;
  sources: SourceCitation[];
  // Provenance keys — `e:<edgeId>` (edge coef), `ni:<nodeId>` (intercept), `nn:<nodeId>` (noise sd).
  // `pins` = numbers FITTED to data (live — recomputed on every commit). `authored` = numbers the user
  // explicitly SET. An edge into a DATA node that's in neither is "NOT LEARNED" (structural only). A data
  // node READS its column while all its equation numbers are not-learned; it GENERATES once any is
  // fitted/authored. Both absent/empty ⇒ every existing model (nodes generate, edges authored by default).
  pins: string[];
  authored: string[];
  causal: CausalModelMetadata;
  // The causal effect the DGP IMPOSES by construction. This is the AUTHORED OBJECT — the coefficients that
  // realize it are DERIVED from it on every reconcile (see solveImposedEffect). Storing the coefficient
  // instead would be a latent lie: change the fit and the coefficient no longer produces `target`, but a
  // separate "imposed = $1,794" badge would still claim it does.
  imposedEffect?: ImposedEffect | null;
}
