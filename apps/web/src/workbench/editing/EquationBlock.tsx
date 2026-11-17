import type {
  GraphEdge,
  GraphNode,
  ModelDocument,
  NodeMechanism,
  NodeResponseLaw,
  NodeResponseParameter,
  ParameterRef,
  VariableModel
} from "@nudagitty/core";
import { normalizeVariableModel, parameterAuthorityForRef } from "@nudagitty/core";
import { useEffect, useRef, useState } from "react";
import { responseLawId, responseLawOption, responseLawOptionsByFamily, STATISTICAL_FAMILY_BY_RESPONSE } from "./generationSemantics";

// The generation block rendered as the node's REAL structural equation. The generative form is the thing
// worth teaching (a binary node is a logistic; a two-part outcome is a gate × an exp()), so we show it
// rather than a flat list of coefficients. Each number's UNDERLINE carries its provenance; clicking the
// number opens one popover with everything for that number (its value + how it's set).

export type DepState = "not-learned" | "fitted" | "authored";

const STATE_GLYPH: Record<DepState, string> = { "not-learned": "∅", fitted: "📌", authored: "✎" };
const STATE_LABEL: Record<DepState, string> = { "not-learned": "not learned", fitted: "fitted", authored: "authored" };
const STATE_NOTE: Record<DepState, string> = {
  "not-learned": "No number — the arrow is structural only and contributes nothing to generation.",
  fitted: "Learned from the data column. It is re-fitted whenever the fit re-runs.",
  authored: "You set this. The fit holds it fixed and fits everything else around it."
};
const STATES: DepState[] = ["not-learned", "fitted", "authored"];

export function depStateOf(document: ModelDocument, ref: ParameterRef): DepState {
  const authority = parameterAuthorityForRef(document, ref);
  if (authority?.kind === "fitted") return "fitted";
  if (authority?.kind === "authored" || authority?.kind === "derived") return "authored";
  return "not-learned";
}

function fmt(v: number | null): string {
  if (v === null) return "—";
  const a = Math.abs(v);
  if (a === 0) return "0";
  if (a < 0.001) return v.toExponential(1);
  return a >= 1 ? v.toFixed(2) : v.toFixed(3);
}

/** A number in the equation + its popover — the single affordance for that number. */
function NumberCell(props: {
  value: number | null; state: DepState; editable: boolean; isData: boolean; fittingAvailable?: boolean;
  onValue: (v: number) => void; onState: (s: DepState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const wrap = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const commit = () => { const n = Number(draft); if (Number.isFinite(n)) props.onValue(n); };

  return (
    <span className="eq-cell" ref={wrap}>
      <button type="button" className={`eq-num st-${props.state}`}
        title={`${STATE_LABEL[props.state]} — click to edit`}
        onClick={() => { setDraft(props.value === null ? "0" : String(props.value)); setOpen((v) => !v); }}>
        {fmt(props.value)}
      </button>
      {open && (
        <span className="eq-pop" role="dialog">
          {props.editable && (
            <>
              <span className="eq-pop-row">
                <label className="eq-pop-label">value</label>
                <input className="eq-pop-input" autoFocus value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={commit}
                  onKeyDown={(e) => { if (e.key === "Enter") { commit(); setOpen(false); } }} />
              </span>
              {props.isData && <span className="eq-pop-sep" />}
            </>
          )}
          {/* Provenance only means something for a DATA node — a from-scratch node's numbers are always yours. */}
          {props.isData && (
            <>
              <span className="eq-pop-label">how it&rsquo;s set</span>
              {STATES.map((s) => (
                <button type="button" key={s}
                  disabled={s === "fitted" && props.fittingAvailable === false}
                  title={s === "fitted" && props.fittingAvailable === false ? "Fitting not implemented" : undefined}
                  className={`eq-pop-state st-${s}${s === props.state ? " active" : ""}`}
                  onClick={() => { props.onState(s); setOpen(false); }}>
                  <span className="eq-pop-glyph">{STATE_GLYPH[s]}</span>
                  <span>{STATE_LABEL[s]}</span>
                  {s === props.state && <span className="eq-pop-tick">✓</span>}
                </button>
              ))}
              <span className="eq-pop-note">{STATE_NOTE[props.state]}</span>
            </>
          )}
        </span>
      )}
    </span>
  );
}

export interface ParentTerm {
  edge: GraphEdge;
  label: string;
  coef: number | null;   // null ⇒ a non-linear mechanism (edit it on the edge)
  kind: string;
  ref: ParameterRef;
}

function ResponseParameters(props: {
  law: NodeResponseLaw;
  nodeId: string;
  isData: boolean;
  fittingAvailable?: boolean;
  stateOf: (ref: ParameterRef) => DepState;
  setState: (ref: ParameterRef) => (state: DepState) => void;
  onLaw: (law: NodeResponseLaw) => void;
}) {
  const fitted = (symbol: string, meaning: string, value: number, parameter: NodeResponseParameter, update: (value: number) => NodeResponseLaw) => {
    const ref: ParameterRef = { kind: "node_response", nodeId: props.nodeId, parameter };
    return <div className="eq-term eq-parameter"><span className="eq-lead">{symbol} =</span>
      <NumberCell value={value} state={props.stateOf(ref)} editable isData={props.isData} fittingAvailable={props.fittingAvailable}
        onValue={(next) => props.onLaw(update(next))} onState={props.setState(ref)} />
      <span className="eq-parameter-meaning">{meaning}</span>
    </div>;
  };
  const law = props.law;
  if (law.kind === "normal") return fitted("σ", "standard deviation", law.sd, "sd", (sd) => ({ ...law, sd }));
  if (law.kind === "student_t") return <>{fitted("s", "scale", law.scale, "scale", (scale) => ({ ...law, scale }))}{fitted("ν", "degrees of freedom", law.df, "df", (df) => ({ ...law, df }))}</>;
  if (law.kind === "laplace") return fitted("b", "scale", law.scale, "scale", (scale) => ({ ...law, scale }));
  if (law.kind === "uniform") return fitted("h", "half-width", law.halfWidth, "halfWidth", (halfWidth) => ({ ...law, halfWidth }));
  if (law.kind === "lognormal") return fitted("σlog", "log standard deviation", law.logSd, "logSd", (logSd) => ({ ...law, logSd }));
  if (law.kind === "gamma") return fitted("k", "shape", law.shape, "shape", (shape) => ({ ...law, shape }));
  if (law.kind === "softplus_normal" || law.kind === "logistic_normal") return fitted("σ", "latent standard deviation", law.latentSd, "latentSd", (latentSd) => ({ ...law, latentSd }));
  if (law.kind === "beta") return fitted("φ", "precision", law.precision, "precision", (precision) => ({ ...law, precision }));
  if (law.kind === "two_part" && law.amount.kind === "lognormal") return fitted("σlog", "amount log standard deviation", law.amount.logSd, "logSd", (logSd) => ({ ...law, amount: { ...law.amount, logSd } }));
  if (law.kind === "two_part" && law.amount.kind === "gamma_softplus") return <>
    {fitted("k", "amount shape", law.amount.shape, "shape", (shape) => ({ ...law, amount: { ...law.amount, shape } }))}
    {fitted("m", "amount Gamma scale", law.amount.multiplierScale, "multiplierScale", (multiplierScale) => ({ ...law, amount: { ...law.amount, multiplierScale } }))}
  </>;
  return null;
}

export function ModelLawPicker(props: { value: string; label?: string; disabled?: boolean; includeMixture?: boolean; compactLabels?: boolean; onChange: (id: string) => void }) {
  const rhs = (equation: string) => equation
    .replace(/^Y\s*/, "")
    .replace(/^P\(Y\s*/, "P(· ");
  return (
    <select className="response-law-select" aria-label={props.label ?? "Response law"} value={props.value} disabled={props.disabled}
      onChange={(event) => props.onChange(event.target.value)}>
      <option value="" disabled>Choose…</option>
      {responseLawOptionsByFamily().map((group) => (
        <optgroup label={group.label} key={group.family}>
          {group.options.map((option) => <option value={option.id} key={option.id}>{props.compactLabels ? option.label : rhs(option.equation)}{!STATISTICAL_FAMILY_BY_RESPONSE[option.id] ? " · fitting not implemented" : ""}</option>)}
          {group.family === "continuous" && props.includeMixture && <option value="normal_mixture">Two-component Normal mixture</option>}
        </optgroup>
      ))}
    </select>
  );
}

export function EquationBlock(props: {
  node: GraphNode;
  document: ModelDocument;
  mechanism: NodeMechanism;
  isData: boolean;
  parents: ParentTerm[];
  hideLawPicker?: boolean;
  fittingAvailable?: boolean;
  onMechanism: (id: string, patch: Partial<NodeMechanism>) => void;
  onCoefficient: (edge: GraphEdge, coefficient: number) => void;
  onPinNumber: (ref: ParameterRef) => void;
  onUnpinKey: (ref: ParameterRef) => void;
  onUnlearnNumber: (ref: ParameterRef) => void;
  onResponseLaw: (family: VariableModel["valueType"], law: NodeResponseLaw) => void;
  /** Jump to the edge carrying the imposed effect — where a DERIVED γ is legitimately changed. */
  onSelectEdge?: (edgeId: string) => void;
}) {
  const { node, document: doc, mechanism, isData, parents } = props;
  const variable = normalizeVariableModel(node.variable);

  // A from-scratch node's numbers are always authored; only a DATA node has the 3-way provenance.
  const stateOf = (ref: ParameterRef): DepState => (isData ? depStateOf(doc, ref) : "authored");
  const setState = (ref: ParameterRef) => (s: DepState) => {
    if (s === "fitted") props.onPinNumber(ref);
    else if (s === "authored") props.onUnpinKey(ref);
    else props.onUnlearnNumber(ref);
  };

  const law = mechanism.response ?? { kind: "deterministic" as const };
  const unspecified = doc.scenario.valueSources?.[node.id]?.kind === "unassigned";
  const gate = law.kind === "two_part" ? law.gate : null;

  const interceptRef: ParameterRef = { kind: "node_intercept", nodeId: node.id };
  const setGateCoef = (source: string, v: number) => {
    if (!gate) return;
    props.onMechanism(node.id, { response: { ...law, gate: { intercept: gate.intercept, coefficients: { ...gate.coefficients, [source]: v } } } as NodeResponseLaw });
  };

  const terms = (lead: string, forGate: boolean) => (
    <>
      <div className="eq-term">
        <span className="eq-lead">{lead} =</span>
        {forGate && gate
          ? (() => {
            const ref: ParameterRef = { kind: "gate_intercept", nodeId: node.id };
            const authority = parameterAuthorityForRef(doc, ref);
            const fitted = authority?.kind === "fitted";
            const derived = authority?.kind === "derived";
            return <NumberCell value={gate.intercept} state={stateOf(ref)} editable={!fitted && !derived} isData={false}
              onValue={(v) => props.onMechanism(node.id, { response: { ...law, gate: { intercept: v, coefficients: gate.coefficients } } as NodeResponseLaw })}
              onState={() => {}} />;
          })()
          : <NumberCell value={mechanism.intercept} state={stateOf(interceptRef)} editable isData={isData} fittingAvailable={props.fittingAvailable}
              onValue={(v) => props.onMechanism(node.id, { intercept: v })}
              onState={setState(interceptRef)} />}
      </div>
      {parents.map((p) => {
        const state = stateOf(p.ref);
        const off = isData && state === "not-learned";
        // The gate's coefficient for this parent lives on mechanism.gate, not on the edge.
        const value = forGate ? (gate?.coefficients[p.edge.source] ?? 0) : p.coef;
        if (!forGate && p.coef === null) {
          return (
            <div className="eq-term" key={p.edge.id}>
              <span className="eq-lead eq-op">+</span>
              <span className="eq-curve">{p.kind}</span>
              <span className="eq-mul">·</span>
              <span className="eq-parent" title={p.label}>{p.label}</span>
              <span className="eq-off">edit on edge</span>
            </div>
          );
        }
        // Ask the v3 parameter ledger who owns the gate coefficient. Typing into a cell the ENGINE owns
        // is the lie we're removing:
        // a fitted γ silently reverts on the next gate re-fit, and a DERIVED γ is re-solved from the
        // estimand on every commit. You move a derived γ by moving the STORY, on the pad.
        const gateAuthority = forGate
          ? parameterAuthorityForRef(doc, { kind: "gate_coefficient", nodeId: node.id, sourceId: p.edge.source })
          : null;
        const derived = gateAuthority?.kind === "derived";
        const gateFitted = gateAuthority?.kind === "fitted";
        const cellState: DepState = derived ? "fitted" : state; // 📌-style chip; `derived` isn't a DepState
        return (
          <div className={`eq-term${off ? " is-off" : ""}${derived ? " is-derived" : ""}`} key={p.edge.id}>
            <span className="eq-lead eq-op">+</span>
            <NumberCell value={off ? null : value} state={cellState}
              fittingAvailable={props.fittingAvailable}
              editable={!off && !derived && !gateFitted} isData={isData}
              onValue={(v) => (forGate ? setGateCoef(p.edge.source, v) : props.onCoefficient(p.edge, v))}
              onState={derived ? () => {} : setState(p.ref)} />
            <span className="eq-mul">·</span>
            {/* Click the parent to open ITS arrow. The canvas is not a reliable route: the import lays nodes
                out in a grid, so an edge between two NEIGHBOURS is drawn entirely underneath them and cannot
                be clicked at all — which made the exposure → outcome edge (and therefore "impose an effect")
                unreachable from a fresh import. The equation always knows which edge each term belongs to. */}
            <button
              type="button"
              className="eq-parent eq-parent-link"
              title={`${p.label} → open this arrow`}
              onClick={() => props.onSelectEdge?.(p.edge.id)}
            >{p.label}</button>
            {off && <span className="eq-off">not learned</span>}
            {derived && (
              <button
                type="button"
                className="eq-derived"
                title="This γ is DERIVED from the imposed effect — the engine re-solves it from the estimand on every commit, so typing it would be overwritten. Change it by moving the story (how much of the effect comes from more people working) on the effect's pad."
                onClick={() => props.onSelectEdge?.(p.edge.id)}
              >
                derived · edit the effect →
              </button>
            )}
          </div>
        );
      })}
    </>
  );

  return (
    <div className="eq-body">
      <div className="eq-term eq-shape-row">
        <span className="node-name">{node.label || node.id}</span>
        {props.hideLawPicker ? <code>{responseLawOption(law)?.equation.replace(/^Y/, "")}</code> : <ModelLawPicker value={unspecified ? "" : responseLawId(law)} onChange={id => {
          const option = responseLawOptionsByFamily().flatMap(group => group.options).find(option => option.id === id)!;
          props.onResponseLaw(option.family, option.law);
        }} />}
      </div>

      {!unspecified && <>
      {law.kind === "two_part" && gate && (
        <>
          <div className="eq-term eq-sub"><code>G ~ Bernoulli(p = logistic(η_gate))</code><span className="eq-tail" /><span className="eq-margin-tag">ext</span></div>
          {terms("η_gate", true)}
          <div className="eq-term eq-sub"><code>{law.amount.kind === "gamma_softplus"
            ? "A = softplus(η) × U; U ~ Gamma(shape = k, scale = m)"
            : "A ~ LogNormal(log-location = η, log-sd = σlog)"}</code><span className="eq-tail" /><span className="eq-margin-tag">int</span></div>
        </>
      )}

      {terms("η", false)}
      <ResponseParameters law={law} nodeId={node.id} isData={isData} fittingAvailable={props.fittingAvailable} stateOf={stateOf} setState={setState}
        onLaw={(response) => props.onMechanism(node.id, { response })} />
      </>}
    </div>
  );
}
