import { legacyObservedData } from "../compatibility/observedData";
import type { CovariateDataset } from "../data/dataset";
import { type ObservedColumnBinding } from "../data/observedData";
import { drawnDataParents } from "../fit/dataBinding";
import { fitLinearModel } from "../fit/regression";
import { normalizeVariableModel } from "../graph/index";
import type { LegacyGraphDocument } from "../compatibility/types";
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

/** Dataset-level kernel shared by the schema-v2 adapter and native v3 attachment query. */
export function estimateDataImpliedEffect(
  dataset: Pick<CovariateDataset, "rows">,
  outcomeColumn: number,
  exposureColumn: number,
  confounderColumns: readonly number[]
): DataImpliedEffect | null {
  const rows = dataset.rows;
  if (rows.length < 8 || outcomeColumn < 0 || exposureColumn < 0 || confounderColumns.some((column) => column < 0)) return null;
  const predictors = [...confounderColumns, exposureColumn];
  const p = predictors.length;
  const y = rows.map((row) => row[outcomeColumn] ?? 0);
  const X = rows.map((row) => predictors.map((column) => row[column] ?? 0));
  const positive: number[] = y.map((value) => (value > 0 ? 1 : 0));
  const nPos = positive.reduce((sum, value) => sum + value, 0);
  if (nPos < p + 2 || nPos === rows.length) return null;

  const gateFit = fitLinearModel(positive, X, new Array(rows.length).fill(0), true, true);
  if (!gateFit) return null;
  const positiveIndexes = y.map((value, index) => (value > 0 ? index : -1)).filter((index) => index >= 0);
  const amountFit = fitLinearModel(
    positiveIndexes.map((index) => Math.log(y[index]!)),
    positiveIndexes.map((index) => X[index]!),
    new Array(positiveIndexes.length).fill(0), true, false
  );
  if (!amountFit) return null;

  const gamma = gateFit.coefs[p - 1]!;
  const delta = amountFit.coefs[p - 1]!;
  const halfVariance = (amountFit.residualSd * amountFit.residualSd) / 2;
  let extensive = 0;
  let intensive = 0;
  let ate = 0;
  for (const row of rows) {
    let gatePredictor = gateFit.intercept;
    let amountPredictor = amountFit.intercept;
    for (let index = 0; index < confounderColumns.length; index += 1) {
      const value = row[confounderColumns[index]!] ?? 0;
      gatePredictor += gateFit.coefs[index]! * value;
      amountPredictor += amountFit.coefs[index]! * value;
    }
    const p0 = sigmoid01(gatePredictor);
    const p1 = sigmoid01(gatePredictor + gamma);
    const a0 = Math.exp(amountPredictor + halfVariance);
    const a1 = a0 * Math.exp(delta);
    extensive += (p1 - p0) * a0;
    intensive += p1 * (a1 - a0);
    ate += p1 * a1 - p0 * a0;
  }
  extensive /= rows.length;
  intensive /= rows.length;
  ate /= rows.length;
  const usable = ate > 0 && extensive >= 0 && intensive >= 0;
  return { gamma, delta, extensive, intensive, ate, extensiveShare: usable ? extensive / ate : null };
}

/**
 * Fit both margins of a two-part outcome on [confounders…, exposure] and decompose the implied dollar effect.
 *
 * This is the honest answer to "can't the data just tell me?". It can tell you something — but only about
 * the SHAPE (how the effect splits across margins), and even that only when the two margins agree. The
 * MAGNITUDE it reports is the confounded-adjusted estimate, which is the very number the example exists to
 * refute. So: take the shape from the data, take the magnitude from the experiment.
 */
export function dataImpliedEffect(document: LegacyGraphDocument, exposureId: string, outcomeId: string): DataImpliedEffect | null {
  const outcomeNode = document.graph.nodes.find((n) => n.id === outcomeId);
  if (!outcomeNode || normalizeVariableModel(outcomeNode.variable).valueType !== "semicontinuous") return null;

  const observed = legacyObservedData(document);
  const col = observed.column(outcomeId);
  const expCol = observed.column(exposureId);
  if (!col || !expCol || col.dataColumn < 0 || expCol.dataColumn < 0 || expCol.datasetId !== col.datasetId) return null;
  const dataset = observed.resolve(col)?.dataset;
  if (!dataset) return null;

  // Predictors: the outcome's other data parents, then the exposure LAST (so its coefficient is coefs[p-1]).
  const confounders = drawnDataParents(document, outcomeId, observed)
    .filter((e) => e.source !== exposureId)
    .map((e) => ({ source: e.source, col: observed.column(e.source) }))
    .filter((c): c is { source: string; col: ObservedColumnBinding } =>
      Boolean(c.col && c.col.datasetId === col.datasetId && c.col.dataColumn >= 0));
  return estimateDataImpliedEffect(
    dataset,
    col.dataColumn,
    expCol.dataColumn,
    confounders.map((confounder) => confounder.col.dataColumn)
  );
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
  document: LegacyGraphDocument, exposure: string, outcome: string, target: number,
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
