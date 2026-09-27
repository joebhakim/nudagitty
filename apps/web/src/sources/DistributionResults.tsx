import { activeDistributionSources, distributionData } from '@nudagitty/core';
import type { GraphDocumentV3, SimulationResult } from '@nudagitty/core';
import { DistributionPlot } from './DistributionPlot';
import { formatValue } from '../shared/formatting';

export function DistributionResults({ document, simulation }: { document: GraphDocumentV3; simulation: SimulationResult }) {
  const sources = activeDistributionSources(document);
  const hidden = new Set(Object.values(document.dgp.empiricalBlocks).filter(b => b.members.every(m => document.scenario.valueSources?.[m.nodeId]?.kind === 'distribution_source')).map(b => b.sourceNodeId));
  return <div className="distribution-results">
    <h3>Generated sample</h3>
    <p>The fitted joint sources feed the existing SEM. Select a variable to change its intervention or inspect downstream behavior.</p>
    {simulation.diagnostics.length > 0 && <p role="status">{simulation.diagnostics.join(' ')}</p>}
    {sources.map(source => {
      let rows: number[][] = [];
      try { rows = distributionData(document, source.datasetId, source.members.map(m => m.nodeId)).rows; } catch { /* generation remains portable without raw observations */ }
      const first = simulation.nodeStates[source.members[0]!.nodeId]?.empirical.samples ?? [];
      const generatedRows = first.map((_, i) => source.members.map(m => simulation.nodeStates[m.nodeId]?.empirical.samples[i] ?? NaN));
      return <DistributionPlot key={source.id} source={source} rows={rows} generatedRows={generatedRows}/>;
    })}
    <h4>Current simulation summaries</h4>
    <div className="distribution-table-scroll"><table className="distribution-summary-table"><thead><tr><th>Variable</th><th>Mean</th><th>SD</th></tr></thead><tbody>
      {document.graph.nodes.filter(n => !hidden.has(n.id)).map(n => { const e = simulation.nodeStates[n.id]?.empirical; return <tr key={n.id}><th>{n.label}</th><td>{e?.mean == null ? '—' : formatValue(e.mean)}</td><td>{e?.variance == null ? '—' : formatValue(Math.sqrt(e.variance))}</td></tr>; })}
    </tbody></table></div>
    <p className="muted">Fitted dependence alone does not identify a causal effect. This view reports generated samples; it does not present the legacy equation-only estimators as causal results for fitted sources.</p>
  </div>;
}
