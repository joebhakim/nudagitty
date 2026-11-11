import { chartFrame } from "../../../shared/charts/chartFrame";
import { IntervalMark } from "../../../shared/charts/PlotMarks";
import type { BasicComparisonLedgerRow } from "../types";
import { metricTone } from "../format";
import { formatPercentagePoints, formatSignedValue } from "../../../shared/formatting";

export function ComparisonLedgerPlot(props: { rows: BasicComparisonLedgerRow[] }) {
  const rows = props.rows.filter((row) => row.metric.numericValue !== null);
  if (rows.length < 2) return null;
  const width = 320;
  const rowGap = 24;
  const height = 42 + rows.length * rowGap;
  const frame = chartFrame({ width, height, pad: 17, y: { size: 104 }, right: { size: 24 }, x: { size: 18 } });
  const plot = { left: frame.plot.x, right: frame.margin.right, top: frame.plot.y };
  const values = rows.map((row) => row.metric.numericValue).filter((value): value is number => value !== null && value !== undefined && Number.isFinite(value));
  const maxAbs = Math.max(0.1, ...values.map((value) => Math.abs(value)));
  const domain = maxAbs * 1.18;
  const x = (value: number) => plot.left + ((value + domain) / (2 * domain)) * (width - plot.left - plot.right);
  const axisFormatter = rows.some((row) => row.metric.value.includes("pp")) ? formatPercentagePoints : formatSignedValue;
  return (
    <svg className="huh-shift-plot basic comparison-ledger-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Comparison states plotted on one axis">
      <line className="huh-shift-axis" x1={plot.left} y1={height - 18} x2={width - plot.right} y2={height - 18} />
      <line className="huh-shift-zero" x1={x(0)} y1="10" x2={x(0)} y2={height - 16} />
      <text className="huh-shift-axis-label" x={plot.left} y={height - 3}>{axisFormatter(-domain)}</text>
      <text className="huh-shift-axis-label end" x={width - plot.right} y={height - 3}>{axisFormatter(domain)}</text>
      {rows.map((row, index) => {
        const value = row.metric.numericValue ?? 0;
        const y = plot.top + index * rowGap;
        return (
          <g key={row.id}>
            <text className="huh-shift-row-label" x="8" y={y + 4}>{row.label}</text>
            <IntervalMark className={`huh-shift-dot ${row.status} ${metricTone(value)}`} horizontal center={x(value)} position={y} radius={5} />
            <text className="huh-shift-value" x={x(value) + (value < 0 ? 9 : -9)} textAnchor={value < 0 ? "start" : "end"} y={y + 4}>{row.metric.value}</text>
          </g>
        );
      })}
    </svg>
  );
}
