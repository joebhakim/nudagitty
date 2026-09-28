import { drawnDataParents, nodeColumn } from "../fit/dataBinding";
import { edgeKey } from "../fit/keys";
import { reconcilePins } from "../fit/reconcile";
import { authorNumber, pinNodeEquation } from "../fit/stateTransitions";
import { cloneDocument } from "../graph/index";
import type { ImposedEffect } from "./types";
import type { LegacyGraphDocument } from "../compatibility/types";
import { suggestImposedShare } from "./estimation";

/**
 * Re-author the imposed effect's STORY (how much of it runs through the extensive margin) or its TARGET.
 * You never set γ/δ — reconcilePins derives them. The share is clamped to what the data can deliver.
 */
export function setImposedEffect(input: LegacyGraphDocument, patch: Partial<ImposedEffect>): LegacyGraphDocument {
  const current = input.metadata.imposedEffect;
  if (!current) return input;
  const next = { ...current, ...patch };
  if (next.target === current.target && next.extensiveShare === current.extensiveShare) return input;
  const document = cloneDocument(input);
  document.metadata.imposedEffect = next;
  return document;
}

// ---------- creating an imposed effect ----------
//
// WHY you impose rather than fit. Fitting the exposure→outcome edge is a multiple regression on all the
// pinned parents, so its coefficient is the ADJUSTED association — which, under exchangeability given those
// parents, IS the outcome-regression estimate of the causal effect. That sounds like the right thing to do,
// and it is exactly the wrong thing to do HERE, because it makes the benchmark CIRCULAR: the DGP's "truth"
// becomes the estimator's answer, so outcome regression scores 100% by construction and you conclude
// "adjustment works" having merely assumed it. For a benchmark that can FAIL, the truth has to come from
// OUTSIDE the estimation — e.g. LaLonde's actual randomised experiment (+$1,794). That is what imposing is.
//
// (On lalonde-obs the adjusted coefficient is −0.413 on the log scale — a 34% DROP — when the experimental
// truth is +3%. That is not a bug in the fit: it is the LaLonde finding. Adjustment cannot rescue PSID
// controls, and an example that fitted this edge would quietly hide precisely that.)

/**
 * Declare the causal effect this DGP carries. You give the ESTIMAND (a number in the outcome's own units);
 * reconcilePins derives whatever coefficients encode it. Two side-effects are load-bearing:
 *
 *  1. the outcome is switched from READING its data column to GENERATING (a node replaying data ignores its
 *     equation entirely, so an "imposed" effect on it would be invisible); and
 *  2. the effect edge is marked AUTHORED — a PINNED edge means "learn the effect from data", which is the
 *     circularity above, and applyImposed deliberately stands down when it sees one.
 */
export function imposeEffect(input: LegacyGraphDocument, spec: { exposure: string; outcome: string; target: number; extensiveShare?: number }): LegacyGraphDocument {
  const edge = input.graph.edges.find((e) => e.source === spec.exposure && e.target === spec.outcome && e.kind === "directed");
  if (!edge || !Number.isFinite(spec.target)) return input;

  let document = input;
  const col = nodeColumn(document, spec.outcome);
  if (col?.enabled && drawnDataParents(document, spec.outcome).length > 0) document = pinNodeEquation(document, spec.outcome);
  document = authorNumber(document, edgeKey(edge.id));

  const doc = cloneDocument(document);
  doc.metadata.imposedEffect = { target: spec.target, exposure: spec.exposure, outcome: spec.outcome };
  if (spec.extensiveShare !== undefined) {
    doc.metadata.imposedEffect.extensiveShare = spec.extensiveShare;
    return doc;
  }

  // No split given ⇒ ask the data for one. This needs the FITTED state (the confounder η's), which only
  // exists after a reconcile — hence the extra pass. Idempotent, so the caller reconciling again is free.
  const fitted = reconcilePins(doc).document;
  const suggestion = suggestImposedShare(fitted, spec.exposure, spec.outcome, spec.target);
  if (suggestion.basis === "none") return doc;               // additive/log — there is no split to pick
  const out = cloneDocument(fitted);
  out.metadata.imposedEffect = { ...out.metadata.imposedEffect!, extensiveShare: suggestion.share };
  return out;
}

/** Stop imposing. The coefficients keep their last derived values, but they are now yours (authored). */
export function clearImposedEffect(input: LegacyGraphDocument): LegacyGraphDocument {
  if (!input.metadata.imposedEffect) return input;
  const document = cloneDocument(input);
  delete document.metadata.imposedEffect;
  return document;
}
