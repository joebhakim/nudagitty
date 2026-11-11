import type { DoseResponseCurves } from "@nudagitty/core";
import { chartFrame } from "./chartFrame";
import type { ScatterPoint } from "./categoryOutcomePlotTypes";
import { BandMarks, CurveMarks, PlotAxes, PointMarks } from "./PlotMarks";
import { curveValues, finiteDomain } from "./plotData";
import type { PlotSeries, XYValue } from "./plotData";
import { SERIES_COLORS, SOURCE_COLORS } from "./chartColors";

/** Explicit reference/estimator lines only: this renderer never fits a line. */
export type ScatterRegression = { x1: number; y1: number; x2: number; y2: number };
export type PlotCurve = PlotSeries<XYValue> & { dashed?: boolean };
export type PlotBand = PlotSeries<{ x: number; lower: number; upper: number }>;

export function ScatterChart(props: {
  points?: ScatterPoint[];
  series?: PlotSeries<ScatterPoint>[];
  curves?: PlotCurve[];
  bands?: PlotBand[];
  xDomain?: [number, number];
  yDomain?: [number, number];
  regression?: ScatterRegression | null;
  xLabel: string;
  yLabel: string;
  pointAlpha?: number;
  doseResponse?: DoseResponseCurves | null;
  equalAxes?: boolean;
  width?: number;
  height?: number;
  ariaLabel?: string;
}) {
  const width = props.width ?? 280, height = props.height ?? 220;
  const series = props.series ?? [{ id: "points", label: "Values", source: "observations" as const, values: props.points ?? [] }];
  const curves = [...props.curves ?? []];
  const bands = [...props.bands ?? []];
  const dose = props.doseResponse;
  if (dose) {
    curves.push({ id: "crude", label: "Observed", source: "observations", values: curveValues(dose.grid, dose.observed) },
      { id: "oracle", label: "Simulated intervention", source: "reference", values: curveValues(dose.grid, dose.oracle) });
    if (dose.adjusted) curves.push({ id: "adjusted", label: "Adjusted", source: "estimate", values: curveValues(dose.grid, dose.adjusted) });
    if (dose.adjustedLower && dose.adjustedUpper) bands.push({ id: "adjusted-ci", label: "Adjusted interval", source: "estimate", values: dose.grid.map((x, i) => ({ x, lower: dose.adjustedLower![i]!, upper: dose.adjustedUpper![i]! })) });
  }
  const all = [...series.flatMap(s => s.values), ...curves.flatMap(s => s.values), ...bands.flatMap(s => s.values.flatMap(p => [{ x: p.x, y: p.lower }, { x: p.x, y: p.upper }]))];
  // Supplied domains align facets; always expand them to include all marks.
  let xDomain = finiteDomain([...props.xDomain ?? [], ...all.map(p => p.x)], [-1, 1], props.xDomain ? 0 : .06);
  let yDomain = finiteDomain([...props.yDomain ?? [], ...all.map(p => p.y)], [-1, 1], props.yDomain ? 0 : .06);
  if (props.equalAxes) xDomain = yDomain = finiteDomain([...xDomain, ...yDomain], [-1, 1], 0);
  const frame = chartFrame({ width, height, x: { ticks: true, title: true }, y: { ticks: true, title: true }, xDomain, yDomain, insetX: 6, insetY: 6 });
  return <svg className="scatterplot-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={props.ariaLabel ?? `Scatterplot of ${props.xLabel} and ${props.yLabel}`}>
    <rect className="scatter-plot-background" x={frame.plot.x} y={frame.plot.y} width={frame.plot.width} height={frame.plot.height} />
    <PlotAxes frame={frame} xDomain={xDomain} yDomain={yDomain} xLabel={props.xLabel} yLabel={props.yLabel} />
    {bands.map(s => <BandMarks key={s.id} values={s.values} x={frame.xScale} y={frame.yScale} color={s.color ?? SOURCE_COLORS[s.source]} />)}
    {series.map(s => <PointMarks key={s.id} points={s.values} x={frame.xScale} y={frame.yScale} alpha={props.pointAlpha ?? .4} color={s.color ?? SOURCE_COLORS[s.source]} />)}
    {curves.map(s => <CurveMarks key={s.id} values={s.values} x={frame.xScale} y={frame.yScale} color={s.color ?? SOURCE_COLORS[s.source]} dashed={s.dashed} />)}
    {props.equalAxes && <CurveMarks values={curveValues(xDomain, xDomain)} x={frame.xScale} y={frame.yScale} color={SERIES_COLORS.observed} dashed />}
    {props.regression && <line className="scatter-regression" x1={frame.xScale(props.regression.x1)} y1={frame.yScale(props.regression.y1)} x2={frame.xScale(props.regression.x2)} y2={frame.yScale(props.regression.y2)} />}
  </svg>;
}
