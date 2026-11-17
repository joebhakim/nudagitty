import { CurveMarks, HistogramMarks } from "../../shared/charts/PlotMarks";
import { binsFromValues } from "../../shared/charts/plotData";
import { useMemo } from "react";
import type { NodeDistributionView, VariableModel } from "@nudagitty/core";
import { formatInputNumber, formatValue } from "../../shared/formatting";
import { modelMoments, nodeDistributionPlot } from "./nodeDistributionPlot";
import "./distributions.css";

/** Same marks in the canvas glyph and the selected variable's larger plot. */
export function NodeDistributionGraphic({ view, variable, width, height, compact = false }: {
  view: NodeDistributionView; variable: VariableModel;
  width: number; height: number; compact?: boolean;
}) {
  // Labels, units and a freshly projected variable object do not change the density.
  const plot = useMemo(() => nodeDistributionPlot(view, variable), [view, variable.valueType, variable.responseFamily.levels]);
  const moments = useMemo(() => modelMoments(view.model), [view.model]);
  const observed = view.observed.length > 0;
  const model = Boolean(view.model);
  const comparison = view.referenceModel !== undefined;
  const top = compact ? 13 : 18, bottom = height - (compact ? 16 : 27);
  const left = compact ? 2 : 28, right = width - 3, plotWidth = right - left;
  const y = (value: number) => bottom - value / plot.peak * (bottom - top - 3);
  const x = (value: number) => left + (value - plot.low) / (plot.high - plot.low) * plotWidth;
  const curve = (values: number[]) => values.map((y, i) => ({ x: plot.low + i / (values.length - 1) * (plot.high - plot.low), y }));
  const title = `Observed: ${view.observed.length} finite values. ${view.observation}. ${comparison ? "Model" : "Model"}: ${view.model?.context ?? view.modelUnavailable}${moments ? `. Mean ${formatInputNumber(moments.mean)}, SD ${formatInputNumber(moments.sd)}` : ""}${view.model?.method === "draws" ? ". Binned model draws, not recorded data" : ""}.${comparison ? ` Reference: ${view.referenceModel?.context ?? "No distribution available"}.` : ""}`;
  const unavailable = !observed && !model && !view.referenceModel;
  const hasScale = view.observed.length > 0 || Boolean(view.model) || Boolean(view.referenceModel);
  return <g className={`node-distribution-graphic${comparison ? " has-reference" : ""}`} role="img" aria-label={comparison ? "Observed, reference and model distributions" : "Observed and model distribution"} data-model-mean={moments?.mean} data-model-sd={moments?.sd}>
    <title>{title}</title>
    <rect className="node-distribution-surface" x={-5} y={-3} width={width + 10} height={height + 7} rx={5} />
    <text className={`distribution-key observed ${observed ? "" : "unavailable"}`} x={left} y={7}>Observed{view.observed.length ? "" : " —"}</text>
    {comparison && <text className={`distribution-key reference ${view.referenceModel ? "" : "unavailable"}`} x={(left + right) / 2} y={7} textAnchor="middle">Ref{view.referenceModel ? "" : " —"}</text>}
    <text className={`distribution-key model ${model ? "" : "unavailable"}`} x={right} y={7} textAnchor="end">{comparison ? "Model" : "Model"}{view.model?.method === "draws" ? " · MC" : view.model ? "" : " —"}</text>
    {hasScale && <>
      <line className="distribution-grid" x1={left} x2={right} y1={y(plot.peak / 2)} y2={y(plot.peak / 2)} />
      <line className="distribution-grid" x1={left} x2={right} y1={bottom} y2={bottom} />
    </>}
    {observed && <HistogramMarks bins={binsFromValues(plot.observed, [plot.low, plot.high])} x={x} y={y} className="distribution-observed" />}
    {plot.componentCurves.map((values, k) => <CurveMarks key={k} values={curve(values)} x={x} y={y} className={`distribution-component component-${k}`} dashed />)}
    {model && (plot.curve.length ? <CurveMarks values={curve(plot.curve)} x={x} y={y} className="distribution-model" dashed />
      : view.model?.method === "mass" || view.model?.method === "values" ? <g className="distribution-model distribution-model-mass">{plot.modelBins.map((mass, i) => <g key={i}><line x1={x(plot.low + (i + .5) * plot.binWidth)} x2={x(plot.low + (i + .5) * plot.binWidth)} y1={bottom} y2={y(mass)} /><circle cx={x(plot.low + (i + .5) * plot.binWidth)} cy={y(mass)} r={1.7} /></g>)}</g>
      : <HistogramMarks bins={binsFromValues(plot.modelBins, [plot.low, plot.high])} x={x} y={y} className="distribution-model distribution-model-bin" />)}
    {view.referenceModel && (plot.referenceCurve.length ? <CurveMarks values={curve(plot.referenceCurve)} x={x} y={y} className="distribution-reference" />
      : <HistogramMarks bins={binsFromValues(plot.referenceBins, [plot.low, plot.high])} x={x} y={y} className="distribution-reference" outline />)}
    {unavailable && <text className="distribution-empty" x={width / 2} y={(top + bottom) / 2 + 3} textAnchor="middle">
      No values yet
    </text>}
    {hasScale && (plot.discrete && plot.observed.length <= 6 ? plot.observed.map((_, i) => <text key={i} className="distribution-tick"
      x={left + (i + 0.5) * plotWidth / plot.observed.length} y={bottom + 12} textAnchor="middle">
      {variable.categories[i] ?? formatInputNumber(plot.low + i + .5)}
    </text>) : <>
      <text className="distribution-tick" x={left} y={bottom + 12}>{formatInputNumber(Number(plot.low.toPrecision(3)))}</text>
      <text className="distribution-tick" x={right} y={bottom + 12} textAnchor="end">{formatInputNumber(Number(plot.high.toPrecision(3)))}</text>
    </>)}
    {!compact && hasScale && <>
      <text className="distribution-tick" x={left - 5} y={y(plot.peak) + 3} textAnchor="end">{formatInputNumber(Number(plot.peak.toPrecision(2)))}</text>
      <text className="distribution-tick" x={(left + right) / 2} y={height - 1} textAnchor="middle">{variable.unit || "value"} · {plot.discrete ? "probability" : "density"}</text>
    </>}
  </g>;
}

export function NodeDistributionDetails({ view, variable }: {
  view: NodeDistributionView; variable: VariableModel;
}) {
  const mean = view.observed.length ? view.observed.reduce((sum, x) => sum + x, 0) / view.observed.length : null;
  const moments = useMemo(() => modelMoments(view.model), [view.model]);
  return <section className="node-distribution-details" aria-label="Observed and model">
    <strong>Observed / Model</strong>
    <svg viewBox="-6 -4 292 167" role="img" aria-label="Variable distribution comparison">
      <NodeDistributionGraphic view={view} variable={variable} width={280} height={156} />
    </svg>
    <div className="node-observation-summary"><strong>Observed</strong><span>{view.observation}</span>
      {mean !== null && <span>{view.observed.length.toLocaleString()} values · mean {formatValue(mean)}{variable.unit && ` ${variable.unit}`}</span>}
    </div>
    <div className="node-model-summary"><strong>Model</strong><span>{view.model?.context ?? view.modelUnavailable}</span>
      {moments && <span>Mean {formatValue(moments.mean)} · SD {formatValue(moments.sd)}{variable.unit && ` ${variable.unit}`}</span>}
      {view.model && <span>{view.model.method === "density" ? `Analytic · evaluated density` : view.model.method === "mass" ? "Analytic · probability masses" : view.model.method === "draws" ? `Monte Carlo · ${view.model.samples.length.toLocaleString()} draws · amber bars` : "Analytic · model values"}. Predictions and draws use this law.</span>}
    </div>
  </section>;
}
