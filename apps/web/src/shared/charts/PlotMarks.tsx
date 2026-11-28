import type { CSSProperties, ReactNode } from "react";
import { clamp, formatValue } from "../formatting";
import { SvgAxisName } from "../NodeNames";
import type { ChartFrame } from "./chartFrame";
import { niceTicks } from "./chartFrame";
import type { ScatterPoint } from "./categoryOutcomePlotTypes";
import type { PlotBin, PlotSeries, XYValue } from "./plotData";
import { SOURCE_COLORS } from "./chartColors";

type Scale = (value: number) => number;
export function curvePath(values: readonly XYValue[], x: Scale, y: Scale): string {
  let pen = false;
  return values.map(point => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) { pen = false; return ""; }
    const command = `${pen ? "L" : "M"}${x(point.x)},${y(point.y)}`;
    pen = true;
    return command;
  }).join(" ");
}

export function PointMarks({ points, x, y, alpha = .4, color, className = "scatter-point", radius }: {
  points: readonly ScatterPoint[]; x: Scale; y: Scale; alpha?: number; color?: string; className?: string; radius?: number;
}) {
  const maxWeight = points.reduce((max, p) => Number.isFinite(p.weight) ? Math.max(max, p.weight) : max, 1);
  return <g>{points.map(point => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const weight = Math.sqrt(Math.max(0, Number.isFinite(point.weight) ? point.weight : 0) / maxWeight);
    return <circle key={point.index} data-row={point.index} className={className} cx={x(point.x)} cy={y(point.y)} r={radius ?? 2 + weight * 1.4}
      style={{ fill: color, opacity: clamp(alpha * (.5 + .5 * weight), .02, 1) }} />;
  })}</g>;
}

export function CurveMarks({ values, x, y, color, className, dashed = false }: {
  values: readonly XYValue[]; x: Scale; y: Scale; color?: string; className?: string; dashed?: boolean;
}) {
  return <path className={className} d={curvePath(values, x, y)} fill="none" strokeWidth={1.8} style={{ stroke: color }} strokeDasharray={dashed ? "4 2" : undefined} />;
}

export function BandMarks({ values, x, y, color, className }: {
  values: readonly { x: number; lower: number; upper: number }[]; x: Scale; y: Scale; color?: string; className?: string;
}) {
  const segments: typeof values[number][][] = [];
  let segment: typeof values[number][] = [];
  for (const point of values) {
    if ([point.x, point.lower, point.upper].every(Number.isFinite)) segment.push(point);
    else if (segment.length) { segments.push(segment); segment = []; }
  }
  if (segment.length) segments.push(segment);
  return <g>{segments.map((part, i) => <path key={i} className={className} style={{ fill: color }} opacity={.15} d={
    curvePath([...part.map(p => ({ x: p.x, y: p.upper })), ...part.slice().reverse().map(p => ({ x: p.x, y: p.lower }))], x, y) + " Z"
  } />)}</g>;
}

export function HistogramMarks({ bins, x, y, color, className, outline = false, dashed = false, inset = .4, opacity }: {
  bins: readonly PlotBin[]; x: Scale; y: Scale; color?: string; className?: string; outline?: boolean; dashed?: boolean; inset?: number; opacity?: number;
}) {
  return <g opacity={opacity}>{bins.map((bin, i) => Number.isFinite(bin.value) && <rect key={i} className={className} data-density={bin.value}
    x={x(bin.low) + inset} y={y(Math.max(0, bin.value))} width={Math.max(0, x(bin.high) - x(bin.low) - 2 * inset)} height={Math.abs(y(bin.value) - y(0))}
    style={{ fill: outline ? "none" : color, stroke: outline ? color : undefined }} strokeDasharray={dashed ? "4 2" : undefined} />)}</g>;
}

/** Coordinates may come from categorical layouts or numeric axes. */
export function IntervalMark({ center, lower, upper, position, horizontal = false, color, className, radius = 4, cap = 4 }: {
  center: number; lower?: number | null; upper?: number | null; position: number; horizontal?: boolean; color?: string; className?: string; radius?: number; cap?: number;
}) {
  const coords = (a: number, b: number) => horizontal ? { x1: a, x2: b, y1: position, y2: position } : { y1: a, y2: b, x1: position, x2: position };
  return <g className={className} style={{ stroke: color, fill: color }}>
    {lower != null && upper != null && Number.isFinite(lower) && Number.isFinite(upper) && <>
      <line className="plot-interval" style={{ stroke: color }} {...coords(lower, upper)} />
      {[lower, upper].map((v, i) => <line key={i} className="plot-interval" style={{ stroke: color }} {...(horizontal ? { x1: v, x2: v, y1: position - cap, y2: position + cap } : { y1: v, y2: v, x1: position - cap, x2: position + cap })} />)}
    </>}
    {Number.isFinite(center) && <circle cx={horizontal ? center : position} cy={horizontal ? position : center} r={radius} />}
  </g>;
}

export function PlotAxes({ frame, xDomain, yDomain, xLabel, yLabel, xTicks, yTicks, formatX = formatValue, formatY = formatValue }: {
  frame: ChartFrame; xDomain: [number, number]; yDomain: [number, number]; xLabel?: string; yLabel?: string;
  xTicks?: number[]; yTicks?: number[]; formatX?: (v: number) => string; formatY?: (v: number) => string;
}) {
  const { plot, anchors, xScale: x, yScale: y } = frame;
  return <g className="plot-axes">
    <line className="scatter-axis" x1={plot.x} y1={plot.bottom} x2={plot.right} y2={plot.bottom} />
    <line className="scatter-axis" x1={plot.x} y1={plot.y} x2={plot.x} y2={plot.bottom} />
    {(yTicks ?? niceTicks(...yDomain, 4)).map(tick => <g key={tick}>
      <line className="scatter-grid" x1={plot.x} x2={plot.right} y1={y(tick)} y2={y(tick)} />
      <text className="scatter-tick-label end" x={anchors.ticks.yX} y={y(tick) + 4}>{formatY(tick)}</text>
    </g>)}
    {(xTicks ?? niceTicks(...xDomain, 4)).map(tick => <text key={tick} className="scatter-tick-label" x={x(tick)} y={anchors.ticks.xY} textAnchor="middle">{formatX(tick)}</text>)}
    {xLabel && <SvgAxisName className="scatter-axis-label x" label={xLabel} x={plot.cx} y={anchors.title.xY} maxChars={28} />}
    {yLabel && <SvgAxisName className="scatter-axis-label y" label={yLabel} x={anchors.title.yX} y={plot.cy} transform={`rotate(-90 ${anchors.title.yX} ${plot.cy})`} maxChars={20} />}
  </g>;
}

export function PlotLegend({ series }: { series: Omit<PlotSeries<unknown>, "values">[] }) {
  return <div className="plot-legend">{series.map(s => <span key={s.id}><i style={{ background: s.color ?? SOURCE_COLORS[s.source] }} />{s.label}{s.counts && ` · ${s.counts.finite.toLocaleString()}${s.counts.finite !== s.counts.supplied ? `/${s.counts.supplied.toLocaleString()}` : ""}`}</span>)}</div>;
}

export function PlotFacets({ children, className = "", style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <div className={`plot-facets ${className}`} style={style}>{children}</div>;
}
