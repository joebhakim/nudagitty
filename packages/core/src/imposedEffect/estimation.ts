import type { GraphDocument } from "../types";
import { documentObservedData, type ObservedColumnBinding } from "../data/observedData";
import { normalizeVariableModel } from "../graph";
import { drawnDataParents } from "../fit/dataBinding";
import { fitLinearModel } from "../fit/regression";
import { imposedEffectContext, sigmoid01 } from "./solver";

/** What the DATA says about the effect — the outcome-regression estimate, on BOTH margins. Never a truth. */
export interface DataImpliedEffect {
  gamma: number;              // adjusted gate coefficient on the exposure (log-odds of participating)
  delta: number;              // adjusted intensive coefficient on the exposure (log-dollars, among Y>0)
  extensive: number;          // dollars the gate move delivers
  intensive: number;          // dollars the amount move delivers
  ate: number;                // extensive + intensive — the ADJUSTED estimate, not the truth
  /**
   * extensive / ate, when that is a usable split. NULL when it is not — which happens whenever the two
   * margins fight (one positive, one negative) or the adjusted effect is ≤ 0. Then the data cannot even
   * suggest a SHAPE, and the UI must say so rather than invent one.
   */
  extensiveShare: number | null;
}

/**
 * Fit both margins of a two-part outcome on [confounders…, exposure] and decompose the implied dollar effect.
 *
 * This is the honest answer to "can't the data just tell me?". It can tell you something — but only about
 * the SHAPE (how the effect splits across margins), and even that only when the two margins agree. The
 * MAGNITUDE it reports is the confounded-adjusted estimate, which is the very number the example exists to
 * refute. So: take the shape from the data, take the magnitude from the experiment.
 */
export function dataImpliedEffect(document: GraphDocument, exposureId: string, outcomeId: string): DataImpliedEffect | null {
  const outcomeNode = document.graph.nodes.find((n) => n.id === outcomeId);
  if (!outcomeNode || normalizeVariableModel(outcomeNode.variable).valueType !== "semicontinuous") return null;

  const observed = documentObservedData(document);
  const col = observed.column(outcomeId);
  const expCol = observed.column(exposureId);
  if (!col || !expCol || col.dataColumn < 0 || expCol.dataColumn < 0 || expCol.datasetId !== col.datasetId) return null;
  const rows = observed.resolve(col)?.dataset.rows ?? [];
  if (rows.length < 8) return null;

  // Predictors: the outcome's other data parents, then the exposure LAST (so its coefficient is coefs[p-1]).
  const confounders = drawnDataParents(document, outcomeId, observed)
    .filter((e) => e.source !== exposureId)
    .map((e) => ({ source: e.source, col: observed.column(e.source) }))
    .filter((c): c is { source: string; col: ObservedColumnBinding } =>
      Boolean(c.col && c.col.datasetId === col.datasetId && c.col.dataColumn >= 0));
  const predictors = [...confounders.map((c) => c.col.dataColumn), expCol.dataColumn];
  const p = predictors.length;

  const y = rows.map((r) => r[col.dataColumn] ?? 0);
  const X = rows.map((r) => predictors.map((j) => r[j] ?? 0));
  const positive: number[] = y.map((v) => (v > 0 ? 1 : 0));
  const nPos = positive.reduce((s, v) => s + v, 0);
  if (nPos < p + 2 || nPos === rows.length) return null;   // no zeros ⇒ no gate ⇒ no split to speak of

  const gateFit = fitLinearModel(positive, X, new Array(rows.length).fill(0), true, true);
  if (!gateFit) return null;
  const posIdx = y.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0);
  const amtFit = fitLinearModel(
    posIdx.map((i) => Math.log(y[i]!)),
    posIdx.map((i) => X[i]!),
    new Array(posIdx.length).fill(0), true, false
  );
  if (!amtFit) return null;

  const gamma = gateFit.coefs[p - 1]!;
  const delta = amtFit.coefs[p - 1]!;
  const h = (amtFit.residualSd * amtFit.residualSd) / 2;

  // Decompose over the CONFOUNDER-only linear predictors — same construction as imposedEffectContext, so
  // this share is directly comparable to the one the pad solves for.
  let extensive = 0, intensive = 0, ate = 0;
  for (const row of rows) {
    let g = gateFit.intercept, a = amtFit.intercept;
    for (let j = 0; j < confounders.length; j += 1) {
      const v = row[predictors[j]!] ?? 0;
      g += gateFit.coefs[j]! * v;
      a += amtFit.coefs[j]! * v;
    }
    const p0 = sigmoid01(g), p1 = sigmoid01(g + gamma);
    const a0 = Math.exp(a + h), a1 = a0 * Math.exp(delta);
    extensive += (p1 - p0) * a0;
    intensive += p1 * (a1 - a0);
    ate += p1 * a1 - p0 * a0;
  }
  const n = rows.length;
  extensive /= n; intensive /= n; ate /= n;

  // A share is only meaningful when both margins push the SAME way and the total is positive. Otherwise the
  // ratio is a number without a story (e.g. share = 3.1 because the intensive margin is −$8k).
  const usable = ate > 0 && extensive >= 0 && intensive >= 0;
  return { gamma, delta, extensive, intensive, ate, extensiveShare: usable ? extensive / ate : null };
}

/** Where a default extensive/intensive split comes from, so the UI can be honest about it. */
export interface ShareSuggestion {
  share: number;
  basis:
    | "both-margins"  // the data's γ̂ AND δ̂ agree in sign — the full split is usable as-is
    | "gate-only"     // δ̂ is unusable, so we adopt γ̂ and SOLVE the amount for the target
    | "none";         // the data has nothing to say (or the family has no split)
  implied: DataImpliedEffect | null;
  clamped: boolean;   // the data's shape exceeded what the target can feasibly deliver
}

/**
 * Ask the data for the SHAPE, given a target you brought from outside.
 *
 * On lalonde-obs the two margins FIGHT: γ̂ = +0.25 (employment up — right sign) but δ̂ = −0.45 (pay down 36%
 * — badly confounded), so the full split is meaningless (extensive +$304 against intensive −$8,733). We fall
 * back to `gate-only`: adopt γ̂, then solve δ from the iso-ATE contour so the ATE is still exactly the target.
 * That is defensible — the gate is a logistic on WHETHER SOMEONE WORKS, which the PSID contamination distorts
 * far less than it distorts dollar amounts — but it is a suggestion, not a truth, and the UI says so.
 */
export function suggestImposedShare(
  document: GraphDocument, exposure: string, outcome: string, target: number,
  /** Pass a memoized `dataImpliedEffect` — it runs two IRLS fits over every row, so the editor must not
   *  redo it on each keystroke. It does not depend on `target`, only the doc. */
  cached?: DataImpliedEffect | null
): ShareSuggestion {
  const implied = cached !== undefined ? cached : dataImpliedEffect(document, exposure, outcome);
  const ctx = imposedEffectContext(document, { target, exposure, outcome });
  if (!ctx || ctx.family !== "two_part" || !implied) return { share: 0, basis: "none", implied, clamped: false };

  const clamp = (raw: number) => ({
    share: Math.max(0, Math.min(ctx.maxExtensiveShare, raw)),
    clamped: raw > ctx.maxExtensiveShare + 1e-9 || raw < -1e-9
  });
  if (implied.extensiveShare !== null) {
    const { share, clamped } = clamp(implied.extensiveShare);
    return { share, basis: "both-margins", implied, clamped };
  }
  if (implied.gamma > 0 && target > 0) {
    const { share, clamped } = clamp((ctx.s(implied.gamma) - ctx.c0) / target);
    return { share, basis: "gate-only", implied, clamped };
  }
  return { share: 0, basis: "none", implied, clamped: false };
}
