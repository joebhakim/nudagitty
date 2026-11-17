import { ViewportPortal, Panel } from "@xyflow/react";
import { useContext, useEffect, useMemo, useState } from "react";
import { editManualEmParameter, inspectManualEm, normalMixtureGraph, stepManualEm } from "@nudagitty/core";
import type { GraphNode, ModelDocument, NormalMixtureGraph } from "@nudagitty/core";
import { FullPrecisionContext, ResultNumber } from "../../shared/ResultNumber";

const short = (v: number) => Number(v.toPrecision(6)).toString();

export function mixtureForNode(document: ModelDocument, nodeId: string) {
  return Object.values(document.dgp.statisticalModel?.factors ?? {}).map(f => normalMixtureGraph(document.dgp.statisticalModel, f.nodeId))
    .find(s => s && (s.observedId === nodeId || s.latentId === nodeId));
}

function NumberCell({ value, label, onChange }: { value: number; label: string; onChange: (value: number) => void }) {
  const full = useContext(FullPrecisionContext);
  const [draft, setDraft] = useState(String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setDraft(String(value)); }, [value, editing]);
  return <input aria-label={label} title={String(value)} type="text" inputMode="decimal" value={editing ? draft : full ? String(value) : short(value)}
    onFocus={() => { setDraft(String(value)); setEditing(true); }} onChange={e => setDraft(e.target.value)}
    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setDraft(String(value)); setEditing(false); } }}
    onBlur={() => { setEditing(false); const next = Number(draft); if (draft.trim() && Number.isFinite(next) && next !== value) onChange(next); }} />;
}

/** Shared by the ordinary editor and canvas annotations. */
export function MixtureParameterEditor({ document, spec, nodeId, onCommit }: {
  document: ModelDocument; spec: NormalMixtureGraph; nodeId: string; onCommit: (document: ModelDocument) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const ids = [spec.latentId, spec.observedId];
  const state = useMemo(() => inspectManualEm(document, ids), [document, spec.latentId, spec.observedId]);
  const label = (id: string) => document.graph.nodes.find(n => n.id === id)?.label || id;
  const latent = nodeId === spec.latentId;
  const fixed = (id: string) => document.dgp.statisticalModel!.parameters.find(p => p.id === id)?.fixed !== undefined;
  if (state.error !== null) return <small role="status">{state.error}</small>;
  const update = (id: string, k: number, value: number) => {
    try {
      const values = state.point[id]!.slice(); values[k] = value;
      if (id === spec.weightsId) values[1 - k] = 1 - value;
      onCommit(editManualEmParameter(document, ids, id, values)); setError(null);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  return <div className="em-parameters">
    <div className="em-section-label">Model specification</div>
    <div className="em-equation"><code>{label(nodeId)}</code> ~ {latent ? "Categorical(π)" : <>Normal(μ[<code>{spec.latentId}</code>], σ[<code>{spec.latentId}</code>])</>}</div>
    <table><caption>{state.state.iteration === 0 ? "Starting values" : `Estimates · iteration ${state.state.iteration}`}</caption>
      <thead><tr><th>component</th>{latent ? <th>π{fixed(spec.weightsId) ? " · fixed" : ""}</th> : <><th>μ{fixed(spec.meansId) ? " · fixed" : ""}</th><th>σ{fixed(spec.scalesId) ? " · fixed" : ""}</th></>}</tr></thead>
      <tbody>{[0, 1].map(k => <tr key={k}><th>{k + 1}</th>{(latent ? [spec.weightsId] : [spec.meansId, spec.scalesId]).map(id => <td key={id}>
        <NumberCell label={`Component ${k + 1} ${id === spec.weightsId ? "weight" : id === spec.meansId ? "mean" : "SD"}`} value={state.point[id]![k]!} onChange={value => update(id, k, value)} />
      </td>)}</tr>)}</tbody>
    </table>
    {error && <small className="error" role="alert">{error}</small>}
  </div>;
}

export function ManualEmCanvas({ document, nodes, selectedIds, onCommit }: {
  document: ModelDocument; nodes: Map<string, GraphNode>; selectedIds: string[]; onCommit: (document: ModelDocument) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const candidate = selectedIds.map(id => mixtureForNode(document, id)).find(Boolean);
  const active = document.scenario.runBindings?.find(b => b.em && b.em.nodeIds.some(id => selectedIds.includes(id)));
  const ids = active?.em?.nodeIds ?? (candidate && selectedIds.includes(candidate.latentId) && selectedIds.includes(candidate.observedId) ? [candidate.latentId, candidate.observedId] : []);
  const key = ids.join("\0");
  const state = useMemo(() => ids.length ? inspectManualEm(document, ids) : null, [document, key]);
  useEffect(() => setError(null), [document.id, key]);
  if (!state || state.error !== null) return candidate && state?.error ? <Panel position="bottom-center"><div className="em-controls" role="status">{state.error}</div></Panel> : null;
  const { spec, rows } = state;
  const lastE = state.state.lastE;
  const lo = Math.min(...rows.map(r => r[0]!)), hi = Math.max(...rows.map(r => r[0]!));
  const run = (action: "expectation" | "maximization" | "reset") => {
    try { onCommit(stepManualEm(document, ids, action)); setError(null); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  return <>
    <ViewportPortal>{[spec.latentId, spec.observedId].map(id => {
      const node = nodes.get(id);
      if (!node) return null;
      return <div key={id} className="em-node-note nodrag nopan" style={{ left: node.position.x - 112, top: node.position.y + 145 }}
        onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
        <MixtureParameterEditor document={document} spec={spec} nodeId={id} onCommit={onCommit} />
        {id === spec.latentId && <div className="em-memberships" aria-label="Last E-step membership probabilities">
          <span className="em-section-label">Inferred memberships{lastE ? ` · E${lastE.iteration}` : ""}</span>
          <span>{lastE ? `P(${spec.latentId} = 1 | ${spec.observedId})` : "Run E to infer membership for each recorded row."}</span>
          {lastE && <><svg viewBox="0 0 216 83" role="img" aria-label="Probability of component 1 by observed duration">
            <path d="M18 4 V65 H208" fill="none" stroke="#a3a6ac" />
            <text x="3" y="12">1</text><text x="3" y="65">0</text>
            {rows.map((r, i) => <circle key={i} cx={18 + 190 * (r[0]! - lo) / (hi - lo || 1)} cy={65 - 60 * lastE.weights[i]![0]!} r={2}>
              <title>{`Row ${state.rowIndexes[i]! + 1} · ${spec.observedId} = ${r[0]} · P(1) = ${lastE.weights[i]![0]} · P(2) = ${lastE.weights[i]![1]}`}</title>
            </circle>)}
            <text x="18" y="79">{short(lo)}</text><text x="208" y="79" textAnchor="end">{short(hi)}</text>
          </svg><span title="Sums of soft memberships; these are not observed counts.">N₁ {short(lastE.masses[0]!)} · N₂ {short(lastE.masses[1]!)}</span></>}
        </div>}
      </div>;
    })}</ViewportPortal>
    <Panel position="bottom-center"><div className="em-controls nodrag nopan" aria-label="Manual EM controls">
      <header><strong>Fit · EM</strong><span><code>{spec.latentId}</code>, <code>{spec.observedId}</code></span></header>
      <div className="em-scope">Fit to <code>{spec.observedId}</code> · {state.rows.length} observed rows{state.compilation.selection.excludedRows ? ` · ${state.compilation.selection.excludedRows} excluded` : ""}</div>
      <div className="em-step-actions">
        <span title={state.state.phase !== "expectation" ? "Fit parameters with M using the pending memberships first." : "Infer membership probabilities using the current parameters and recorded observations."}>
          <button type="button" disabled={state.state.phase !== "expectation"} onClick={() => run("expectation")}>E: infer memberships</button></span>
        <span aria-hidden="true">→</span>
        <span title={state.state.phase !== "maximization" ? "Infer memberships with E first." : "Fit parameters using the recorded observations and the last E-step probabilities."}>
          <button type="button" disabled={state.state.phase !== "maximization"} onClick={() => run("maximization")}>M: fit parameters</button></span>
        <button type="button" aria-label="Reset EM" title="Restore the starting parameters; keep observations." onClick={() => run("reset")}>↺</button>
      </div>
      <div className="em-fit-status" aria-live="polite">
        <span>{state.state.iteration === 0 ? "Starting values" : `Estimates · iteration ${state.state.iteration}`} · log L <ResultNumber value={state.state.logLikelihood}>{short(state.state.logLikelihood)}</ResultNumber></span>
        {state.state.converged && <span title="Local convergence: absolute change in total log likelihood is below 1e-10.">converged</span>}
      </div>
      <div className="em-dgp-result">Current parameters → DGP</div>
      {error && <small role="alert" className="error">{error}</small>}
    </div></Panel>
  </>;
}
