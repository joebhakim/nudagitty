import { chartFrame } from "../../../shared/charts/chartFrame";
import { CurveMarks, HistogramMarks, IntervalMark, PlotLegend } from "../../../shared/charts/PlotMarks";
import { SOURCE_COLORS, subgroupColor } from "../../../shared/charts/chartColors";
import {
  niceTicks,
  paddedDomain,
  type AnalysisEstimate,
  type LiteratureDesignSummary,
  type LiteratureEvidenceGroup,
  type LiteratureStudyResult
} from "@nudagitty/core";

const WIDTH = 560;
const PLOT_LEFT = 216;
const PLOT_RIGHT = 542;

export function LiteratureDesignChart(props: { summary: LiteratureDesignSummary }) {
  switch (props.summary.kind) {
    case "exact_randomization":
      return <ExactRandomizationChart summary={props.summary} />;
    case "two_period_comparison":
      return <TwoPeriodChart summary={props.summary} />;
    case "arm_outcomes":
      return <ArmOutcomeChart summary={props.summary} />;
  }
}

export function EstimateComparisonChart(props: { result: LiteratureStudyResult; demo: boolean }) {
  const estimates = new Map([...props.result.faithful, ...props.result.exploratory].map((estimate) => [estimate.id, estimate]));
  const groups = props.result.evidenceGroups
    .filter((group) => !props.demo || group.tier === "faithful")
    .map((group) => ({ ...group, estimates: group.estimateIds.map((id) => estimates.get(id)).filter((item): item is AnalysisEstimate => Boolean(item)) }))
    .filter((group) => group.estimates.length > 0);
  const facets = new Map<string, { scale: AnalysisEstimate["scale"]; unit: string; groups: Array<LiteratureEvidenceGroup & { estimates: AnalysisEstimate[] }> }>();
  for (const group of groups) {
    for (const estimate of group.estimates) {
      if (estimate.scale === "exact_p_value" || estimate.estimate === null || !Number.isFinite(estimate.estimate)) continue;
      const key = `${estimate.scale}\u0000${estimate.unit}`;
      const facet = facets.get(key) ?? { scale: estimate.scale, unit: estimate.unit, groups: [] };
      let facetGroup = facet.groups.find((candidate) => candidate.id === group.id);
      if (!facetGroup) {
        facetGroup = { id: group.id, label: group.label, tier: group.tier, estimateIds: group.estimateIds, estimates: [] };
        facet.groups.push(facetGroup);
      }
      facetGroup.estimates.push(estimate);
      facets.set(key, facet);
    }
  }
  if (facets.size === 0) return null;
  return (
    <section className="literature-figure literature-estimate-figure" aria-label="Estimate comparison">
      <div className="literature-figure-head">
        <strong>Estimate comparison</strong>
        <span>computed and published results on scale-honest axes</span>
      </div>
      <div className="literature-origin-legend" aria-label="Estimate origin legend">
        <span><i className="literature-origin-mark computed" /> computed here</span>
        <span><i className="literature-origin-mark published" /> published reference</span>
      </div>
      {[...facets.values()].map((facet) => <EstimateFacet key={`${facet.scale}-${facet.unit}`} {...facet} />)}
      <p className="literature-chart-note">Whiskers are supplied confidence intervals or normal-approximation 95% intervals derived from a reported standard error. Points without uncertainty have no whisker.</p>
    </section>
  );
}

function EstimateFacet(props: { scale: AnalysisEstimate["scale"]; unit: string; groups: Array<LiteratureEvidenceGroup & { estimates: AnalysisEstimate[] }> }) {
  const plottable = props.groups.flatMap((group) => group.estimates).filter((estimate) => estimate.estimate !== null && Number.isFinite(estimate.estimate));
  if (plottable.length === 0) return null;
  const nullValue = props.scale === "odds_ratio" ? 1 : 0;
  const intervalValues = plottable.flatMap((estimate) => {
    const interval = estimateInterval(estimate);
    return [estimate.estimate!, ...(interval ?? [])];
  });
  const [domainMin, domainMax] = paddedDomain(Math.min(nullValue, ...intervalValues), Math.max(nullValue, ...intervalValues), { pad: 0.12 });
  const ticks = niceTicks(domainMin, domainMax, 5);
  const rowHeight = 28;
  const groupHeight = 22;
  const top = 12;
  const plotBottom = top + props.groups.reduce((height, group) => height + groupHeight + group.estimates.length * rowHeight, 0);
  const height = plotBottom + 38;
  const frame = chartFrame({ width: WIDTH, height, pad: top, y: { size: PLOT_LEFT }, right: { size: WIDTH - PLOT_RIGHT }, x: { size: 38 }, xDomain: [domainMin, domainMax] });
  const scaleX = frame.xScale;
  let cursor = top;
  return (
    <div className="literature-estimate-facet">
      <div className="literature-facet-title"><strong>{humanScale(props.scale)}</strong><span>{props.unit}</span></div>
      <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={`${humanScale(props.scale)} estimates in ${props.unit}`}>
        <line className="literature-null-line" x1={scaleX(nullValue)} x2={scaleX(nullValue)} y1={top} y2={plotBottom} />
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="literature-grid-line" x1={scaleX(tick)} x2={scaleX(tick)} y1={top} y2={plotBottom} />
            <text className="literature-axis-text" x={scaleX(tick)} y={plotBottom + 18} textAnchor="middle">{formatAxisValue(tick, props.scale)}</text>
          </g>
        ))}
        {props.groups.map((group) => {
          const headerY = cursor + 13;
          cursor += groupHeight;
          const rows = group.estimates.map((estimate) => {
            const y = cursor + rowHeight / 2;
            cursor += rowHeight;
            const interval = estimateInterval(estimate);
            const value = estimate.estimate;
            return (
              <g key={estimate.id} data-estimate-id={estimate.id}>
                <text className="literature-row-label" x={8} y={y + 4}>{estimate.label}</text>
                {value !== null && Number.isFinite(value) && <>
                  <IntervalMark horizontal position={y} center={scaleX(value)} lower={interval && scaleX(interval[0])} upper={interval && scaleX(interval[1])} radius={0} color={estimate.origin === "computed" ? SOURCE_COLORS.estimate : SOURCE_COLORS.reference} />
                  {estimate.origin === "computed"
                    ? <circle className="literature-point computed" cx={scaleX(value)} cy={y} r={5} />
                    : <rect className="literature-point published" x={scaleX(value) - 4.5} y={y - 4.5} width={9} height={9} transform={`rotate(45 ${scaleX(value)} ${y})`} />}
                </>}
              </g>
            );
          });
          return <g key={group.id}><text className={`literature-group-label ${group.tier}`} x={8} y={headerY}>{group.label}</text>{rows}</g>;
        })}
        <text className="literature-axis-title" x={(PLOT_LEFT + PLOT_RIGHT) / 2} y={height - 3} textAnchor="middle">{props.unit}</text>
      </svg>
    </div>
  );
}

function ExactRandomizationChart(props: { summary: Extract<LiteratureDesignSummary, { kind: "exact_randomization" }> }) {
  const { summary } = props;
  const width = 560;
  const height = 238;
  const frame = chartFrame({ width, height, pad: 20, y: { size: 52 }, right: { size: 20 }, x: { size: 54 } });
  const plot = { left: frame.plot.x, right: frame.plot.right, top: frame.plot.y, bottom: frame.plot.bottom };
  const max = Math.max(...summary.support.map((item) => item.probability));
  const step = (plot.right - plot.left) / summary.support.length;
  const y = (value: number) => plot.bottom - (value / max) * (plot.bottom - plot.top);
  return (
    <section className="literature-figure" aria-label="Exact randomization design figure">
      <div className="literature-figure-head"><strong>Exact null distribution</strong><span>all 70 constrained assignments</span></div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Exact randomization distribution for correct classifications">
        {[0, 0.25, 0.5].map((tick) => <g key={tick}><line className="literature-grid-line" x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} /><text className="literature-axis-text" x={plot.left - 8} y={y(tick) + 4} textAnchor="end">{Math.round(tick * 100)}%</text></g>)}
        {summary.support.map((item, index) => {
          const highlighted = item.value === summary.highlightedValue;
          const x = plot.left + index * step + step * 0.18;
          const barWidth = step * 0.64;
          return <g key={item.value}>
            <HistogramMarks bins={[{ low: x, high: x + barWidth, value: item.probability }]} x={v => v} y={y} inset={0} className={`literature-randomization-bar ${highlighted ? "highlighted" : ""}`} />
            <text className="literature-bar-value" x={x + barWidth / 2} y={Math.max(12, y(item.probability) - 5)} textAnchor="middle">{item.count}/70</text>
            <text className="literature-axis-text" x={x + barWidth / 2} y={plot.bottom + 17} textAnchor="middle">{item.value}</text>
          </g>;
        })}
        <text className="literature-axis-title" x={(plot.left + plot.right) / 2} y={height - 16} textAnchor="middle">{summary.outcomeLabel}</text>
      </svg>
      <p className="literature-chart-callout">A perfect 8-of-8 result has exact null probability <strong>1/70 = {(summary.tailProbability * 100).toFixed(2)}%</strong>. Fisher described this prospective result; no realized classification was reported.</p>
    </section>
  );
}

function TwoPeriodChart(props: { summary: Extract<LiteratureDesignSummary, { kind: "two_period_comparison" }> }) {
  const { summary } = props;
  const width = 560;
  const height = 258;
  const frame = chartFrame({ width, height, pad: 30, y: { size: 78 }, right: { size: 74 }, x: { size: 70 } });
  const plot = { left: frame.plot.x, right: frame.plot.right, top: frame.plot.y, bottom: frame.plot.bottom };
  const values = summary.groups.flatMap((group) => group.means);
  const [min, max] = paddedDomain(Math.min(...values), Math.max(...values), { pad: 0.18 });
  const y = (value: number) => plot.bottom - ((value - min) / Math.max(max - min, 1e-9)) * (plot.bottom - plot.top);
  const xs: [number, number] = [plot.left + 72, plot.right - 72];
  const ticks = niceTicks(min, max, 4);
  return (
    <section className="literature-figure" aria-label="Two-period design figure">
      <div className="literature-figure-head"><strong>Two-period comparison</strong><span>group means in the balanced store sample</span></div>
      <SeriesLegend items={summary.groups.map((group, index) => ({ id: group.id, label: `${group.label} (n=${group.sampleSize})`, index }))} />
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${summary.outcomeLabel} before and after by group`}>
        {ticks.map((tick) => <g key={tick}><line className="literature-grid-line" x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} /><text className="literature-axis-text" x={plot.left - 8} y={y(tick) + 4} textAnchor="end">{tick.toFixed(0)}</text></g>)}
        {summary.groups.map((group, index) => <g key={group.id} className={`literature-period-series series-${index}`}>
          <CurveMarks values={group.means.map((y, i) => ({ x: xs[i as 0 | 1], y }))} x={v => v} y={y} color={subgroupColor(index, summary.groups.length)} />
          {group.means.map((value, period) => <circle key={period} cx={xs[period as 0 | 1]} cy={y(value)} r={5} style={{ fill: subgroupColor(index, summary.groups.length) }} />)}
        </g>)}
        {summary.periods.map((period, index) => <text className="literature-axis-text" key={period} x={xs[index as 0 | 1]} y={plot.bottom + 19} textAnchor="middle">{period}</text>)}
        <text className="literature-axis-title" x={14} y={(plot.top + plot.bottom) / 2} transform={`rotate(-90 14 ${(plot.top + plot.bottom) / 2})`} textAnchor="middle">{summary.unit}</text>
      </svg>
      <p className="literature-chart-callout"><strong>{summary.contrastLabel}: {formatSigned(summary.contrast, 2)} {summary.unit}.</strong> Two waves display the contrast; they cannot verify parallel untreated trends.</p>
    </section>
  );
}

export function ArmOutcomeChart(props: { summary: Extract<LiteratureDesignSummary, { kind: "arm_outcomes" }> }) {
  const { summary } = props;
  const width = 560;
  const height = 236;
  const frame = chartFrame({ width, height, pad: 28, y: { size: 74 }, right: { size: 68 }, x: { size: 68 } });
  const plot = { left: frame.plot.x, right: frame.plot.right, top: frame.plot.y, bottom: frame.plot.bottom };
  const values = summary.comparisons.flatMap((comparison) => comparison.values);
  const probability = summary.unit === "probability";
  const [min, max] = probability ? paddedDomain(Math.min(...values), Math.max(...values), { pad: 0.3 }) : paddedDomain(Math.min(...values), Math.max(...values), { pad: 0.2 });
  const y = (value: number) => plot.bottom - ((value - min) / Math.max(max - min, 1e-9)) * (plot.bottom - plot.top);
  const xs: [number, number] = [plot.left + 90, plot.right - 90];
  const ticks = niceTicks(min, max, 4);
  return (
    <section className="literature-figure" aria-label="Arm outcome figure">
      <div className="literature-figure-head"><strong>{summary.outcomeLabel}</strong><span>observed arms, with published matching where available</span></div>
      <SeriesLegend items={summary.comparisons.map((comparison, index) => ({ id: comparison.id, label: `${comparison.label} (n=${comparison.sampleSize.toLocaleString()})`, index }))} />
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${summary.outcomeLabel} by treatment arm`}>
        {ticks.map((tick) => <g key={tick}><line className="literature-grid-line" x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} /><text className="literature-axis-text" x={plot.left - 8} y={y(tick) + 4} textAnchor="end">{probability ? `${Math.round(tick * 100)}%` : tick.toFixed(1)}</text></g>)}
        {summary.comparisons.map((comparison, index) => <g key={comparison.id} className={`literature-arm-series series-${index}`} style={{ fill: subgroupColor(index, summary.comparisons.length) }}>
          <CurveMarks values={comparison.values.map((y, i) => ({ x: xs[i as 0 | 1], y }))} x={v => v} y={y} color={subgroupColor(index, summary.comparisons.length)} />
          {comparison.values.map((value, arm) => comparison.origin === "computed"
            ? <circle key={arm} cx={xs[arm as 0 | 1]} cy={y(value)} r={5} style={{ fill: subgroupColor(index, summary.comparisons.length), stroke: subgroupColor(index, summary.comparisons.length) }} />
            : <rect key={arm} style={{ fill: subgroupColor(index, summary.comparisons.length), stroke: subgroupColor(index, summary.comparisons.length) }} x={xs[arm as 0 | 1] - 4.5} y={y(value) - 4.5} width={9} height={9} transform={`rotate(45 ${xs[arm as 0 | 1]} ${y(value)})`} />)}
        </g>)}
        {summary.arms.map((arm, index) => <text className="literature-axis-text" key={arm} x={xs[index as 0 | 1]} y={plot.bottom + 20} textAnchor="middle">{arm}</text>)}
      </svg>
    </section>
  );
}

function SeriesLegend(props: { items: Array<{ id: string; label: string; index: number }> }) {
  return <PlotLegend series={props.items.map(item => ({ ...item, source: "estimate", color: subgroupColor(item.index, props.items.length) }))} />;
}

function estimateInterval(estimate: AnalysisEstimate): [number, number] | null {
  const uncertainty = estimate.uncertainty;
  if (uncertainty?.confidenceInterval) return uncertainty.confidenceInterval;
  if (estimate.estimate !== null && uncertainty?.standardError !== undefined && Number.isFinite(uncertainty.standardError)) {
    return [estimate.estimate - 1.96 * uncertainty.standardError, estimate.estimate + 1.96 * uncertainty.standardError];
  }
  return null;
}

function humanScale(scale: AnalysisEstimate["scale"]): string {
  return ({
    mean_difference: "Mean difference",
    risk_difference: "Risk difference",
    odds_ratio: "Odds ratio",
    difference_in_differences: "Difference in differences",
    exact_p_value: "Exact p-value"
  })[scale];
}

function formatAxisValue(value: number, scale: AnalysisEstimate["scale"]): string {
  if (scale === "risk_difference") return `${Math.round(value * 100)} pp`;
  if (scale === "odds_ratio") return value.toFixed(value < 2 ? 2 : 1);
  return Math.abs(value) >= 100 ? Math.round(value).toLocaleString() : value.toFixed(1);
}

function formatSigned(value: number, digits: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
}
