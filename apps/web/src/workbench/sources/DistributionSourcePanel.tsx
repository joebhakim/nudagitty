import type { DistributionFit, DistributionSource, ModelDocument, SourceFamily } from '@nudagitty/core';
import { activeDistributionSources, applyDgpCommand, distributionData, nodeValueChoice, setNodeValueChoice, sourceFamilyLabel } from '@nudagitty/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DistributionPlot } from './DistributionPlot';
import { DistributionSummary } from './DistributionSummary';
import { NodeSourceToggle } from '../modeling/NodeSourceToggle';
import './sources.css';

export function DistributionSourcePanel(props: { document: ModelDocument; selectedNodeIds: string[]; onCommit: (document: ModelDocument) => void; onClose: () => void; onImport: () => void }) {
  const datasets = Object.values(props.document.data.datasets);
  const [datasetId, setDatasetId] = useState(() => props.document.data.attachments.find(a => props.selectedNodeIds.includes(a.nodeId))?.datasetId ?? datasets[0]?.id ?? '');
  const available = props.document.data.attachments.filter(a => a.datasetId === datasetId && props.document.graph.nodes.some(n => n.id === a.nodeId && ['continuous', 'distributional', 'positive', 'proportion'].includes(n.variable.valueType)));
  const [nodeIds, setNodeIds] = useState(() => {
    const selected = available.filter(a => props.selectedNodeIds.includes(a.nodeId));
    return (selected.length ? selected : available.slice(0, 2)).map(a => a.nodeId);
  });
  const [family, setFamily] = useState<SourceFamily>(nodeIds.length === 1 ? 'normal' : 'gaussian_mixture');
  const [covarianceRidge, setCovarianceRidge] = useState(0);
  const [candidate, setCandidate] = useState<DistributionSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const worker = useRef<Worker | null>(null);
  const data = useMemo(() => {
    try { return { value: distributionData(props.document, datasetId, nodeIds), error: null }; }
    catch (e) { return { value: null, error: e instanceof Error ? e.message : String(e) }; }
  }, [props.document.data, props.document.graph.nodes, datasetId, nodeIds]);
  const configKey = JSON.stringify([datasetId, nodeIds, family, covarianceRidge, data.value?.fingerprint]);
  useEffect(() => { setCandidate(null); setError(null); setBusy(false); worker.current?.terminate(); worker.current = null; }, [configKey]);
  useEffect(() => () => worker.current?.terminate(), []);
  const active = activeDistributionSources(props.document);
  const saved = Object.values(props.document.scenario.distributionSources ?? {});
  const candidateActive = candidate && active.some(s => s.id === candidate.id && JSON.stringify(s.fit) === JSON.stringify(candidate.fit));
  const changeColumns = (ids: string[]) => { setNodeIds(ids); setFamily(ids.length === 1 ? 'normal' : family === 'normal' ? 'gaussian' : family); };
  const fit = () => {
    if (!data.value || nodeIds.length === 0) return;
    setBusy(true); setError(null); setCandidate(null);
    const fitting = new Worker(new URL('../../app/workers/distribution.worker.ts', import.meta.url), { type: 'module' });
    worker.current = fitting;
    fitting.onerror = event => { event.preventDefault(); setError('The fitting worker failed. Please retry.'); setBusy(false); fitting.terminate(); };
    fitting.onmessage = (event: MessageEvent<{ fit?: DistributionFit; error?: string }>) => {
      fitting.terminate(); worker.current = null; setBusy(false);
      if (!event.data.fit) { setError(event.data.error ?? 'Fit failed.'); return; }
      setCandidate({ id: `distribution:${nodeIds.slice().sort().join(':')}`, label: nodeIds.join(' · '), datasetId,
        datasetFingerprint: data.value!.fingerprint, members: data.value!.members, fit: event.data.fit });
    };
    fitting.postMessage({ rows: data.value.rows, family, seed: 1729, options: { covarianceRidge: family === 'gaussian_mixture' ? covarianceRidge : 0 } });
  };
  const activate = () => {
    if (!candidate) return;
    if (saved.some(s => s.id === candidate.id && JSON.stringify(s.fit) === JSON.stringify(candidate.fit))) {
      changeSource(candidate.members[0]!.nodeId, "dgp");
      return;
    }
    try { const result = applyDgpCommand(props.document, { kind: "activate_distribution_source", source: candidate }); if (!result.ok) throw new Error(result.conflict.message); props.onCommit(result.document); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const changeSource = (nodeId: string, choice: "data" | "dgp") => {
    try { props.onCommit(setNodeValueChoice(props.document, nodeId, choice)); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Distribution sources" onClick={props.onClose}>
    <div className="explanation-modal distribution-source-modal" onClick={e => e.stopPropagation()}>
      <div className="explanation-modal-header"><strong>Distribution sources</strong><button aria-label="Close distribution sources" onClick={props.onClose}>×</button></div>
      <p>Fit observed columns together, inspect the distribution, then use it to generate values for your SEM.</p>
      {saved.length > 0 && <section className="active-distribution-sources"><h3>Saved distributions</h3>{saved.map(source => <details key={source.id}>
        <summary>{source.label} — {sourceFamilyLabel(source.fit.family)} · {active.some(s => s.id === source.id) ? "DGP active" : "DGP inactive"}</summary>
        <NodeSourceToggle state={nodeValueChoice(props.document, source.members[0]!.nodeId)} label={source.label} showLabels inline
          onChange={choice => changeSource(source.members[0]!.nodeId, choice)} />
        <DistributionSummary source={source}/>
        <div className="distribution-actions"><button onClick={() => { setDatasetId(source.datasetId); setNodeIds(source.members.map(m => m.nodeId)); setFamily(source.fit.family); setCovarianceRidge(source.fit.covarianceRidge ?? 0); }}>Refit this source</button>
          <button onClick={() => { const result = applyDgpCommand(props.document, { kind: "deactivate_distribution_source", sourceId: source.id }); if (result.ok) props.onCommit(result.document); else setError(result.conflict.message); }}>{active.some(s => s.id === source.id) ? "Remove and restore previous source" : "Remove saved distribution"}</button></div>
      </details>)}</section>}
      {!datasets.length ? <button onClick={props.onImport}>Import data to fit a source</button> : <div className="distribution-source-grid">
        <section><h3>Choose data and distribution</h3>
          <label>Dataset<select aria-label="Source dataset" value={datasetId} onChange={e => { setDatasetId(e.target.value); const ids = props.document.data.attachments.filter(a => a.datasetId === e.target.value).filter(a => props.document.graph.nodes.some(n => n.id === a.nodeId && ['continuous', 'distributional', 'positive', 'proportion'].includes(n.variable.valueType))).slice(0, 2).map(a => a.nodeId); changeColumns(ids); }}>{datasets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <fieldset><legend>Columns generated jointly</legend>{available.map(a => <label className="distribution-column" key={a.id}><input type="checkbox" checked={nodeIds.includes(a.nodeId)} onChange={e => changeColumns(e.target.checked ? [...nodeIds, a.nodeId] : nodeIds.filter(id => id !== a.nodeId))}/>{a.column}</label>)}</fieldset>
          <label>Distribution<select aria-label="Source distribution" value={family} onChange={e => setFamily(e.target.value as SourceFamily)}>
            {nodeIds.length === 1 && <option value="normal">Normal</option>}<option value="gaussian">Multivariate Gaussian</option><option value="gaussian_mixture">Two-component Gaussian mixture</option>
          </select></label>
          {family === 'gaussian_mixture' && <label>Covariance ridge
            <input aria-label="Covariance ridge" type="number" min="0" step="any" value={Number.isFinite(covarianceRidge) ? covarianceRidge : ''} onChange={e => setCovarianceRidge(e.target.valueAsNumber)} />
            <small>0 = off · added to the covariance diagonal in standardized units.</small>
          </label>}
          <p>{data.value?.rows.filter(r => r.every(Number.isFinite)).length ?? 0} complete rows available. Continuous numeric columns only; up to 12 at a time.</p>
          <p>Gaussian fits use maximum likelihood. Mixtures use multiple EM starts; regularization is off unless you set a ridge.</p>
          <button className="run-button" disabled={busy || !data.value || nodeIds.length < 1 || nodeIds.length > 12 || (family === 'gaussian_mixture' && (!Number.isFinite(covarianceRidge) || covarianceRidge < 0))} onClick={fit}>{busy ? 'Fitting…' : 'Fit distribution'}</button>
          {(error || data.error) && <p role="alert">{error ?? data.error}</p>}
        </section>
        <section><h3>Candidate preview</h3>{candidate ? <>
          <DistributionSummary source={candidate}/>
          <DistributionPlot source={candidate} rows={data.value?.rows ?? []}/>
          <button className="run-button" disabled={!candidate.fit.converged || Boolean(candidateActive)} onClick={activate}>{candidateActive ? 'DGP active' : 'Use as DGP'}</button>
          {candidateActive && <p role="status">These variables now generate jointly from the fitted distribution. Downstream SEM equations use the generated values.</p>}
        </> : <p>Fit a distribution to preview it here. Your current source stays active until you choose “Use as DGP”.</p>}</section>
      </div>}
    </div>
  </div>;
}
