import { NODE_DISTRIBUTION_PLOT_X, NODE_DISTRIBUTION_PLOT_Y, NODE_DISTRIBUTION_PLOT_WIDTH as width, NODE_DISTRIBUTION_PLOT_HEIGHT as height } from "../canvas/constants";
import { marginalPlotData } from './fittedMarginals';
import type { FittedMarginal } from './fittedMarginals';

export function FittedMarginalMiniPlot({ marginal }: { marginal: FittedMarginal }) {
  const { bins, curve, peak } = marginalPlotData(marginal);
  const y = (density: number) => height - 2 - density / peak * (height - 5);
  const path = curve.map((density, i) => `${i ? 'L' : 'M'}${i / (curve.length - 1) * width},${y(density)}`).join(' ');
  return <g className="node-distribution-plot fitted-marginal-plot" transform={`translate(${NODE_DISTRIBUTION_PLOT_X} ${NODE_DISTRIBUTION_PLOT_Y})`} role="img" aria-label="Observed histogram and fitted marginal density">
    <title>{`Observed data: ${marginal.observed.length} finite values. Dashed line: fitted unconditional marginal density. Both layers use the same density scale; interventions and sample filters do not change this fit comparison.`}</title>
    <rect className="distribution-backdrop" x="-5" y="-5" width={width + 10} height={height + 10} rx="7"/>
    <rect className="distribution-frame" width={width} height={height} rx="4"/>
    {bins.map((density, i) => <rect key={i} className="distribution-observed" x={i * width / bins.length + 0.4} y={y(density)} width={width / bins.length - 0.8} height={height - 2 - y(density)}/>)}
    <path className="distribution-fitted-marginal" d={path} fill="none" stroke="#b45309" strokeWidth="1.7" strokeDasharray="4 2"/>
    <text x={width / 2} y={height + 14} textAnchor="middle" className="fitted-marginal-legend">{marginal.observed.length ? 'bars: observed' : 'observations unavailable'}</text>
    <text x={width / 2} y={height + 26} textAnchor="middle" className="fitted-marginal-legend">- - fitted marginal</text>
  </g>;
}
