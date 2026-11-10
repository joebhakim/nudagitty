import type { PredictiveSeries } from "@nudagitty/core";
import { memo } from "react";

export const PredictiveHistogram = memo(function PredictiveHistogram({ series }: { series: PredictiveSeries }) {
  const observed = series.observed.filter(Number.isFinite);
  const replicated = series.replicated.flat().filter(Number.isFinite);
  if (observed.length === 0 || replicated.length === 0) return <p className="modeling-empty">No comparable values were generated.</p>;
  let minimum = Infinity, maximum = -Infinity;
  for (const values of [observed, replicated]) for (const value of values) {
    minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
  }
  if (maximum === minimum) { minimum -= 0.5; maximum += 0.5; }
  const integerRange = Number.isInteger(minimum) && Number.isInteger(maximum) && maximum - minimum <= 12;
  const bins = integerRange ? Math.round(maximum - minimum + 1) : 18;
  const width = (maximum - minimum) / bins;
  const counts = (values: number[]) => {
    const output = Array.from({ length: bins }, () => 0);
    for (const value of values) output[Math.min(bins - 1, Math.max(0, Math.floor((value - minimum) / width)))]! += 1 / values.length;
    return output;
  };
  const observedCounts = counts(observed);
  const replicatedCounts = counts(replicated);
  const peak = Math.max(...observedCounts, ...replicatedCounts, 1e-9);
  const chartWidth = 620;
  const chartHeight = 176;
  const plotHeight = 130;
  return (
    <figure className="predictive-chart">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`Observed and replicated distributions for ${series.variableId}`}>
        <line x1="34" y1={plotHeight + 12} x2={chartWidth - 12} y2={plotHeight + 12} className="axis-line" />
        {replicatedCounts.map((count, index) => {
          const barWidth = (chartWidth - 52) / bins;
          const height = (count / peak) * plotHeight;
          return <rect key={`r${index}`} x={34 + index * barWidth} y={plotHeight + 12 - height} width={Math.max(1, barWidth - 1)} height={height} className="replicated-bar" />;
        })}
        {observedCounts.map((count, index) => {
          const barWidth = (chartWidth - 52) / bins;
          const height = (count / peak) * plotHeight;
          return <rect key={`o${index}`} x={34 + index * barWidth + barWidth * 0.18} y={plotHeight + 12 - height} width={Math.max(1, barWidth * 0.64)} height={height} className="observed-bar" />;
        })}
        <text x="34" y="168">{minimum.toFixed(integerRange ? 0 : 2)}</text>
        <text x={chartWidth - 12} y="168" textAnchor="end">{maximum.toFixed(integerRange ? 0 : 2)}</text>
      </svg>
      <figcaption><span className="observed-key" /> observed <span className="replicated-key" /> model replications</figcaption>
    </figure>
  );
});
