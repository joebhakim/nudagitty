import { chartFrame } from "../../../shared/charts/chartFrame";
import { CurveMarks, PointMarks } from "../../../shared/charts/PlotMarks";
import { finiteDomain, pairedPoints } from "../../../shared/charts/plotData";
import { SOURCE_COLORS } from "../../../shared/charts/chartColors";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { buildDistributionQuantile, sampleDVineModerated, simpleEdge, normalizeEdgeMechanism, moderationTau, samplePair, copulaParam, tailDependence, ARCHIMEDEAN_FAMILIES } from "@nudagitty/core";
import type { CopulaFamily, CopulaRotation, EdgeMechanism, EdgeMechanismKind, MixtureEdge, Moderation, NodeDistribution, PairCopula, PiecewisePoint } from "@nudagitty/core";
import { defaultDistribution } from "../../../shared/simulation/distributionPlot";
import "./copula-component.css";

// ---------------------------------------------------------------------------
// CopulaAuthor — the reusable dependence-authoring widget.
//   · a reorderable line of variables (a D-vine); each carries a marginal
//   · a pair-copula on every vine edge (Tree 1 = adjacent/direct; deeper = conditional)
//   · live previews in rank space (pure dependence) and data space (marginals applied)
// In the app the marginals come from the DAG nodes; here they are user-picked.
// ---------------------------------------------------------------------------

export interface CopulaVariable { id: string; name: string; marginal: NodeDistribution }
export interface VineSpec { order: number[]; trees: MixtureEdge[][]; depth: number }

// The conditional-function ("τ by <var>") shapes we expose — each maps to an engine EdgeMechanism.
type ModKind = "constant" | "linear" | "logistic" | "step" | "saturating" | "hill" | "piecewise" | "spline";
const MOD_KINDS: ModKind[] = ["constant", "linear", "logistic", "step", "saturating", "hill", "piecewise", "spline"];
const MOD_LABEL: Record<ModKind, string> = {
  constant: "constant", linear: "linear ramp", logistic: "logistic S-curve", step: "step",
  saturating: "saturating", hill: "hill / bell", piecewise: "piecewise (drag)", spline: "spline (drag)"
};
function modKindOf(m: Moderation): ModKind {
  if (m.by === null || !m.mechanism) return "constant";
  switch (m.mechanism.kind) {
    case "smooth_threshold": return "logistic";
    case "threshold": return "step";
    case "saturating": return "saturating";
    case "hill_emax": return "hill";
    case "piecewise_linear": return "piecewise";
    case "monotone_spline": return "spline";
    default: return "linear";
  }
}
function rampPoints(lo: number, hi: number, n: number): PiecewisePoint[] {
  return Array.from({ length: n }, (_, i) => { const t = i / (n - 1); return { x: lo + t * (hi - lo), y: -1.6 + 3.2 * t }; });
}
// Build a moderation curve of the conditioning variable over its data-space domain {lo,mid,hi},
// with defaults scaled to that domain so the curve spans a useful τ range immediately.
function buildModeration(kind: ModKind, byPos: number, dom: { lo: number; mid: number; hi: number }, prevConst = 0.3): Moderation {
  const { lo, mid, hi } = dom;
  const span = Math.max(1e-3, hi - lo);
  if (kind === "constant") return { by: null, constant: prevConst };
  const mk = (m: Partial<EdgeMechanism> & { kind: EdgeMechanismKind }): Moderation => ({ by: byPos, constant: 0, mechanism: normalizeEdgeMechanism(m) });
  switch (kind) {
    case "linear": return mk({ kind: "linear", coefficient: 4 / span });
    case "logistic": return mk({ kind: "smooth_threshold", threshold: mid, steepness: 5 / span, scale: 3 });
    case "step": return mk({ kind: "threshold", threshold: mid, low: -1.3, high: 1.3 });
    case "saturating": return mk({ kind: "saturating", midpoint: mid, steepness: 4 / span, scale: 2.2 });
    case "hill": return mk({ kind: "hill_emax", ec50: Math.max(0.3, Math.abs(mid) + span / 4), exponent: 2, maxEffect: 2.6, baseline: 0 });
    case "piecewise": return mk({ kind: "piecewise_linear", points: rampPoints(lo, hi, 5) });
    case "spline": return mk({ kind: "monotone_spline", points: rampPoints(lo, hi, 5) });
  }
}
// Invert the copula-vine τ link so a handle dragged in τ-space maps back to the mechanism's pre-link
// contribution (mirrors tauLink: tanh for gaussian/frank, positive-sigmoid for the archimedeans).
function inverseTauLink(family: CopulaFamily, tau: number): number {
  if (family === "clayton" || family === "gumbel") {
    const p = Math.min(0.999, Math.max(0.001, (tau - 0.02) / 0.96));
    return Math.log(p / (1 - p));
  }
  const z = Math.min(0.999, Math.max(-0.999, tau / 0.95));
  return 0.5 * Math.log((1 + z) / (1 - z));
}
// A single mechanism param a slider can nudge (kind-specific); returns null when the kind has none.
function primaryParam(mech: EdgeMechanism): { key: keyof EdgeMechanism; label: string; min: number; max: number; step: number } | null {
  switch (mech.kind) {
    case "linear": return { key: "coefficient", label: "slope", min: -4, max: 4, step: 0.05 };
    case "smooth_threshold": return { key: "steepness", label: "steepness", min: 0.1, max: 8, step: 0.1 };
    case "saturating": return { key: "steepness", label: "steepness", min: 0.1, max: 6, step: 0.1 };
    case "hill_emax": return { key: "exponent", label: "sharpness", min: 1, max: 6, step: 0.1 };
    case "threshold": return { key: "high", label: "jump", min: 0.1, max: 3, step: 0.05 };
    default: return null;
  }
}
// A secondary "center/threshold" param slider where the shape has one.
function centerParam(mech: EdgeMechanism, dom: { lo: number; hi: number }): { key: keyof EdgeMechanism; label: string } | null {
  if (mech.kind === "smooth_threshold" || mech.kind === "threshold") return { key: "threshold", label: "midpoint" };
  if (mech.kind === "saturating") return { key: "midpoint", label: "center" };
  if (mech.kind === "hill_emax") return { key: "ec50", label: "half-point" };
  return null;
}

const FAMILY_LABEL: Record<CopulaFamily, string> = {
  independence: "independence", gaussian: "Gaussian", frank: "Frank", clayton: "Clayton", gumbel: "Gumbel"
};
const MARGINAL_KINDS: NodeDistribution["kind"][] = [
  "normal", "lognormal", "uniform", "exponential", "laplace", "student_t", "gamma", "beta", "bernoulli", "poisson", "categorical", "constant"
];
const DISCRETE_KINDS = new Set(["bernoulli", "poisson", "categorical"]);
const N = 1400;

function seededBase(d: number): number[][] {
  let s = 0x9e3779b1 ^ (d * 2654435761);
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return Array.from({ length: N }, () => Array.from({ length: d }, () => rnd()));
}
function kendallSub(xs: number[], ys: number[], cap = 260): number {
  const n = Math.min(xs.length, cap); let c = 0, d = 0;
  for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
    const a = (xs[i]! - xs[j]!) * (ys[i]! - ys[j]!); if (a > 0) c += 1; else if (a < 0) d += 1;
  }
  return (c - d) / (c + d || 1);
}
const fmt = (v: number, dg = 2) => (v >= 0 ? "+" : "") + v.toFixed(dg);

// --- "atom confession" helpers: what discrete/atomic marginals hide ---
// τ_b (tie-corrected Kendall's τ) of the GENERATED data — the achieved rank association, which
// atoms compress below the latent copula τ.
function kendallB(xs: number[], ys: number[], cap = 320): number {
  const n = Math.min(xs.length, ys.length, cap);
  let c = 0, d = 0, xt = 0, yt = 0;
  for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
    const a = xs[i]! - xs[j]!, b = ys[i]! - ys[j]!;
    if (a === 0 && b === 0) continue;
    if (a === 0) { xt += 1; continue; }
    if (b === 0) { yt += 1; continue; }
    if (a * b > 0) c += 1; else d += 1;
  }
  return (c - d) / (Math.sqrt((c + d + yt) * (c + d + xt)) || 1);
}
function distinctCount(xs: number[], cap = 800): number {
  const s = new Set<number>();
  for (let i = 0; i < Math.min(xs.length, cap); i += 1) s.add(Math.round(xs[i]! * 1e6));
  return s.size;
}
// Max attainable Pearson correlation between two binaries with means p, q (the discrete Fréchet bound).
function frechetCapBinary(p: number, q: number): number {
  return (Math.min(p, q) - p * q) / (Math.sqrt(p * (1 - p) * q * (1 - q)) || 1);
}
function hiFraction(xs: number[]): number {
  let mx = -Infinity; for (const v of xs) if (v > mx) mx = v;
  let c = 0; for (const v of xs) if (v === mx) c += 1;
  return c / (xs.length || 1);
}

const NATIVE_LABEL: Record<CopulaFamily, string> = { independence: "—", gaussian: "ρ", frank: "θ", clayton: "θ", gumbel: "θ" };

/**
 * The focused edge's "one knob, several dials" readout. τ is the family-invariant knob; the native
 * parameter (ρ for Gaussian, θ for the Archimedeans), Spearman, tail dependence, and the ACHIEVED τ_b
 * are all DERIVED readouts of that one number — which is why a single equicorrelated ρ-slider was a lie
 * for 3+ variables (each pair has its own τ). This lives on the FOCUSED edge, so a 2-variable block —
 * one always-focused edge — reads as one knob with its dials, the old friendly experience made honest.
 * A moderated edge's τ is a function of a conditioning variable, so it reads as a RANGE; a mixture has
 * no single τ, so the achieved value leads.
 */
function EdgeDials(props: { edge: MixtureEdge; achievedTau: number; moderatorName?: string; moderatorData?: number[] }) {
  const c0 = props.edge.components[0]!;
  const family = c0.family;
  const mixture = props.edge.components.length > 1;
  const moderated = modKindOf(c0.tau) !== "constant";

  if (moderated) {
    const sorted = [...(props.moderatorData ?? [])].sort((a, b) => a - b);
    const taus = sorted.length ? moderatorFrames(c0.tau, family, sorted).map((f) => f.tau) : [0];
    const tauLo = Math.min(...taus), tauHi = Math.max(...taus);
    const rhoLo = copulaParam({ family, tau: tauLo, rotation: c0.rotation });
    const rhoHi = copulaParam({ family, tau: tauHi, rotation: c0.rotation });
    return (
      <div className="ca-dials">
        <span className="ca-dials-lead">τ varies by {props.moderatorName ?? "the conditioning variable"} — a function, not a scalar</span>
        <dl>
          <div><dt>τ range</dt><dd className="range">{fmt(tauLo)} … {fmt(tauHi)}</dd></div>
          <div><dt>{NATIVE_LABEL[family]} range</dt><dd className="range">{fmt(rhoLo)} … {fmt(rhoHi)}</dd></div>
          <div><dt>pooled achieved τ<sub>b</sub></dt><dd>{fmt(props.achievedTau)}</dd></div>
        </dl>
        <span className="ca-dials-note">The gap between the authored range and the pooled achieved τ<sub>b</sub> is the non-simplified vine: each level of the moderator is coupled, but the pooled copula can look far weaker — even independent. Edit the curve below.</span>
      </div>
    );
  }
  if (mixture) {
    return (
      <div className="ca-dials">
        <span className="ca-dials-lead">mixture of {props.edge.components.length} families — no single τ</span>
        <dl>
          <div><dt>achieved τ<sub>b</sub></dt><dd>{fmt(props.achievedTau)}</dd></div>
        </dl>
        <div className="ca-dials-components">
          {props.edge.components.map((c, i) => (
            <div className="ca-dials-comp" key={i}>
              <span className="ca-dials-fam">{FAMILY_LABEL[c.family]}</span>
              <span>τ {modKindOf(c.tau) === "constant" ? fmt(c.tau.constant) : "∿"}</span>
              <span>w {fmt(props.edge.weights[i]?.constant ?? 0)}</span>
            </div>
          ))}
        </div>
        <span className="ca-dials-note">A mixture has no single τ — the achieved τ<sub>b</sub> above is the one number that integrates the components. The weights are softmax logits.</span>
      </div>
    );
  }
  if (family === "independence") {
    return <div className="ca-dials"><span className="ca-dials-lead">independent</span><span className="ca-dials-note">τ ≡ 0 — no coupling on this edge</span></div>;
  }
  const tau = c0.tau.constant;
  const pc: PairCopula = { family, tau, rotation: c0.rotation };
  const native = copulaParam(pc);
  const isArch = ARCHIMEDEAN_FAMILIES.includes(family);
  const [lamL, lamU] = isArch ? tailDependence(pc) : [0, 0];
  const tailStr = lamL > 0.005 || lamU > 0.005
    ? [lamL > 0.005 ? `↓${lamL.toFixed(2)}` : "", lamU > 0.005 ? `↑${lamU.toFixed(2)}` : ""].filter(Boolean).join(" ")
    : "none";
  return (
    <div className="ca-dials">
      <span className="ca-dials-lead">one knob, several dials</span>
      <dl>
        <div><dt>τ</dt><dd>{fmt(tau)}</dd></div>
        <div><dt>{NATIVE_LABEL[family]}</dt><dd>{fmt(native)}</dd></div>
        {family === "gaussian" && <div><dt>Spearman ρ<sub>s</sub></dt><dd>{fmt((6 / Math.PI) * Math.asin(native / 2))}</dd></div>}
        {isArch && (c0.rotation ?? 0) !== 0 && <div><dt>rotation</dt><dd>{c0.rotation}°</dd></div>}
        {isArch && <div><dt>tail λ <span className="ca-dials-hint">↓lo ↑hi</span></dt><dd>{tailStr}</dd></div>}
        <div><dt>achieved τ<sub>b</sub></dt><dd>{fmt(props.achievedTau)}</dd></div>
      </dl>
    </div>
  );
}

export function CopulaAuthor(props: {
  variables: CopulaVariable[];
  spec: VineSpec;
  onSpec: (spec: VineSpec) => void;
  onMarginal?: (variableIndex: number, marginal: NodeDistribution) => void;
  marginalsReadOnly?: boolean;
}) {
  const { variables, spec, onSpec } = props;
  const d = variables.length;
  const [focus, setFocus] = useState<[number, number]>([0, 0]); // focused edge [tree, edge] for the copula view
  const [confess, setConfess] = useState(false); // reveal what atomic marginals hide
  // trivariate view — three freely-chosen variables at once (only meaningful for d ≥ 3)
  const [axes3, setAxes3] = useState<[number, number, number]>([0, 1, 2]);
  const [space3, setSpace3] = useState<"data" | "rank">("data");
  const [mode3, setMode3] = useState<"points" | "density">("points");

  const base = useMemo(() => seededBase(d), [d]);
  const quantiles = useMemo(() => variables.map((v) => buildDistributionQuantile(v.marginal)), [variables]);

  // sample the joint: vine → position-order uniforms → reorder to variables → apply marginals.
  // Also collect each edge's conditional-rank pseudo-observations (the copula's own arguments).
  const { uCols, dataCols, pseudoByEdge, tauByEdge } = useMemo(() => {
    const uCols: number[][] = Array.from({ length: d }, () => []);
    const dataCols: number[][] = Array.from({ length: d }, () => []);
    const pseudoByEdge: Record<string, { u: number[]; v: number[] }> = {};
    const positionQ = spec.order.map((vi) => quantiles[vi]!);
    for (const w of base) {
      const pseudo: Record<string, [number, number]> = {};
      const { u, data } = sampleDVineModerated(spec.trees, w, positionQ, pseudo);
      for (let p = 0; p < d; p += 1) {
        const vi = spec.order[p]!;
        uCols[vi]!.push(u[p]!);
        dataCols[vi]!.push(data[p]!);
      }
      for (const key in pseudo) {
        (pseudoByEdge[key] ??= { u: [], v: [] });
        pseudoByEdge[key]!.u.push(pseudo[key]![0]);
        pseudoByEdge[key]!.v.push(pseudo[key]![1]);
      }
    }
    // The ACHIEVED τ per edge, in rank space (the copula's own arguments) — a uniform "did the sampler
    // realize the τ I asked for" across all trees. For a moderated edge this is the moderator-POOLED τ.
    const tauByEdge: Record<string, number> = {};
    for (const key in pseudoByEdge) tauByEdge[key] = kendallB(pseudoByEdge[key]!.u, pseudoByEdge[key]!.v);
    return { uCols, dataCols, pseudoByEdge, tauByEdge };
  }, [base, spec, quantiles, d]);

  const edgeAt = (tree: number, edge: number): MixtureEdge => spec.trees[tree]?.[edge] ?? simpleEdge("independence", 0);
  const mutateEdge = (tree: number, edge: number, fn: (e: MixtureEdge) => MixtureEdge) => {
    const trees = spec.trees.map((t) => t.slice());
    while (trees.length <= tree) trees.push([]);
    trees[tree]![edge] = fn(trees[tree]![edge] ?? simpleEdge("independence", 0));
    onSpec({ ...spec, trees });
    setFocus([tree, edge]); // editing an edge focuses it, so the copula view follows
  };
  const setComponent = (tree: number, edge: number, ci: number, patch: { family?: CopulaFamily; rotation?: CopulaRotation; tau?: Moderation }) => mutateEdge(tree, edge, (ed) => {
    const comps = ed.components.slice();
    let comp = { ...comps[ci]!, ...(patch.family !== undefined ? { family: patch.family } : {}), ...(patch.rotation !== undefined ? { rotation: patch.rotation } : {}), ...(patch.tau !== undefined ? { tau: patch.tau } : {}) };
    if (ARCHIMEDEAN_FAMILIES.includes(comp.family) && comp.tau.by === null && comp.tau.constant < 0.02) comp = { ...comp, tau: { by: null, constant: 0.3 } };
    if (!ARCHIMEDEAN_FAMILIES.includes(comp.family)) comp = { ...comp, rotation: 0 };
    comps[ci] = comp;
    return { ...ed, components: comps };
  });
  const setEdge = (tree: number, edge: number, patch: { family?: CopulaFamily; rotation?: CopulaRotation; tau?: Moderation }) => setComponent(tree, edge, 0, patch);
  const addComponent = (tree: number, edge: number) => mutateEdge(tree, edge, (ed) => ({ components: [...ed.components, { family: "clayton", rotation: 0, tau: { by: null, constant: 0.4 } }], weights: [...ed.weights, { by: null, constant: 0 }] }));
  const removeComponent = (tree: number, edge: number, ci: number) => mutateEdge(tree, edge, (ed) => (ed.components.length <= 1 ? ed : { components: ed.components.filter((_, i) => i !== ci), weights: ed.weights.filter((_, i) => i !== ci) }));
  const setWeight = (tree: number, edge: number, ci: number, w: number) => mutateEdge(tree, edge, (ed) => { const weights = ed.weights.slice(); weights[ci] = { by: null, constant: w }; return { ...ed, weights }; });
  const swap = (p: number, q: number) => {
    if (q < 0 || q >= d) return;
    const order = spec.order.slice();
    [order[p], order[q]] = [order[q]!, order[p]!];
    onSpec({ ...spec, order }); // structure changes; keep the copulas positionally
  };
  const setDepth = (depth: number) => onSpec({ ...spec, depth: Math.max(1, Math.min(d - 1, depth)) });

  const hasDiscrete = variables.some((v) => DISCRETE_KINDS.has(v.marginal.kind));

  // Resolve the focused edge (clamped for depth/dimension changes) → its variables + pseudo-obs.
  const safeTree = Math.max(0, Math.min(focus[0], spec.depth - 1));
  const safeEdge = Math.max(0, Math.min(focus[1], d - 2 - safeTree));
  const faPos = safeEdge, fbPos = safeEdge + safeTree + 1;
  const fa = spec.order[faPos]!, fb = spec.order[fbPos]!;
  const between = spec.order.slice(faPos + 1, fbPos).map((k) => variables[k]!.name).join(", ");
  const focusPseudo = pseudoByEdge[`${safeTree}:${safeEdge}`] ?? { u: [], v: [] };

  return (
    <div className="copula-author">
      {/* the line of variables */}
      <div className="ca-line">
        {spec.order.map((vi, p) => (
          <div className="ca-chip" key={variables[vi]!.id}>
            <div className="ca-chip-reorder">
              <button onClick={() => swap(p, p - 1)} disabled={p === 0} aria-label="move left">◀</button>
              <span className="ca-chip-name">{variables[vi]!.name}</span>
              <button onClick={() => swap(p, p + 1)} disabled={p === d - 1} aria-label="move right">▶</button>
            </div>
            {props.marginalsReadOnly
              ? <div className="ca-chip-marginal">{variables[vi]!.marginal.kind}</div>
              : <select value={variables[vi]!.marginal.kind}
                  onChange={(e) => props.onMarginal?.(vi, defaultDistribution(e.target.value as NodeDistribution["kind"]))}>
                  {MARGINAL_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>}
          </div>
        ))}
      </div>

      {/* the vine trees */}
      <div className="ca-trees">
        {Array.from({ length: spec.depth }, (_, tree) => {
          const edges = d - 1 - tree;
          if (edges <= 0) return null;
          return (
            <div className="ca-tree" key={tree}>
              <div className="ca-tree-label">{tree === 0 ? "Tree 1 · direct" : `Tree ${tree + 1} · conditional`}</div>
              <div className="ca-edges">
                {Array.from({ length: edges }, (_, e) => {
                  const va = spec.order[e]!, vb = spec.order[e + tree + 1]!;
                  const between = spec.order.slice(e + 1, e + tree + 1).map((k) => variables[k]!.name).join(",");
                  const c0 = edgeAt(tree, e).components[0]!;
                  const arch = ARCHIMEDEAN_FAMILIES.includes(c0.family);
                  const active = focus[0] === tree && focus[1] === e;
                  const mk = modKindOf(c0.tau);
                  const modByPos = e + 1;                       // the nearest conditioning variable
                  const modVarIdx = spec.order[modByPos]!;
                  const modName = variables[modVarIdx]?.name ?? "";
                  const modDom = domainMid(dataCols[modVarIdx] ?? []);
                  return (
                    <div className={`ca-edge${active ? " active" : ""}`} key={e} onClick={() => setFocus([tree, e])}>
                      <div className="ca-edge-title">{variables[va]!.name} — {variables[vb]!.name}{tree > 0 && <span className="ca-cond"> | {between}</span>}</div>
                      <select value={c0.family} onClick={(ev) => ev.stopPropagation()} onChange={(ev) => setEdge(tree, e, { family: ev.target.value as CopulaFamily })}>
                        {(["independence", "gaussian", "frank", "clayton", "gumbel"] as CopulaFamily[]).map((f) => <option key={f} value={f}>{FAMILY_LABEL[f]}</option>)}
                      </select>
                      {mk === "constant" ? (
                        <div className="ca-edge-tau">
                          <input type="range" min={arch ? 0.02 : -0.9} max={0.9} step={0.01} value={c0.tau.constant}
                            onClick={(ev) => ev.stopPropagation()}
                            onChange={(ev) => setEdge(tree, e, { tau: { by: null, constant: +ev.target.value } })} />
                          <span>τ {fmt(c0.tau.constant)}</span>
                        </div>
                      ) : (
                        <div className="ca-edge-tau ca-edge-moderated" onClick={(ev) => { ev.stopPropagation(); setFocus([tree, e]); }} title="edit the conditional curve in the panel below">
                          <span>∿ {MOD_LABEL[mk]} of {modName} · edit ↓</span>
                        </div>
                      )}
                      {arch && mk === "constant" && (
                        <div className="ca-rot" onClick={(ev) => ev.stopPropagation()}>
                          {[0, 90, 180, 270].map((r) => (
                            <button key={r} className={(c0.rotation ?? 0) === r ? "on" : ""} onClick={() => setEdge(tree, e, { rotation: r as CopulaRotation })}>{r}°</button>
                          ))}
                        </div>
                      )}
                      {tree > 0 && (
                        <div className="ca-mod" onClick={(ev) => ev.stopPropagation()}>
                          <div className="ca-mod-row">
                            <span>τ&nbsp;by</span>
                            <select value={mk === "constant" ? "constant" : "curve"}
                              onChange={(ev) => setEdge(tree, e, { tau: ev.target.value === "constant" ? { by: null, constant: c0.tau.constant || 0.3 } : buildModeration("saturating", modByPos, modDom, c0.tau.constant) })}>
                              <option value="constant">constant</option>
                              <option value="curve">∿ curve of {modName}</option>
                            </select>
                          </div>
                        </div>
                      )}
                      <div className="ca-mod" onClick={(ev) => ev.stopPropagation()}>
                        {edgeAt(tree, e).components.slice(1).map((comp, i) => {
                          const ci = i + 1;
                          return (
                            <div className="ca-mod-row" key={ci} title="mixture component: family · τ · weight">
                              <select value={comp.family} onChange={(ev) => setComponent(tree, e, ci, { family: ev.target.value as CopulaFamily })}>
                                {(["gaussian", "frank", "clayton", "gumbel"] as CopulaFamily[]).map((f) => <option key={f} value={f}>{FAMILY_LABEL[f]}</option>)}
                              </select>
                              <input type="range" min={ARCHIMEDEAN_FAMILIES.includes(comp.family) ? 0.02 : -0.9} max={0.9} step={0.01} value={comp.tau.constant} onChange={(ev) => setComponent(tree, e, ci, { tau: { by: null, constant: +ev.target.value } })} />
                              <input type="range" min={-3} max={3} step={0.1} value={edgeAt(tree, e).weights[ci]?.constant ?? 0} onChange={(ev) => setWeight(tree, e, ci, +ev.target.value)} />
                              <button onClick={() => removeComponent(tree, e, ci)}>×</button>
                            </div>
                          );
                        })}
                        <button className="ca-mix-add" onClick={() => addComponent(tree, e)}>+ mix a family</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        <div className="ca-depth">
          <button onClick={() => setDepth(spec.depth - 1)} disabled={spec.depth <= 1}>− fewer trees</button>
          <span>truncation K = {spec.depth} of {d - 1}</span>
          <button onClick={() => setDepth(spec.depth + 1)} disabled={spec.depth >= d - 1}>+ deeper (conditional)</button>
        </div>
        {hasDiscrete && <p className="ca-note">A discrete marginal is in play — attainable dependence is capped by the Fréchet–Hoeffding bounds, so extreme τ may not be reachable for those pairs (bound-surfacing is a follow-up).</p>}
      </div>

      {/* previews */}
      <p className="ca-note">Conditional edges can be <b>moderated</b> — set τ&nbsp;by the conditioning variable (a non-simplified vine: the sex/height case). The focused edge's density is the copula in <b>conditional-rank space</b> (the pseudo-observations F(a|D), F(b|D); moderator-averaged when moderated); the SPLOM is the <b>observable marginal</b> joint, which integrates over everything.</p>
      <div className="ca-preview">
        <div className="ca-splom-wrap">
          <div className="ca-cap">observable marginal joint — every pair, marginals applied
            <button className="ca-confess-btn" onClick={() => setConfess((c) => !c)}>{confess ? "hide" : "⚠ what the atoms hide"}</button>
          </div>
          {confess && <p className="ca-note ca-confess-note">Atoms confess: where a marginal has point masses (binary / count / categorical), Sklar's copula is <b>unidentified</b> across the gaps — for a binary pair, everything but one grid point. Generatively that free region is <b>invisible</b> (NORTA reads the copula only at grid values), so the DGP is unambiguous — but the authored τ is a <b>latent</b> knob the atoms compress. Below, <b>got</b> is the achieved association (Kendall τ<sub>b</sub> of the generated data); <b>cap</b> is the Fréchet bound — the most a binary pair's marginals allow.</p>}
          <Splom variables={variables} dataCols={dataCols} uCols={uCols} highlight={[Math.min(fa, fb), Math.max(fa, fb)]} confess={confess} />
        </div>
        <div className="ca-rank-wrap">
          <div className="ca-cap">{safeTree === 0
            ? `copula being edited — ${variables[fa]!.name} × ${variables[fb]!.name} (rank space)`
            : `conditional copula being edited — ${variables[fa]!.name} × ${variables[fb]!.name} | ${between} (conditional-rank space)`}</div>
          <RankDensity xs={focusPseudo.u} ys={focusPseudo.v} />
          <EdgeDials
            edge={edgeAt(safeTree, safeEdge)}
            achievedTau={tauByEdge[`${safeTree}:${safeEdge}`] ?? 0}
            moderatorName={variables[spec.order[safeEdge + 1] ?? -1]?.name}
            moderatorData={dataCols[spec.order[safeEdge + 1] ?? -1]}
          />
        </div>
      </div>

      {/* rich conditional-function editor — shown when the focused conditional edge is moderated */}
      {(() => {
        const fEdge = edgeAt(safeTree, safeEdge).components[0]!;
        if (safeTree === 0 || modKindOf(fEdge.tau) === "constant") return null;
        const mVarIdx = spec.order[safeEdge + 1]!;
        return (
          <ModerationPanel
            moderation={fEdge.tau}
            family={fEdge.family}
            rotation={fEdge.rotation}
            byPos={safeEdge + 1}
            pairName={`${variables[fa]!.name} × ${variables[fb]!.name}`}
            moderatorName={variables[mVarIdx]?.name ?? ""}
            moderatorData={dataCols[mVarIdx] ?? []}
            onChange={(m) => setEdge(safeTree, safeEdge, { tau: m })}
          />
        );
      })()}

      {/* trivariate solid view — three variables at once (fixed isometric, hand-rolled canvas) */}
      {d >= 3 && (() => {
        const clamp = (i: number) => Math.max(0, Math.min(d - 1, i));
        const [ix, iy, iz] = [clamp(axes3[0]), clamp(axes3[1]), clamp(axes3[2])] as const;
        const cols3 = space3 === "rank" ? uCols : dataCols;
        const setAxis = (slot: 0 | 1 | 2, vi: number) => setAxes3((a) => { const n = [...a] as [number, number, number]; n[slot] = vi; return n; });
        const axisSelect = (slot: 0 | 1 | 2, cur: number, glyph: string) => (
          <label className="ca-solid-axis"><span className={`ca-solid-axistag ax${slot}`}>{glyph}</span>
            <select value={cur} onChange={(ev) => setAxis(slot, +ev.target.value)}>
              {variables.map((v, k) => <option key={v.id} value={k}>{v.name}</option>)}
            </select>
          </label>
        );
        return (
          <div className="ca-solid">
            <div className="ca-cap">trivariate view — three variables at once, {space3 === "rank" ? "rank" : "data"} space · drag to rotate</div>
            <div className="ca-solid-controls">
              {axisSelect(0, ix, "X")}{axisSelect(1, iy, "Y")}{axisSelect(2, iz, "Z")}
              <div className="ca-solid-toggle" role="group" aria-label="space">
                <button className={space3 === "data" ? "on" : ""} onClick={() => setSpace3("data")}>data</button>
                <button className={space3 === "rank" ? "on" : ""} onClick={() => setSpace3("rank")}>rank</button>
              </div>
              <div className="ca-solid-toggle" role="group" aria-label="representation">
                <button className={mode3 === "points" ? "on" : ""} onClick={() => setMode3("points")}>points</button>
                <button className={mode3 === "density" ? "on" : ""} onClick={() => setMode3("density")}>density</button>
              </div>
            </div>
            <Trivariate3D
              nameX={variables[ix]!.name} nameY={variables[iy]!.name} nameZ={variables[iz]!.name}
              xs={cols3[ix] ?? []} ys={cols3[iy] ?? []} zs={cols3[iz] ?? []}
              space={space3} mode={mode3}
            />
            <p className="ca-note">The 2D panels are shadows of this cube. <b>Data space</b> shows the realistic joint (marginals applied); <b>rank space</b> is the unit cube of pure dependence (the copula). <b>Density</b> bins the cloud into depth-sorted voxels. <b>Drag</b> to rotate; ⟳ resets to isometric.</p>
          </div>
        );
      })()}
    </div>
  );
}

function Splom(props: { variables: CopulaVariable[]; dataCols: number[][]; uCols: number[][]; highlight: [number, number]; confess: boolean }) {
  const { variables, dataCols, uCols, confess } = props;
  const d = variables.length;
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < d; i += 1) for (let j = i + 1; j < d; j += 1) pairs.push([i, j]);
  return (
    <div className="ca-splom" style={{ gridTemplateColumns: `repeat(${Math.min(3, pairs.length)}, 1fr)` }}>
      {pairs.map(([i, j]) => {
        const xs = dataCols[i] ?? [], ys = dataCols[j] ?? [];
        const tau = kendallSub(uCols[i] ?? [], uCols[j] ?? []);
        const di = distinctCount(xs), dj = distinctCount(ys);
        const atomic = di < 15 || dj < 15;
        const cap = di === 2 && dj === 2 ? frechetCapBinary(hiFraction(xs), hiFraction(ys)) : null;
        const active = props.highlight[0] === i && props.highlight[1] === j;
        return (
          <div className={`ca-panel${active ? " active" : ""}`} key={`${i}-${j}`}>
            <div className="ca-panel-cap">{variables[i]!.name} — {variables[j]!.name} · τ {fmt(tau)}
              {confess && atomic && <span className="ca-confess"> → got {fmt(kendallB(xs, ys))}{cap !== null ? ` · cap ${fmt(cap)}` : ""}</span>}
            </div>
            <Scatter xs={xs} ys={ys} />
          </div>
        );
      })}
    </div>
  );
}

function domain(vals: number[]): [number, number] {
  const s = [...vals].sort((a, b) => a - b);
  const q = (p: number) => s[Math.max(0, Math.min(s.length - 1, Math.floor(p * (s.length - 1))))] ?? 0;
  const lo = q(0.02), hi = q(0.98);
  return hi > lo ? [lo, hi] : [lo - 1, lo + 1];
}
// Robust {lo, mid, hi} of a data column — the moderator's operating range for curve defaults + axes.
function quantileAt(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))))] ?? 0;
}
// The p10/p50/p90 moderator frames + the exact engine τ at each — shared so the compact dial and the
// ModerationPanel filmstrip read the SAME numbers. `sorted` is the moderator's data, ascending.
function moderatorFrames(moderation: Moderation, family: CopulaFamily, sorted: number[]): Array<{ p: number; mv: number; tau: number }> {
  return [0.1, 0.5, 0.9].map((p) => {
    const mv = quantileAt(sorted, p);
    return { p, mv, tau: moderationTau(moderation, family, mv) };
  });
}
function domainMid(vals: number[]): { lo: number; mid: number; hi: number } {
  const [lo, hi] = domain(vals);
  const s = [...vals].sort((a, b) => a - b);
  return { lo, mid: quantileAt(s, 0.5), hi };
}
function Scatter(props: { xs: number[]; ys: number[] }) {
  const { xs, ys } = props;
  const points = pairedPoints(xs.map((x, i) => [x, ys[i]!]), 0, 1);
  const frame = chartFrame({ width: 100, height: 100, pad: 4, xDomain: finiteDomain(points.map(p => p.x)), yDomain: finiteDomain(points.map(p => p.y)) });
  return <svg viewBox="0 0 100 100" className="ca-svg" role="img" aria-label={`${points.length} generated paired values`}>
    <rect x={2} y={2} width={96} height={96} className="ca-frame" />
    <PointMarks points={points} x={frame.xScale} y={frame.yScale} radius={.7} className="ca-dot" color={SOURCE_COLORS.simulation} />
  </svg>;
}

function RankDensity(props: { xs: number[]; ys: number[]; grid?: number }) {
  const { xs, ys } = props;
  const G = props.grid ?? 26;
  const grid = new Float64Array(G * G); let mx = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const gi = Math.min(G - 1, Math.floor(xs[i]! * G)), gj = Math.min(G - 1, Math.floor(ys[i]! * G));
    grid[gj * G + gi]! += 1;
  }
  for (let i = 0; i < grid.length; i += 1) if (grid[i]! > mx) mx = grid[i]!;
  const cells: Array<{ x: number; y: number; o: number }> = [];
  const cw = 96 / G;
  for (let gj = 0; gj < G; gj += 1) for (let gi = 0; gi < G; gi += 1) {
    const c = grid[gj * G + gi]!; if (c <= 0) continue;
    cells.push({ x: 2 + gi * cw, y: 2 + (G - 1 - gj) * cw, o: Math.pow(c / mx, 0.55) });
  }
  return (
    <svg viewBox="0 0 100 100" className="ca-svg">
      <rect x={2} y={2} width={96} height={96} className="ca-frame" />
      {cells.map((c, i) => <rect key={i} x={c.x.toFixed(1)} y={c.y.toFixed(1)} width={cw.toFixed(2)} height={cw.toFixed(2)} className="ca-cell" fillOpacity={c.o.toFixed(3)} />)}
    </svg>
  );
}

// --- rich conditional-function editor: τ(moderator) curve + morphing copula filmstrip ---
// The curve plots the exact engine link (moderationTau); piecewise/spline expose draggable handles.
// The filmstrip samples the resulting pair-copula at the moderator's p10/p50/p90 so you SEE the copula
// morph across the conditioning variable (the non-simplified vine, made visible).
function samplePairCloud(pc: PairCopula, n: number): { u: number[]; v: number[] } {
  let s = 0x2545f491;                              // fixed seed → the SAME points warp across frames (a true morph)
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const u: number[] = [], v: number[] = [];
  for (let i = 0; i < n; i += 1) { const [a, b] = samplePair(pc, rnd(), rnd()); u.push(a); v.push(b); }
  return { u, v };
}
function MiniCopula(props: { pc: PairCopula }) {
  // rank-space scatter — diagonal (positive τ) vs anti-diagonal (negative τ) reads instantly, where
  // the gaussian copula's corner-peaked density does not in a small panel.
  const { u, v } = useMemo(() => samplePairCloud(props.pc, 650), [props.pc.family, props.pc.tau, props.pc.rotation]);
  return (
    <svg viewBox="0 0 100 100" className="ca-svg">
      <rect x={2} y={2} width={96} height={96} className="ca-frame" />
      <title>650 generated copula draws</title>
      <PointMarks points={pairedPoints(u.map((x, i) => [x, v[i]!]), 0, 1)} x={v => 4 + v * 92} y={v => 96 - v * 92} radius={.8} className="ca-dot" color={SOURCE_COLORS.simulation} />
    </svg>
  );
}

function ModerationCurve(props: {
  moderation: Moderation; family: CopulaFamily; dom: { lo: number; mid: number; hi: number };
  onPoint: (i: number, tau: number) => void; frames: Array<{ p: number; mv: number; tau: number }>;
}) {
  const { moderation, family, dom } = props;
  const H = 100, m = 8;
  const frame = chartFrame({ width: 100, height: H, pad: m, xDomain: [dom.lo, dom.hi], yDomain: [-1, 1] });
  const px = frame.xScale;
  const py = frame.yScale;        // τ ∈ [−1, 1]
  const invPy = (sy: number) => Math.min(1, Math.max(-1, ((H - m - sy) / (H - 2 * m)) * 2 - 1));
  const NS = 44;
  const curve = Array.from({ length: NS + 1 }, (_, i) => {
    const x = dom.lo + (i / NS) * (dom.hi - dom.lo);
    return { x, y: moderationTau(moderation, family, x) };
  });
  const mech = moderation.mechanism;
  const draggable = !!mech && (mech.kind === "piecewise_linear" || mech.kind === "monotone_spline");
  const points = mech?.points ?? [];
  const ref = useRef<SVGSVGElement | null>(null);
  const [dragI, setDragI] = useState<number | null>(null);
  const moveTo = (clientY: number) => {
    if (dragI === null || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    props.onPoint(dragI, invPy(((clientY - rect.top) / rect.height) * H));
  };
  return (
    <svg ref={ref} viewBox="0 0 100 100" className={`ca-svg ca-curve${draggable ? " draggable" : ""}`}
      onPointerMove={(e) => moveTo(e.clientY)} onPointerUp={() => setDragI(null)} onPointerLeave={() => setDragI(null)}>
      <rect x={m} y={m} width={100 - 2 * m} height={H - 2 * m} className="ca-frame" />
      <line x1={m} y1={py(0)} x2={100 - m} y2={py(0)} className="ca-curve-zero" />
      {props.frames.map((f) => <line key={f.p} x1={px(f.mv).toFixed(1)} y1={m} x2={px(f.mv).toFixed(1)} y2={H - m} className="ca-curve-mark" />)}
      <CurveMarks values={curve} x={px} y={py} className="ca-curve-line" />
      {draggable && points.map((p, i) => (
        <circle key={i} cx={px(p.x).toFixed(1)} cy={py(moderationTau(moderation, family, p.x)).toFixed(1)} r={2.8} className="ca-curve-handle"
          onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as SVGCircleElement).setPointerCapture?.(e.pointerId); setDragI(i); }} />
      ))}
    </svg>
  );
}

function ModerationPanel(props: {
  moderation: Moderation; family: CopulaFamily; rotation: CopulaRotation; byPos: number;
  pairName: string; moderatorName: string; moderatorData: number[]; onChange: (m: Moderation) => void;
}) {
  const { moderation, family, rotation, byPos, moderatorData } = props;
  const kind = modKindOf(moderation);
  const dom = useMemo(() => domainMid(moderatorData), [moderatorData]);
  const sorted = useMemo(() => [...moderatorData].sort((a, b) => a - b), [moderatorData]);
  const mech = moderation.mechanism;
  const setKind = (k: ModKind) => props.onChange(k === "constant" ? { by: null, constant: 0.3 } : buildModeration(k, byPos, dom, moderation.constant));
  const setParam = (key: keyof EdgeMechanism, value: number) => {
    if (!mech) return;
    props.onChange({ ...moderation, mechanism: normalizeEdgeMechanism({ ...mech, [key]: value, ...(key === "high" ? { low: -value } : {}) }) });
  };
  const setPoint = (i: number, tau: number) => {
    if (!mech) return;
    const points = mech.points.map((p, j) => (j === i ? { ...p, y: inverseTauLink(family, tau) } : p));
    props.onChange({ ...moderation, mechanism: normalizeEdgeMechanism({ ...mech, points }) });
  };
  const prim = mech ? primaryParam(mech) : null;
  const cen = mech ? centerParam(mech, dom) : null;
  const frames = moderatorFrames(moderation, family, sorted);
  return (
    <div className="ca-modpanel">
      <div className="ca-cap">conditional function — <b>τ({props.moderatorName})</b> for {props.pairName} · the copula morphs with the moderator (a non-simplified vine)</div>
      <div className="ca-modpanel-grid">
        <div className="ca-modctl">
          <label className="ca-modslider"><span>shape</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as ModKind)}>
              {MOD_KINDS.map((k) => <option key={k} value={k}>{MOD_LABEL[k]}</option>)}
            </select>
          </label>
          {prim && mech && (
            <label className="ca-modslider"><span>{prim.label}</span>
              <input type="range" min={prim.min} max={prim.max} step={prim.step} value={mech[prim.key] as number} onChange={(e) => setParam(prim.key, +e.target.value)} />
              <em>{fmt(mech[prim.key] as number)}</em>
            </label>
          )}
          {cen && mech && (
            <label className="ca-modslider"><span>{cen.label}</span>
              <input type="range" min={dom.lo} max={dom.hi} step={(dom.hi - dom.lo) / 100 || 0.01} value={mech[cen.key] as number} onChange={(e) => setParam(cen.key, +e.target.value)} />
              <em>{fmt(mech[cen.key] as number, 1)}</em>
            </label>
          )}
          {(kind === "piecewise" || kind === "spline") && <p className="ca-modhint">Drag the dots on the curve to set τ at each moderator value.</p>}
        </div>
        <div className="ca-curve-wrap">
          <ModerationCurve moderation={moderation} family={family} dom={dom} onPoint={setPoint} frames={frames} />
          <div className="ca-curve-axis"><span>{fmt(dom.lo, 1)}</span><span>{props.moderatorName} →</span><span>{fmt(dom.hi, 1)}</span></div>
        </div>
      </div>
      <div className="ca-filmstrip">
        {frames.map((f) => (
          <div className="ca-film" key={f.p}>
            <div className="ca-film-cap">{props.moderatorName} = {fmt(f.mv, 1)}<span> · τ {fmt(f.tau)}</span></div>
            <MiniCopula pc={{ family, tau: f.tau, rotation }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// --- trivariate solid view: hand-rolled canvas 3D (no WebGL dep) ---
// Fixed isometric projection (yaw/pitch are constants but factored so drag-rotation is a small
// follow-up). Points get depth cueing (nearer = bigger/darker); density bins into depth-sorted
// voxel splats. Each axis is normalized to [0,1] — rank space is already there, data space via a
// full finite domain, with the same row inclusion rule as the 2D views.
const ISO_YAW = -0.62;   // rotate about the vertical (up) axis
const ISO_PITCH = 0.5;   // tilt the camera down
function normAxis(vals: number[], rank: boolean): number[] {
  if (rank) return vals;
  const [lo, hi] = finiteDomain(vals);
  const span = hi - lo;
  return vals.map(v => (v - lo) / span);
}
function Trivariate3D(props: {
  nameX: string; nameY: string; nameZ: string;
  xs: number[]; ys: number[]; zs: number[];
  space: "data" | "rank"; mode: "points" | "density";
}) {
  const { xs, ys, zs, space, mode } = props;
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [rot, setRot] = useState<{ yaw: number; pitch: number }>({ yaw: ISO_YAW, pitch: ISO_PITCH });
  const drag = useRef<{ x: number; y: number } | null>(null);

  // normalize once per data/space change — dragging re-renders shouldn't redo the sort.
  const norm = useMemo(() => {
    const rank = space === "rank";
    const rows = xs.map((x, i) => [x, ys[i]!, zs[i]!]);
    const complete = pairedPoints(rows, 0, 1).filter(p => Number.isFinite(rows[p.index]![2]));
    const nx = normAxis(complete.map(p => p.x), rank), ny = normAxis(complete.map(p => p.y), rank), nz = normAxis(complete.map(p => rows[p.index]![2]!), rank);
    return { nx, ny, nz, n: Math.min(nx.length, ny.length, nz.length) };
  }, [xs, ys, zs, space]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.clientWidth || 360;
    const H = canvas.clientHeight || 360;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const cs = getComputedStyle(canvas);
    const accent = cs.getPropertyValue("--chart-arm-treated").trim() || "#2f7d6b";
    const line = cs.getPropertyValue("--ca-line").trim() || "#e2e5e9";
    const muted = cs.getPropertyValue("--ca-muted").trim() || "#5a6670";

    const { nx, ny, nz, n } = norm;

    // projection: world coords x=right, y=up, z=toward-viewer; centered cube [-0.5,0.5]³.
    const cy = Math.cos(rot.yaw), sy = Math.sin(rot.yaw), cp = Math.cos(rot.pitch), sp = Math.sin(rot.pitch);
    const pad = 30;
    const scale = (Math.min(W, H) * 0.5 - pad) / 0.78;
    const ox = W / 2, oy = H / 2;
    // (worldX, worldY-up, worldZ-depth) ← we map var0→x, var2→up, var1→depth so all three read clearly.
    const project = (wx: number, wyUp: number, wzDepth: number) => {
      const x1 = wx * cy + wzDepth * sy;
      const z1 = -wx * sy + wzDepth * cy;
      const y2 = wyUp * cp - z1 * sp;
      const z2 = wyUp * sp + z1 * cp;
      return { sx: ox + scale * x1, sy: oy - scale * y2, depth: z2 };
    };
    const p3 = (a: number, b: number, c: number) => project(a - 0.5, c - 0.5, b - 0.5); // (var0, var1, var2)

    // wireframe cube — draw edges, back edges fainter.
    const corners: Array<[number, number, number]> = [];
    for (const a of [0, 1]) for (const b of [0, 1]) for (const c of [0, 1]) corners.push([a, b, c]);
    const proj = corners.map(([a, b, c]) => p3(a, b, c));
    let dLo = Infinity, dHi = -Infinity;
    for (const p of proj) { if (p.depth < dLo) dLo = p.depth; if (p.depth > dHi) dHi = p.depth; }
    const dt = (depth: number) => (depth - dLo) / (dHi - dLo + 1e-9);
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < 8; i += 1) for (let j = i + 1; j < 8; j += 1) {
      const diff = (corners[i]![0] !== corners[j]![0] ? 1 : 0) + (corners[i]![1] !== corners[j]![1] ? 1 : 0) + (corners[i]![2] !== corners[j]![2] ? 1 : 0);
      if (diff === 1) edges.push([i, j]);
    }
    ctx.lineWidth = 1;
    for (const [i, j] of edges) {
      const a = proj[i]!, b = proj[j]!;
      ctx.strokeStyle = line;
      ctx.globalAlpha = 0.35 + 0.5 * dt((a.depth + b.depth) / 2);
      ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // axis labels at the far end of the three edges from the origin corner (0,0,0).
    const origin = p3(0, 0, 0);
    const label = (end: { sx: number; sy: number }, text: string, tag: string) => {
      const lx = end.sx + (end.sx - origin.sx) * 0.12;
      const ly = end.sy + (end.sy - origin.sy) * 0.12;
      ctx.font = "600 11px -apple-system, system-ui, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = muted;
      ctx.fillText(`${tag} ${text}`, lx, ly);
    };
    label(p3(1, 0, 0), props.nameX, "X");
    label(p3(0, 1, 0), props.nameY, "Y");
    label(p3(0, 0, 1), props.nameZ, "Z");

    if (mode === "points") {
      const pts = [];
      for (let i = 0; i < n; i += 1) pts.push(p3(nx[i]!, ny[i]!, nz[i]!));
      pts.sort((a, b) => a.depth - b.depth); // far → near
      ctx.fillStyle = accent;
      for (const p of pts) {
        const t = dt(p.depth);
        ctx.globalAlpha = 0.18 + 0.42 * t;
        const r = 1.1 + 1.7 * t;
        ctx.beginPath(); ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else {
      // voxel density: bin into G³, splat non-empty cells back-to-front, alpha ∝ density.
      const G = 12;
      const counts = new Map<number, number>();
      let mx = 0;
      for (let i = 0; i < n; i += 1) {
        const gi = Math.min(G - 1, Math.floor(nx[i]! * G));
        const gj = Math.min(G - 1, Math.floor(ny[i]! * G));
        const gk = Math.min(G - 1, Math.floor(nz[i]! * G));
        const key = (gi * G + gj) * G + gk;
        const c = (counts.get(key) ?? 0) + 1; counts.set(key, c);
        if (c > mx) mx = c;
      }
      const voxels: Array<{ sx: number; sy: number; depth: number; o: number }> = [];
      for (const [key, c] of counts) {
        const gk = key % G, gj = Math.floor(key / G) % G, gi = Math.floor(key / (G * G));
        const p = p3((gi + 0.5) / G, (gj + 0.5) / G, (gk + 0.5) / G);
        voxels.push({ sx: p.sx, sy: p.sy, depth: p.depth, o: Math.pow(c / mx, 0.6) });
      }
      voxels.sort((a, b) => a.depth - b.depth);
      const vs = (scale / G) * 1.25;
      ctx.fillStyle = accent;
      for (const v of voxels) {
        ctx.globalAlpha = Math.min(0.85, 0.06 + 0.7 * v.o);
        ctx.fillRect(v.sx - vs / 2, v.sy - vs / 2, vs, vs);
      }
      ctx.globalAlpha = 1;
    }
  }, [norm, rot, mode, props.nameX, props.nameY, props.nameZ]);

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
    drag.current = { x: e.clientX, y: e.clientY };
    setRot((r) => ({ yaw: r.yaw + dx * 0.012, pitch: Math.max(-1.45, Math.min(1.45, r.pitch - dy * 0.012)) }));
  };
  const onUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    drag.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  };
  const reset = () => setRot({ yaw: ISO_YAW, pitch: ISO_PITCH });

  return (
    <div className="ca-solid-canvas-wrap">
      <canvas ref={ref} className="ca-solid-canvas"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
      <button className="ca-solid-reset" onClick={reset} title="reset to isometric" aria-label="reset view">⟳</button>
    </div>
  );
}
