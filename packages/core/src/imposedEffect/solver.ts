import type { GraphDocument, ImposedEffect, NodeMechanism } from "../types";
import { documentObservedData, type DocumentObservedData } from "../data/observedData";
import { normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph";
import { edgeBasis, edgeContribution, interactionContribution, softplusMean } from "../simulation/interpreter";
import { drawnDataParents } from "../fit/dataBinding";
import { documentDatasetAccess, type DatasetAccess } from "../fit/datasetAccess";
import type { ImposedEffectFamily } from "./query";

// ================= imposed effect: derive the coefficients from the authored ESTIMAND =================
//
// You author an ATE. The coefficient that encodes it is DERIVED — never stored as the source of truth,
// because a stored coefficient becomes a lie the moment the fit changes.
//
// For an ADDITIVE outcome the coefficient IS the ATE (do(1)−do(0) = β for every unit), so this is trivial.
// For a TWO-PART outcome it is not. Treatment acts on two margins:
//     P(Y>0) = σ(ηg + γ·T)          γ in LOG-ODDS
//     E[Y|Y>0] = exp(ηa + δ·T + h)  δ in LOG-DOLLARS,  h = σ²/2
// Neither is in dollars, and the per-unit dollar effect is heterogeneous, so NO coefficient equals the ATE.
// "ATE = A" is ONE equation in TWO unknowns ⇒ a ONE-PARAMETER FAMILY of causal stories. `extensiveShare`
// picks the member: how much of the effect comes from MORE PEOPLE WORKING vs HIGHER PAY AMONG WORKERS.
//
// δ factors out of the intensive term (exp(ηa+δ+h) = e^δ·exp(ηa+h)), which collapses the whole thing:
//     ATE(γ,δ) = e^δ·S(γ) − C₀      S(γ) = mean[σ(ηg+γ)·exp(ηa+h)],  C₀ = S(0)
//   ⇒ δ(γ) = ln((C₀ + A) / S(γ))                      ← the entire iso-ATE contour, in closed form
//   ⇒ extensive(γ) = S(γ) − C₀                        ← so solving for a share is a 1-D bisection on S
//
// FEASIBILITY IS REAL, not decorative. S(γ) ≤ S(∞) = Amax = mean[exp(ηa+h)] (everyone works), so:
//     max extensive-only effect = Amax − C₀      and      δ ≥ ln((C₀+A)/Amax)
// On lalonde-obs with A=$1,794: C₀=$20,614, Amax=$22,087 ⇒ the extensive margin can deliver AT MOST $1,473.
// The target is UNREACHABLE by employment alone: pay must rise ≥1.5%, and the extensive share can never
// exceed ~82%. We clamp to that and say so.
export interface ImposedEffectContext {
  family: ImposedEffectFamily;
  /** Two-part only: is the intensive margin on the IDENTITY link? Then δ is in DOLLARS (a per-worker raise),
   *  not log-dollars — and any UI that renders it as `exp(δ)−1` would print Infinity. */
  identityAmount: boolean;
  exposure: string;
  outcome: string;
  edgeId: string;
  target: number;
  /** Two-part / log only. C₀ = mean outcome under do(T=0); Amax = S(∞), everyone participates. */
  c0: number;
  amax: number;
  /** S(γ) = mean[σ(ηg+γ)·exp(ηa+h)] — the participation-weighted mean amount. Monotone increasing. */
  s: (gamma: number) => number;
  /** The largest extensive share the DATA can actually deliver: (Amax − C₀)/target, clamped to [0,1]. */
  maxExtensiveShare: number;
  /** δ can never go below this — pay must rise at least this much, whatever γ does. */
  deltaFloor: number;
  /** The iso-ATE contour: given γ, the δ that holds the ATE at exactly `target`. */
  deltaFor: (gamma: number) => number;
  /** The dollar decomposition at a point on the contour (extensive + intensive === target). */
  decompose: (gamma: number, delta: number) => { extensive: number; intensive: number; ate: number };
  /** Solve the contour for a requested extensive share (clamped to what's feasible). */
  solve: (share: number) => ImposedEffectSolution;
  /** True if an AUTHORED INTERACTION also moves with the exposure — i.e. the effect is HETEROGENEOUS, so the
   *  target is a population average and no single unit need receive it. δ is then a residual, not "the effect". */
  heterogeneous: boolean;
}

export interface ImposedEffectSolution {
  gamma: number;             // gate shift (0 for non-two-part)
  delta: number;             // the edge coefficient, on the outcome's link scale
  extensiveShare: number;    // the share ACTUALLY used, after the feasibility clamp
  clamped: boolean;          // true if the request was infeasible
  extensive: number;         // dollars delivered by the extensive margin
  intensive: number;         // dollars delivered by the intensive margin
}

export const sigmoid01 = (x: number) => 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, x))));

/**
 * The per-row shift an AUTHORED INTERACTION adds to η when the exposure flips 0 → 1.
 *
 * An interaction (γ·T·X, or T gated by a soft step in X) is PART OF THE EFFECT: it moves the linear predictor
 * when — and only when — T flips. So the treated arm's η is `ηa + δ + shift_i`, not `ηa + δ`, and every
 * equation in imposedEffectContext ("choose δ to hold the ATE at the target") solves for the WRONG δ if the
 * shift is dropped. It WAS dropped: the pad reported exactly $1,794 while do() delivered $2,433, and on the
 * additive branch the miss was exactly κ·E[X] — dead-on linear in the coefficient nobody was looking at.
 *
 * The shift does not involve δ, so it is a per-row CONSTANT and slots into the existing math without changing
 * its shape — even the LOG closed form survives, with S(γ) reweighted by e^shift.
 *
 * Returns [] when there are no interactions (the fast paths stay bit-identical, and the additive branch stays
 * data-free), or null when a modifier's value cannot be read — better a missing pad than a confident lie.
 */
function interactionShifts(
  document: GraphDocument,
  datasets: DatasetAccess,
  observed: DocumentObservedData,
  outcome: string,
  exposure: string,
  mech: NodeMechanism
): number[] | null {
  if (mech.interactions.length === 0) return [];
  const ids = new Set<string>();
  for (const it of mech.interactions) {
    if (it.kind === "product") { ids.add(it.left); ids.add(it.right); }
    else { ids.add(it.source); ids.add(it.gate); }
  }
  ids.delete(exposure);                          // the exposure is what we FLIP, not something we read
  const own = observed.column(outcome);
  if (!own || own.dataColumn < 0) return null;
  const cols: Array<[string, number]> = [];
  for (const id of ids) {
    const c = observed.column(id);
    if (!c || c.datasetId !== own.datasetId || c.dataColumn < 0) return null;
    cols.push([id, c.dataColumn]);
  }
  const resolved = datasets.resolve(own.dataset);
  if (!resolved) return null;
  return resolved.dataset.rows.map((r) => {
    const v: Record<string, number> = {};
    for (const [id, ci] of cols) v[id] = r[ci] ?? 0;
    return interactionContribution({ ...v, [exposure]: 1 }, mech) - interactionContribution({ ...v, [exposure]: 0 }, mech);
  });
}

/** Bisection for a monotone-increasing f: find x with f(x) = target, expanding the bracket as needed. */
function bisectMonotone(f: (x: number) => number, target: number, lo: number, hi: number): number {
  let a = lo, b = hi;
  for (let k = 0; k < 80 && f(b) < target; k += 1) b *= 2;
  for (let k = 0; k < 100; k += 1) { const m = (a + b) / 2; if (f(m) < target) a = m; else b = m; }
  return (a + b) / 2;
}

/**
 * Build the solve context from the CURRENT fitted state. Read-only with respect to the document, so the
 * editor's manifold pad can draw the ATE field, iso-ATE contour and infeasible band from exactly the same
 * math the engine uses. Returns null if there's no imposed effect (or nothing to solve against).
 */
export function imposedEffectContextWithDatasets(document: GraphDocument, datasets: DatasetAccess, override?: ImposedEffect): ImposedEffectContext | null {
  const imposed = override ?? document.metadata.imposedEffect;
  if (!imposed || !Number.isFinite(imposed.target)) return null;

  // Fall back to the graph's exposure/outcome roles, so a legacy doc (bare `imposedEffect: 1794`) still works.
  const exposure = imposed.exposure ?? document.graph.nodes.find((n) => n.roles?.exposure)?.id;
  const outcome = imposed.outcome ?? document.graph.nodes.find((n) => n.roles?.outcome)?.id;
  if (!exposure || !outcome) return null;

  const edge = document.graph.edges.find((e) => e.source === exposure && e.target === outcome && e.kind === "directed");
  if (!edge) return null;
  const outcomeNode = document.graph.nodes.find((n) => n.id === outcome);
  if (!outcomeNode) return null;

  const valueType = normalizeVariableModel(outcomeNode.variable).valueType;
  const family: ImposedEffectContext["family"] =
    valueType === "semicontinuous" ? "two_part" : valueType === "positive" ? "log" : "additive";
  const target = imposed.target;

  const mech = normalizeNodeMechanism(document.simulation.nodes[outcome]);
  const observed = documentObservedData(document, datasets);
  // The EFFECT MODIFIERS. Must be read before any branch: an interaction moves η with T on EVERY family, so
  // "the coefficient IS the ATE" is only true when there are none.
  const shifts = interactionShifts(document, datasets, observed, outcome, exposure, mech);
  if (shifts === null) return null;                 // a modifier we cannot evaluate ⇒ no pad, rather than a wrong one
  const heterogeneous = shifts.some((v) => v !== 0);
  const shiftAt = (i: number) => shifts[i] ?? 0;
  const meanShift = shifts.length > 0 ? shifts.reduce((s, v) => s + v, 0) / shifts.length : 0;

  // ADDITIVE: the coefficient IS the ATE — unless a modifier is also switched on by T, in which case the
  // modifier already delivers mean(shift) of the effect for free and δ must give back exactly that much.
  // (With no interactions meanShift is 0, no data is read, and this stays the hand-reproducible branch:
  //  you literally type the number.)
  if (family === "additive") {
    const delta = target - meanShift;
    const solve = (): ImposedEffectSolution => ({ gamma: 0, delta, extensiveShare: 0, clamped: false, extensive: 0, intensive: target });
    return {
      family, identityAmount: false, exposure, outcome, edgeId: edge.id, target,
      c0: 0, amax: 0, s: () => 0, maxExtensiveShare: 0, deltaFloor: -Infinity,
      deltaFor: () => delta,
      decompose: () => ({ extensive: 0, intensive: target, ate: target }),
      solve, heterogeneous
    };
  }

  // Nonlinear families need the covariate distribution, which we read from the outcome's data rows.
  const col = observed.column(outcome);
  if (!col || col.dataColumn < 0) return null;
  const rows = datasets.resolve(col.dataset)?.dataset.rows ?? [];
  if (rows.length < 4) return null;

  const sd = mech.noise.kind === "normal" ? mech.noise.sd : 0;
  const h = (sd * sd) / 2;
  const gate = mech.gate;
  // TWO INTENSIVE LINKS ⇒ two manifolds. Under the LOG link δ is in log-dollars and factors out of exp(),
  // which is what gives the closed form δ(γ) = ln((C₀+A)/S(γ)). Under the IDENTITY link δ is in DOLLARS and
  // simply shifts the amount, so the amount is softplus(ηa + δ) — no exp, no retransformation, and δ is the
  // per-worker dollar raise, which is the quantity an economist would actually name.
  const identityAmount = mech.combiner === "positive_softplus";

  // η's over the CONFOUNDERS ONLY — the exposure's own contribution is exactly what γ/δ add, so it must be
  // excluded here or we'd double-count it.
  const confounders = drawnDataParents(document, outcome, observed)
    .filter((e) => e.source !== exposure)
    .map((e) => {
      const pc = observed.column(e.source);
      const em = normalizeEdgeMechanism(document.simulation.edges[e.id]);
      // The confounder's contribution is whatever its MECHANISM says it is (a log_linear edge contributes
      // coef·log(1+x), not coef·x) — read it from the simulator so the solve matches what will be generated.
      return { source: e.source, col: pc, mech: em, basis: edgeBasis(em) };
    })
    .filter((c): c is typeof c & { col: NonNullable<typeof c.col> } =>
      Boolean(c.col && c.col.datasetId === col.datasetId && c.col.dataColumn >= 0));

  const etaG: number[] = [], etaA: number[] = [], amount: number[] = [];
  for (const r of rows) {
    let g = gate?.intercept ?? 0, a = mech.intercept;
    for (const c of confounders) {
      const v = r[c.col.dataColumn] ?? 0;
      a += edgeContribution(v, c.mech);
      // The gate's coefficients were FIT on the basis columns, so they must be applied to basis(v) here too.
      g += (gate?.coefficients[c.source] ?? 0) * (c.basis ? c.basis(v) : v);
    }
    etaG.push(g);
    etaA.push(a);
    // the baseline expected amount for this row: exp(ηa + h) under the log link, softplus(ηa) under identity
    amount.push(identityAmount ? softplusMean(a, mech.intercept) : Math.exp(a + h));
  }
  const n = rows.length;
  // The treated arm sits at ηa + δ + shift_i. Under the LOG link that is a0·e^δ·e^shift — δ still factors out,
  // which is what keeps the closed form alive; under IDENTITY it is just another dollar term inside softplus.
  const amountAt = (i: number, delta: number) =>
    identityAmount ? softplusMean(etaA[i]! + delta + shiftAt(i), mech.intercept) : amount[i]! * Math.exp(delta + shiftAt(i));

  // Ā = the baseline mean amount (untreated). Āₘ reweights it by the modifier, e^shift — so under the log link
  // it is the mean amount a treated worker would earn at δ = 0, i.e. from the interaction ALONE. They are the
  // same number whenever there are no interactions, which is what keeps every existing example bit-identical.
  const abar = amount.reduce((s, v) => s + v, 0) / n;
  const abarMod = heterogeneous
    ? amount.reduce((s, v, i) => s + v * Math.exp(shiftAt(i)), 0) / n
    : abar;

  // LOG (single-part, no gate): everyone "participates", so ATE = e^δ·Āₘ − Ā ⇒ δ = ln((Ā + A)/Āₘ).
  // With no modifier Āₘ = Ā and this collapses to the familiar δ = ln(1 + A/Ā).
  if (family === "log") {
    const delta = Math.log(Math.max(1e-9, abar + target) / Math.max(1e-9, abarMod));
    const solve = (): ImposedEffectSolution => ({ gamma: 0, delta, extensiveShare: 0, clamped: false, extensive: 0, intensive: target });
    return {
      family, identityAmount: false, exposure, outcome, edgeId: edge.id, target,
      c0: abar, amax: abar, s: () => abar, maxExtensiveShare: 0, deltaFloor: -Infinity,
      deltaFor: () => delta,
      decompose: () => ({ extensive: 0, intensive: target, ate: target }),
      solve, heterogeneous
    };
  }

  // TWO-PART.
  // S(γ) stays on BASELINE amounts: it is the gate's own reach, and it is what c0 / amax / maxExtensiveShare
  // (the feasibility wall) are all defined against. The modifier does not change WHO works — only what the
  // ones who do work earn — so it must NOT leak into this sum.
  const s = (gamma: number) => {
    let acc = 0;
    for (let i = 0; i < n; i += 1) acc += sigmoid01(etaG[i]! + gamma) * amount[i]!;
    return acc / n;
  };
  // …whereas the ATE needs the amounts the TREATED actually earn, which the modifier does move. Under the log
  // link δ factors out of exp(ηa + δ + shift), so the whole δ-dependence is still a single e^δ multiplying
  // this sum — the closed form survives, just reweighted by e^shift. Identical to `s` when nothing is modified.
  const sMod = heterogeneous
    ? (gamma: number) => {
        let acc = 0;
        for (let i = 0; i < n; i += 1) acc += sigmoid01(etaG[i]! + gamma) * amount[i]! * Math.exp(shiftAt(i));
        return acc / n;
      }
    : s;
  const c0 = s(0);
  const amax = abar;                                     // S(+∞): everyone participates
  const maxExtensive = Math.max(0, amax - c0);           // the most employment alone can ever deliver
  const maxExtensiveShare = target > 0 ? Math.min(1, maxExtensive / target) : 0;
  const decompose = (gamma: number, delta: number) => {
    let extensive = 0, intensive = 0, ate = 0;
    for (let i = 0; i < n; i += 1) {
      const p0 = sigmoid01(etaG[i]!), p1 = sigmoid01(etaG[i]! + gamma);
      const a0 = amount[i]!, a1 = amountAt(i, delta);
      extensive += (p1 - p0) * a0;   // change WHO works, amount at baseline
      intensive += p1 * (a1 - a0);   // change HOW MUCH, among (new) workers
      ate += p1 * a1 - p0 * a0;      // the actual two-part do()-contrast (== extensive + intensive)
    }
    return { extensive: extensive / n, intensive: intensive / n, ate: ate / n };
  };

  // δ(γ): the value of δ that holds the ATE at exactly the target, given γ.
  //   LOG      δ factors out of exp() ⇒ ATE = e^δ·S(γ) − C₀ ⇒ CLOSED FORM.
  //   IDENTITY softplus is not linear at the floor (3 rows in 2,675), so the closed form
  //            δ = (A − extensive(γ)) / mean[σ(ηg+γ)] is an excellent SEED but not exact. The ATE is
  //            monotone increasing in δ, so one bisection makes it exact — cheaper than being clever.
  const ateAt = (gamma: number, delta: number) => decompose(gamma, delta).ate;
  const deltaFloorLog = Math.log((c0 + target) / Math.max(1e-9, abarMod));
  const deltaFor = (gamma: number) => {
    if (!identityAmount) return Math.log((c0 + target) / Math.max(1e-9, sMod(gamma)));
    let lo = -Math.abs(mech.intercept) - Math.abs(target), hi = Math.abs(mech.intercept) + Math.abs(target) * 4;
    for (let k = 0; k < 90; k += 1) { const m = (lo + hi) / 2; if (ateAt(gamma, m) < target) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  // The floor: even with EVERYONE working, δ must still make up whatever the gate cannot.
  const deltaFloor = identityAmount ? deltaFor(40) : deltaFloorLog;

  const solve = (requestedShare: number): ImposedEffectSolution => {
    const want = Math.max(0, Math.min(1, requestedShare));
    const share = Math.min(want, maxExtensiveShare);
    const clamped = share < want - 1e-9;
    // extensive(γ) = S(γ) − C₀, so target the level S(γ) = C₀ + share·A. Monotone ⇒ bisection is safe.
    const gamma = share <= 0 ? 0 : bisectMonotone(s, c0 + share * target, 0, 8);
    const delta = deltaFor(gamma);
    const d = decompose(gamma, delta);
    return { gamma, delta, extensiveShare: share, clamped, extensive: d.extensive, intensive: d.intensive };
  };

  return { family, identityAmount, exposure, outcome, edgeId: edge.id, target, c0, amax, s, maxExtensiveShare, deltaFloor, deltaFor, decompose, solve, heterogeneous };
}

/** Public compatibility wrapper; pure callers pass an explicit resolved dataset boundary above. */
export function imposedEffectContext(document: GraphDocument, override?: ImposedEffect): ImposedEffectContext | null {
  return imposedEffectContextWithDatasets(document, documentDatasetAccess(document), override);
}
