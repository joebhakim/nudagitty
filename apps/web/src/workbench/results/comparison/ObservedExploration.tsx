import { useMemo, useState } from "react";
import type { ModelDocument } from "@nudagitty/core";
import { observedAnalysisSample } from "@nudagitty/core";
import { buildSimulationDerivedCache, pairDerivedSummary } from "../../../shared/simulation/scatterStats";
import { formatValue } from "../../../shared/formatting";
import { ScatterplotPanel } from "./ScatterplotPanel";

/** Exploratory axes are local to this plot, never exposure/outcome roles or an adjustment plan. */
export function ObservedExploration({ document, onSelectNode }: { document: ModelDocument; onSelectNode: (id: string) => void }) {
  const [expanded, setExpanded] = useState(() => !document.analysis.questionSpace.exposureCandidates.length || !document.analysis.questionSpace.outcomeCandidates.length);
  const [table, setTable] = useState<string | null>(null);
  const [axes, setAxes] = useState({ x: "", y: "" });
  const tables = Object.values(document.data.datasets).filter(d => document.data.attachments.some(a => a.datasetId === d.id));
  const datasetId = tables.some(d => d.id === table) ? table! : tables[0]?.id;
  const plot = useMemo(() => {
    const attachments = document.data.attachments.filter(a => a.datasetId === datasetId);
    const ids = new Set(attachments.map(a => a.nodeId));
    const nodes = document.graph.nodes.filter(n => ids.has(n.id)).map(n => ({ ...n, roles: { ...n.roles, exposure: false, outcome: false, adjusted: false, instrument: false } }));
    const x = nodes.some(n => n.id === axes.x) ? axes.x : nodes[0]?.id ?? "";
    const y = nodes.some(n => n.id === axes.y) && axes.y !== x ? axes.y : nodes.find(n => n.id !== x)?.id ?? "";
    const pair = { x, y };
    const graph = { ...document.graph, nodes, edges: [] };
    const sample = x && y ? observedAnalysisSample({ ...document, graph, data: { ...document.data, attachments }, scenario: { ...document.scenario, selections: {} } }, [x, y]) : null;
    const derived = sample ? buildSimulationDerivedCache(sample) : null;
    const summary = derived ? pairDerivedSummary(derived, x, y) : null;
    const difference = summary?.points.length ? summary.points.reduce((sum, p) => sum + p.y - p.x, 0) / summary.points.length : null;
    return { pair, graph, sample, derived, summary, difference };
  }, [document, datasetId, axes.x, axes.y]);
  if (!tables.length) return <section className="observed-exploration"><strong>Observations</strong><p className="muted">Import a table or explicitly generate observations to explore and fit.</p></section>;
  return <details className="observed-exploration" aria-label="Explore observations" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><strong>Explore observations</strong></summary>
    <div className="observed-exploration-body">
    {tables.length > 1 && <label>Table<select aria-label="Exploration table" value={datasetId} onChange={e => setTable(e.target.value)}>{tables.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    <div className="exploration-axes">{(["x", "y"] as const).map(axis => <label key={axis}>{axis.toUpperCase()}<select aria-label={`Explore ${axis.toUpperCase()}`} value={plot.pair[axis]} onChange={e => setAxes({ ...plot.pair, [axis]: e.target.value })}>
      {plot.graph.nodes.map(n => <option key={n.id} value={n.id}>{n.label || n.id}</option>)}
    </select></label>)}</div>
    {plot.sample && plot.derived ? <>
      <ScatterplotPanel graph={plot.graph} simulation={plot.sample} derived={plot.derived} pair={plot.pair} sampleSource="observed" exploratory onSelectNode={onSelectNode} />
      {plot.sample.diagnostics.map(message => <p key={message} role="status">{message}</p>)}
      {plot.summary && <div className="observed-pair-summary"><span>{plot.summary.points.length} paired rows</span>
        {plot.graph.nodes.filter(n => [plot.pair.x, plot.pair.y].includes(n.id)).every(n => n.variable.valueType === "continuous") && <>
          <span>Pearson r · {formatValue(plot.summary.stats?.correlation ?? NaN)}</span>
          <span title="Paired difference in the variables’ displayed units">Mean Y − X · {formatValue(plot.difference ?? NaN)}</span>
        </>}
      </div>}
    </> : <p className="muted">Choose two columns from the same recorded table.</p>}
    </div>
  </details>;
}
