import type { DistributionSource } from '@nudagitty/core';
import { distributionSampler } from '@nudagitty/core';
import { useMemo, useState } from 'react';
import { ScatterChart } from '../../shared/charts/ScatterChart';
import { DistributionChart } from '../../shared/charts/DistributionChart';
import { PlotLegend } from '../../shared/charts/PlotMarks';
import { distributionBins, finiteDomain, pairedPoints } from '../../shared/charts/plotData';

export function DistributionPlot({ source, rows, generatedRows }: { source: DistributionSource; rows: number[][]; generatedRows?: number[][] }) {
  const [pair, setPair] = useState([0, 1]);
  // This authoring preview explicitly generates its sample. Renderers only receive values.
  const generated = useMemo(() => {
    if (generatedRows !== undefined) return generatedRows;
    const sample = distributionSampler(source.fit, 173);
    return Array.from({ length: Math.min(600, Math.max(200, rows.filter(row => row.every(Number.isFinite)).length)) }, sample);
  }, [source.fit, rows, generatedRows]);
  const d = source.members.length, xi = Math.min(pair[0]!, d - 1), yi = Math.min(pair[1]!, d - 1);
  if (!d) return <p className="muted">No variables in this distribution.</p>;
  const series = [
    { id: 'observed', label: 'Observed', source: 'observations' as const, values: pairedPoints(rows, xi, d === 1 ? xi : yi), counts: { supplied: rows.length, finite: 0 } },
    { id: 'generated', label: generatedRows ? 'Current simulation' : 'Fitted model draws', source: 'simulation' as const, values: pairedPoints(generated, xi, d === 1 ? xi : yi), counts: { supplied: generated.length, finite: 0 } }
  ].map(s => ({ ...s, counts: { ...s.counts, finite: s.values.length } }));
  const contours = xi === yi ? [] : source.fit.components.map((c, i) => {
    const a = Math.sqrt(c.covariance[xi]![xi]!), b = a > 0 ? c.covariance[yi]![xi]! / a : 0;
    const e = Math.sqrt(Math.max(0, c.covariance[yi]![yi]! - b * b));
    return { id: `component-${i}`, label: `Fitted component ${i + 1} · 95% contour`, source: 'prediction' as const, values: Array.from({ length: 81 }, (_, j) => {
      const t = j / 80 * Math.PI * 2, radius = Math.sqrt(5.991464547);
      return { x: c.mean[xi]! + radius * a * Math.cos(t), y: c.mean[yi]! + radius * (b * Math.cos(t) + e * Math.sin(t)) };
    }) };
  });
  const domain = finiteDomain(series.flatMap(s => s.values.map(p => p.x)));
  return <div className="distribution-plot">
    <h4>{d === 1 ? 'Observed and generated distributions' : 'Observed and generated joint distribution'}</h4>
    {d > 2 && <div className="distribution-pair">{['X', 'Y'].map((label, i) => <label key={label}>{label}<select aria-label={`Plot ${label} column`} value={pair[i]} onChange={e => setPair(p => p.map((v, j) => j === i ? Number(e.target.value) : v))}>{source.members.map((m, j) => <option key={m.nodeId} value={j}>{m.column}</option>)}</select></label>)}</div>}
    <PlotLegend series={[...series, ...(contours.length ? [{ id: 'contours', label: 'Fitted components · 95% contours', source: 'prediction' as const }] : [])]} />
    {d === 1 ? <DistributionChart series={series.map(s => ({ ...s, values: distributionBins(s.values.map(p => p.x), domain) }))} xLabel={source.members[xi]!.column} unit="density" width={570} height={320} />
      : <ScatterChart series={series} curves={contours} xLabel={source.members[xi]!.column} yLabel={source.members[yi]!.column} width={570} height={380} />}
    <p className="muted">{generatedRows ? 'Generated points show the current simulation, including interventions and sample filters.' : 'Generated preview uses fitted parameters, not resampled observed rows.'}</p>
  </div>;
}
