import { chartFrame } from "./chartFrame";
import { CurveMarks, HistogramMarks, PlotAxes } from "./PlotMarks";
import { finiteDomain } from "./plotData";
import type { DistributionUnit, PlotBin, PlotSeries, XYValue } from "./plotData";
import { SOURCE_COLORS } from "./chartColors";

/** Receives prepared bins/PDFs. Binning and model evaluation belong to adapters. */
export function DistributionChart({ series, curves = [], xLabel, unit, width = 340, height = 200, ariaLabel }: {
  series: PlotSeries<PlotBin>[]; curves?: PlotSeries<XYValue>[]; xLabel: string; unit: DistributionUnit;
  width?: number; height?: number; ariaLabel?: string;
}) {
  const xDomain = finiteDomain([...series.flatMap(s => s.values.flatMap(b => [b.low, b.high])), ...curves.flatMap(s => s.values.map(p => p.x))], [-1, 1], 0);
  const peak = [...series.flatMap(s => s.values.map(b => b.value)), ...curves.flatMap(s => s.values.map(p => p.y))].reduce((m, v) => Number.isFinite(v) ? Math.max(m, v) : m, 0);
  const yDomain: [number, number] = [0, peak ? peak * 1.08 : 1];
  const frame = chartFrame({ width, height, xDomain, yDomain, x: { ticks: true, title: true }, y: { ticks: true, title: true } });
  return <svg className="distribution-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel ?? `${xLabel} · ${unit}`}>
    <PlotAxes frame={frame} xDomain={xDomain} yDomain={yDomain} xLabel={xLabel} yLabel={unit} />
    {series.map(s => <HistogramMarks key={s.id} bins={s.values} x={frame.xScale} y={frame.yScale} color={s.color ?? SOURCE_COLORS[s.source]} opacity={.45} />)}
    {curves.map(s => <CurveMarks key={s.id} values={s.values} x={frame.xScale} y={frame.yScale} color={s.color ?? SOURCE_COLORS[s.source]} dashed={s.source === "prediction"} />)}
  </svg>;
}
