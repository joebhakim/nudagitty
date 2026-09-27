import { useMemo, useState } from 'react';
import { distributionSampler } from '@nudagitty/core';
import type { DistributionSource } from '@nudagitty/core';

export function DistributionPlot({ source, rows, generatedRows }: { source: DistributionSource; rows: number[][]; generatedRows?: number[][] }) {
  const [pair, setPair] = useState([0, 1]);
  const observed = useMemo(() => rows.filter(row => row.every(Number.isFinite)), [rows]);
  const generated = useMemo(() => {
    if (generatedRows !== undefined) return generatedRows.filter(row => row.every(Number.isFinite)).slice(0, 600);
    const sample = distributionSampler(source.fit, 173);
    return Array.from({ length: Math.min(600, Math.max(200, observed.length)) }, sample);
  }, [source.fit, observed.length, generatedRows]);
  const d = source.members.length, xIndex = Math.min(pair[0]!, d - 1), yIndex = Math.min(pair[1]!, d - 1);
  const all = [...observed, ...generated];
  const extent = (j: number): [number, number] => {
    const [lo, hi] = all.length ? all.reduce<[number, number]>(([lo, hi], r) => [Math.min(lo, r[j]!), Math.max(hi, r[j]!)], [Infinity, -Infinity]) : [-1, 1];
    const pad = (hi! - lo! || 1) * 0.08;
    return [lo! - pad, hi! + pad];
  };
  const [xlo, xhi] = extent(xIndex), [ylo, yhi] = extent(yIndex);
  const x = (v: number) => 50 + (v - xlo) / (xhi - xlo) * 480;
  const y = (v: number) => 325 - (v - ylo) / (yhi - ylo) * 280;
  const histogram = (data: number[][]) => {
    const bins = Array(24).fill(0) as number[];
    for (const row of data) bins[Math.max(0, Math.min(23, Math.floor((row[0]! - xlo) / (xhi - xlo) * 24)))]! += 1 / data.length;
    return bins;
  };
  const histObserved = d === 1 ? histogram(observed) : [], histGenerated = d === 1 ? histogram(generated) : [];
  const maxBin = Math.max(...histObserved, ...histGenerated, 0.01);
  return <div className="distribution-plot">
    <h4>{d === 1 ? 'Observed and generated distributions' : 'Observed and generated joint distribution'}</h4>
    {d > 2 && <div className="distribution-pair">{['X', 'Y'].map((label, i) => <label key={label}>{label}<select aria-label={`Plot ${label} column`} value={pair[i]} onChange={e => setPair(p => p.map((v, j) => j === i ? Number(e.target.value) : v))}>{source.members.map((m, j) => <option key={m.nodeId} value={j}>{m.column}</option>)}</select></label>)}</div>}
    <p><span className="observed-key">● Observed</span> · <span className="generated-key">● Generated</span>{d > 1 && ' · Orange: fitted component 95% contours'}</p>
    <svg viewBox="0 0 570 380" role="img" aria-label={d === 1 ? 'Observed and generated histogram' : 'Joint scatterplot with fitted Gaussian contours'}>
      <line x1="50" y1="325" x2="530" y2="325" stroke="#94a3b8"/><line x1="50" y1="45" x2="50" y2="325" stroke="#94a3b8"/>
      {d === 1 ? <>{histObserved.map((v, i) => <rect key={`o${i}`} x={50 + i * 20} y={325 - v / maxBin * 275} width="18" height={v / maxBin * 275} fill="#64748b" opacity="0.5"/>)}{histGenerated.map((v, i) => <rect key={`g${i}`} x={54 + i * 20} y={325 - v / maxBin * 275} width="10" height={v / maxBin * 275} fill="#0f766e" opacity="0.65"/>)}</> : <>
        {observed.filter((_, i) => i % Math.max(1, Math.ceil(observed.length / 600)) === 0).map((r, i) => <circle key={`o${i}`} cx={x(r[xIndex]!)} cy={y(r[yIndex]!)} r="2.4" fill="#64748b" opacity="0.5"/>)}
        {generated.map((r, i) => <circle key={`g${i}`} cx={x(r[xIndex]!)} cy={y(r[yIndex]!)} r="1.8" fill="#0f766e" opacity="0.45"/>)}
        {xIndex !== yIndex && source.fit.components.map((c, i) => {
          const a = Math.sqrt(c.covariance[xIndex]![xIndex]!), b = c.covariance[yIndex]![xIndex]! / a;
          const e = Math.sqrt(Math.max(0, c.covariance[yIndex]![yIndex]! - b * b));
          const points = Array.from({ length: 81 }, (_, j) => {
            const t = j / 80 * Math.PI * 2, radius = Math.sqrt(5.991464547);
            return `${j ? 'L' : 'M'}${x(c.mean[xIndex]! + radius * a * Math.cos(t))},${y(c.mean[yIndex]! + radius * (b * Math.cos(t) + e * Math.sin(t)))}`;
          }).join(' ');
          return <path key={i} d={points + ' Z'} stroke="#b45309" strokeWidth="2" fill="none"/>;
        })}
      </>}
      {[0, 0.5, 1].map(t => <text key={t} x={50 + t * 480} y="344" textAnchor="middle">{Number((xlo + t * (xhi - xlo)).toPrecision(3))}</text>)}
      {d > 1 && [0, 0.5, 1].map(t => <text key={t} x="43" y={329 - t * 280} textAnchor="end">{Number((ylo + t * (yhi - ylo)).toPrecision(3))}</text>)}
      <text x="290" y="371" textAnchor="middle">{source.members[xIndex]!.column}</text>
      {d > 1 && <text x="18" y="175" textAnchor="middle" transform="rotate(-90 18 175)">{source.members[yIndex]!.column}</text>}
    </svg>
    <p className="muted">{generatedRows ? "Generated points show the current simulation, including interventions and sample filters." : "Generated preview uses fitted parameters, not resampled observed rows."} {d > 1 && 'Contours describe joint variation, not a causal relationship.'}</p>
  </div>;
}
