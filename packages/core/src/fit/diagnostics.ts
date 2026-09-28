import { legacyComputationDocument } from "../compatibility/computationDocument";
import { legacyObservedData, type DocumentObservedData } from "../compatibility/observedData";
import { documentObservedData, selectedColumnSignature } from "../data/observedData";
import { normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import type { ModelDocument } from "../model/types";
import { edgeBasis, edgeContribution } from "../simulation/interpreter";
import type { LegacyGraphDocument } from "../compatibility/types";
import { drawnDataParents } from "./dataBinding";
import type { FitLink } from "./links";
import { applyLink, linkForValueType } from "./links";
import { nodeGeneratesFromObserved } from "./provenance";

// ---------- residual-independence (exogeneity) diagnostics ----------
// This is RESIT (Peters et al. 2014, JMLR 15): after an additive-noise fit y = intercept + Σβx + ε, the
// ANM identifiability assumption is ε ⊥ X. OLS forces ε LINEARLY orthogonal to X (corr(ε,xⱼ)≈0 always),
// so a linear test is powerless — we use DISTANCE CORRELATION (Székely), which equals HSIC with a distance
// kernel (Sejdinovic et al. 2013) and is 0 iff independent. Significance is a PERMUTATION test (the exact
// null). We report: (1) JOINT ε⊥X (the RESIT test) + per-parent breakdown; (2) heteroskedasticity via
// dCor(ε², X); (3) residual non-Gaussianity (Jarque–Bera). CAVEAT: a LINEAR fit with GAUSSIAN residuals is
// the non-identifiable case (both directions fit) — the test is powerless there; nonlinearity or
// non-Gaussianity (LiNGAM) is what gives it teeth.
export interface ResidualParentCheck { nodeId: string; label: string; distanceCorr: number; }
export interface DcorTest { dcor: number; pValue: number; }
export interface NormalityCheck { skewness: number; excessKurtosis: number; jarqueBera: number; pValue: number; }
// Two-part extensive margin: is the participation gate calibrated (predictedRate≈rate, ~exact by MLE),
// and is its residual 1(Y>0)−P̂ independent of X (a form check on the gate, over ALL rows)?
export interface GateCheck { rate: number; predictedRate: number; independence: DcorTest; }
export interface ResidualDiagnostic {
  available: boolean;
  n: number;
  perms: number;
  parents: ResidualParentCheck[];
  points: { fitted: number; residual: number }[];
  independence: DcorTest;        // joint dCor(ε, X) — the RESIT exogeneity test
  heteroskedasticity: DcorTest;  // joint dCor(ε², X) — variance-dependence (catches the hourglass)
  normality: NormalityCheck;     // Jarque–Bera on ε
  linear: boolean;               // every parent edge is linear
  identifiabilityWarning: boolean; // linear fit + Gaussian residuals ⇒ direction not identifiable
  worst: ResidualParentCheck | null;
  verdict: "ok" | "weak" | "violated";       // from the exogeneity p-value (the panel's headline)
  severity: "ok" | "weak" | "violated";      // WORST across all checks (drives the ε light + ledger)
  scale: FitLink;                            // the working scale residuals are computed on (log ⇒ "log-scale residuals")
  gate?: GateCheck | null;                   // two-part only: the extensive-margin (participation) check
}

// Cache full diagnostics by fit-output signature (coefficients + data) — the seeded permutation makes them
// deterministic, so identical inputs reuse the result. Lets the ε lights compute for every node cheaply.
const residCache = new Map<string, ResidualDiagnostic>();

// Deterministic RNG (seeded) so the permutation p-value is stable across renders (no flicker).
function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

// Double-centred Euclidean-distance matrix (Székely) of a UNIVARIATE series — flat Float64Array (row-major).
function centeredDist(v: number[]): Float64Array {
  const n = v.length;
  const d = new Float64Array(n * n);
  const rowMean = new Float64Array(n);
  let grand = 0;
  for (let i = 0; i < n; i += 1) { const vi = v[i]!, base = i * n; let rm = 0; for (let j = 0; j < n; j += 1) { const val = Math.abs(vi - v[j]!); d[base + j] = val; rm += val; } rowMean[i] = rm / n; grand += rm; }
  grand /= n * n;
  for (let i = 0; i < n; i += 1) { const rmi = rowMean[i]!, base = i * n; for (let j = 0; j < n; j += 1) d[base + j] = d[base + j]! - rmi - rowMean[j]! + grand; }
  return d;
}

// Same, for a MULTIVARIATE X (each column z-scored so no column dominates the Euclidean distance).
function centeredDistMulti(cols: number[][], n: number): Float64Array {
  const z = cols.map((c) => {
    let m = 0; for (let i = 0; i < n; i += 1) m += c[i]!; m /= n;
    let v = 0; for (let i = 0; i < n; i += 1) { const dd = c[i]! - m; v += dd * dd; }
    const sd = Math.sqrt(v / n) || 1;
    const out = new Float64Array(n); for (let i = 0; i < n; i += 1) out[i] = (c[i]! - m) / sd; return out;
  });
  const p = z.length;
  const d = new Float64Array(n * n);
  const rowMean = new Float64Array(n);
  let grand = 0;
  for (let i = 0; i < n; i += 1) {
    const base = i * n; let rm = 0;
    for (let j = 0; j < n; j += 1) { let s = 0; for (let k = 0; k < p; k += 1) { const dd = z[k]![i]! - z[k]![j]!; s += dd * dd; } const val = Math.sqrt(s); d[base + j] = val; rm += val; }
    rowMean[i] = rm / n; grand += rm;
  }
  grand /= n * n;
  for (let i = 0; i < n; i += 1) { const rmi = rowMean[i]!, base = i * n; for (let j = 0; j < n; j += 1) d[base + j] = d[base + j]! - rmi - rowMean[j]! + grand; }
  return d;
}

function frob(a: Float64Array, b: Float64Array): number { let s = 0; for (let k = 0; k < a.length; k += 1) s += a[k]! * b[k]!; return s; }

/** Distance correlation ∈ [0,1] of two UNIVARIATE series: 0 iff independent (Székely). */
export function distanceCorrelation(x: number[], y: number[]): number {
  const n = x.length;
  if (n < 4) return 0;
  const a = centeredDist(x), b = centeredDist(y);
  const denom = Math.sqrt(frob(a, a) * frob(b, b));
  return denom < 1e-12 ? 0 : Math.sqrt(Math.max(0, frob(a, b)) / denom);
}

/** dCor + PERMUTATION p-value: shuffle the pairing R times (breaks dependence) → exact null. Both matrices
 *  are pre-centred; permuting only re-pairs, so dVarX/dVarY stay fixed and only the cross term recomputes. */
function dcorPermTest(a: Float64Array, b: Float64Array, n: number, perms: number, seed: number): DcorTest {
  const dvx = frob(a, a), dvy = frob(b, b);
  const denom = Math.sqrt(dvx * dvy);
  if (denom < 1e-12) return { dcor: 0, pValue: 1 };
  const stat = Math.sqrt(Math.max(0, frob(a, b)) / denom);
  const rng = lcg(seed);
  const perm = new Int32Array(n); for (let i = 0; i < n; i += 1) perm[i] = i;
  let ge = 1; // +1 for the observed statistic itself (Monte-Carlo p-value)
  for (let r = 0; r < perms; r += 1) {
    for (let i = n - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); const t = perm[i]!; perm[i] = perm[j]!; perm[j] = t; }
    let num = 0;
    for (let i = 0; i < n; i += 1) { const base = i * n, pib = perm[i]! * n; for (let j = 0; j < n; j += 1) num += a[base + j]! * b[pib + perm[j]!]!; }
    if (Math.sqrt(Math.max(0, num) / denom) >= stat - 1e-12) ge += 1;
  }
  return { dcor: stat, pValue: ge / (perms + 1) };
}

/** Jarque–Bera non-Gaussianity of the residuals: JB = n/6·(S² + (K−3)²/4) ~ χ²₂ ⇒ p = e^(−JB/2). */
function jarqueBera(v: number[]): NormalityCheck {
  const n = v.length;
  let m = 0; for (const x of v) m += x; m /= n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const x of v) { const d = x - m, d2 = d * d; m2 += d2; m3 += d2 * d; m4 += d2 * d2; }
  m2 /= n; m3 /= n; m4 /= n;
  const sd = Math.sqrt(m2) || 1;
  const skewness = m3 / (sd * sd * sd);
  const excessKurtosis = m2 > 0 ? m4 / (m2 * m2) - 3 : 0;
  const jarqueBeraStat = (n / 6) * (skewness * skewness + (excessKurtosis * excessKurtosis) / 4);
  return { skewness, excessKurtosis, jarqueBera: jarqueBeraStat, pValue: Math.exp(-jarqueBeraStat / 2) };
}

/** RESIT-style residual diagnostics on a fitted CONTINUOUS data node. */
// cap/perms are generous because the result is CACHED by fit signature — it only recomputes when a fit
// actually changes, so power matters more than per-call speed here.
export function residualDiagnostics(input: LegacyGraphDocument | ModelDocument, nodeId: string, cap = 240, perms = 199, seed = 0): ResidualDiagnostic {
  const intent = input.schemaVersion !== 2 ? input : null;
  const empty: ResidualDiagnostic = { available: false, n: 0, perms, parents: [], points: [], independence: { dcor: 0, pValue: 1 }, heteroskedasticity: { dcor: 0, pValue: 1 }, normality: { skewness: 0, excessKurtosis: 0, jarqueBera: 0, pValue: 1 }, linear: true, identifiabilityWarning: false, worst: null, verdict: "ok", severity: "ok", scale: "identity", gate: null };
  const node = input.graph.nodes.find((n) => n.id === nodeId);
  const observed = input.schemaVersion !== 2 ? documentObservedData(input) : legacyObservedData(input);
  const col = observed.column(nodeId);
  if (!node || !col || col.dataColumn < 0) return empty;
  if (normalizeVariableModel(node.variable).valueType === "binary") return empty;
  if (intent) {
    if (intent.dgp.nodeSources[nodeId]?.kind === "empirical") return empty;
  } else if (!nodeGeneratesFromObserved(observed as DocumentObservedData, nodeId)) return empty;
  // The compatibility view materializes concrete mechanisms. Build it only after the cheap native
  // attachment/source gates above; the app asks for every node and most nodes have no residual diagnostic.
  const document: LegacyGraphDocument = input.schemaVersion !== 2 ? legacyComputationDocument(input) : input;
  const drawn = intent
    ? document.graph.edges.filter((edge) => edge.kind === "directed" && edge.target === nodeId &&
      intent.dgp.edgeRealizations[edge.id]?.kind === "equation" && Boolean(observed.column(edge.source)))
    : drawnDataParents(document, nodeId, observed as DocumentObservedData);
  if (drawn.length === 0) return empty;
  const resolved = observed.resolve(col);
  const rows = resolved?.dataset.rows ?? [];
  if (rows.length < 20) return empty;
  const mech = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
  const parentCols = drawn
    .map((edge) => {
      const pc = observed.column(edge.source);
      const em = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
      // Carry the MECHANISM, not just a coefficient. The fitted value must be reconstructed by the
      // simulator's own edgeContribution, or a log_linear edge silently contributes ZERO to it — and the
      // "residual" we then test is missing that whole term, so the diagnostic reports a huge spurious
      // dependence on exactly the predictor the user just transformed. (It did: re75 dCor 0.53 on a
      // correctly-specified log fit.) The gate has the same requirement: its coefficients are FIT on the
      // basis columns, so they must be applied to basis(x) here too.
      return { edge, col: pc, mech: em, basis: edgeBasis(em), kind: em.kind, label: document.graph.nodes.find((n) => n.id === edge.source)?.label ?? edge.source };
    })
    .filter((p): p is typeof p & { col: NonNullable<typeof p.col> } =>
      Boolean(p.col && p.col.datasetId === col.datasetId && p.col.dataColumn >= 0));
  if (parentCols.length === 0) return empty;

  const sig = `${selectedColumnSignature(col)}|${mech.intercept}|${normalizeVariableModel(node.variable).valueType}|cap${cap}|p${perms}|s${seed}|` +
    parentCols.map((p) => `${selectedColumnSignature(p.col)}:${JSON.stringify(p.mech)}`).join(",") +
    (mech.gate ? `|g${mech.gate.intercept}:${parentCols.map((p) => mech.gate!.coefficients[p.edge.source] ?? 0).join(",")}` : "");
  const cached = residCache.get(sig);
  if (cached) return cached;

  // Residuals live on the node's LINK scale (log(Y)−η̂ for a log-linked node), so ε⊥X and the normality
  // check test the assumption the model actually makes. Rows outside the link domain (Y≤0 under log) drop out.
  const scale = linkForValueType(normalizeVariableModel(node.variable).valueType, mech.combiner).link;
  const gy = rows.map((r) => applyLink(r[col.dataColumn] ?? 0, scale));
  const fitted = rows.map((r) => mech.intercept + parentCols.reduce((s, p) => s + edgeContribution(r[p.col.dataColumn] ?? 0, p.mech), 0));
  const resid = gy.map((v, i) => v - fitted[i]!);
  const valid: number[] = [];
  for (let i = 0; i < rows.length; i += 1) if (Number.isFinite(resid[i])) valid.push(i);
  if (valid.length < 20) return empty;
  const stride = Math.max(1, Math.floor(valid.length / cap));
  const idx: number[] = [];
  for (let k = 0; k < valid.length; k += stride) idx.push(valid[k]!);
  const n = idx.length;
  const rs = idx.map((i) => resid[i]!);
  const parentSeries = parentCols.map((p) => idx.map((i) => rows[i]![p.col.dataColumn] ?? 0));

  const parents: ResidualParentCheck[] = parentCols.map((p, k) => ({ nodeId: p.edge.source, label: p.label, distanceCorr: distanceCorrelation(rs, parentSeries[k]!) }));
  const worst = parents.reduce<ResidualParentCheck | null>((w, p) => (!w || p.distanceCorr > w.distanceCorr ? p : w), null);

  const aX = centeredDistMulti(parentSeries, n);
  const independence = dcorPermTest(aX, centeredDist(rs), n, perms, (0x1a2b3c ^ seed) >>> 0);
  const heteroskedasticity = dcorPermTest(aX, centeredDist(rs.map((r) => r * r)), n, perms, (0x4d5e6f ^ seed) >>> 0);
  const normality = jarqueBera(rs);
  const linear = parentCols.every((p) => p.kind === "linear");
  const identifiabilityWarning = linear && normality.pValue > 0.1; // linear + Gaussian residuals ⇒ unidentifiable
  const verdict = independence.pValue >= 0.1 ? "ok" : independence.pValue >= 0.01 ? "weak" : "violated";

  // Two-part extensive margin (gate): over ALL rows (participation is observed for everyone, unlike the
  // Y>0-only intensive residuals above), check the gate is calibrated and its residual 1(Y>0)−P̂ is ⊥ X.
  let gate: GateCheck | null = null;
  const gm = mech.gate;
  if (normalizeVariableModel(node.variable).valueType === "semicontinuous" && gm) {
    const gValid: number[] = [];
    for (let i = 0; i < rows.length; i += 1) if (parentCols.every((p) => Number.isFinite(rows[i]![p.col.dataColumn]))) gValid.push(i);
    if (gValid.length >= 20) {
      const gstride = Math.max(1, Math.floor(gValid.length / cap));
      const gidx: number[] = [];
      for (let k = 0; k < gValid.length; k += gstride) gidx.push(gValid[k]!);
      const gn = gidx.length;
      const sgm = (x: number) => 1 / (1 + Math.exp(-x));
      const part: number[] = gidx.map((i) => ((rows[i]![col.dataColumn] ?? 0) > 0 ? 1 : 0));
      const pPred = gidx.map((i) => sgm(gm.intercept + parentCols.reduce((s, p) => {
        const x = rows[i]![p.col.dataColumn] ?? 0;
        return s + (gm.coefficients[p.edge.source] ?? 0) * (p.basis ? p.basis(x) : x);
      }, 0)));
      const gResid = part.map((y, k) => y - pPred[k]!);
      const gSeries = parentCols.map((p) => gidx.map((i) => rows[i]![p.col.dataColumn] ?? 0));
      const gInd = dcorPermTest(centeredDistMulti(gSeries, gn), centeredDist(gResid), gn, perms, (0x7a8b9c ^ seed) >>> 0);
      gate = { rate: part.reduce((a, b) => a + b, 0) / gn, predictedRate: pPred.reduce((a, b) => a + b, 0) / gn, independence: gInd };
    }
  }

  // The ε light reflects the WORST check: a clear exogeneity violation (intensive OR gate) is red; a
  // borderline exogeneity, failing homoskedasticity, strong non-Gaussianity, or a weak gate is yellow.
  const gateBad = gate ? gate.independence.pValue < 0.01 : false;
  const gateWeak = gate ? gate.independence.pValue < 0.05 : false;
  const severity: "ok" | "weak" | "violated" = (independence.pValue < 0.01 || gateBad)
    ? "violated"
    : (independence.pValue < 0.1 || heteroskedasticity.pValue < 0.05 || normality.pValue < 0.01 || gateWeak) ? "weak" : "ok";
  const points = idx.map((i) => ({ fitted: fitted[i]!, residual: resid[i]! }));
  const result: ResidualDiagnostic = { available: true, n, perms, parents, points, independence, heteroskedasticity, normality, linear, identifiabilityWarning, worst, verdict, severity, scale, gate };
  if (residCache.size > 400) residCache.clear();
  residCache.set(sig, result);
  return result;
}
