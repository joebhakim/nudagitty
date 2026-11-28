import type { PredictiveSeries } from "@nudagitty/core";
import { memo } from "react";
import { DistributionChart } from "../../shared/charts/DistributionChart";
import { PlotLegend } from "../../shared/charts/PlotMarks";
import { distributionBins, finiteDomain } from "../../shared/charts/plotData";

export const PredictiveHistogram = memo(function PredictiveHistogram({ series }: { series: PredictiveSeries }) {
  const observed = series.observed.filter(Number.isFinite);
  const replicated = series.replicated.flat().filter(Number.isFinite);
  if (!observed.length || !replicated.length) return <p className="modeling-empty">No comparable values were generated.</p>;
  const all = [...observed, ...replicated];
  const range = finiteDomain(all, [-1, 1], 0);
  const discrete = all.every(Number.isInteger) && range[1] - range[0] <= 12;
  const domain: [number, number] = discrete ? [Math.floor(range[0]) - .5, Math.ceil(range[1]) + .5] : range;
  const unit = discrete ? "probability" : "density";
  const bins = discrete ? Math.round(domain[1] - domain[0]) : 24;
  const plots = [
    { id: "observed", label: "Observed", source: "observations" as const, values: distributionBins(observed, domain, unit, undefined, bins), counts: { supplied: series.observed.length, finite: observed.length } },
    { id: "replicated", label: "Model draws", source: "prediction" as const, values: distributionBins(replicated, domain, unit, undefined, bins), counts: { supplied: series.replicated.reduce((n, r) => n + r.length, 0), finite: replicated.length } }
  ];
  return <figure className="predictive-chart">
    <DistributionChart series={plots} xLabel={series.variableId} unit={unit} width={620} height={210} ariaLabel={`Observed and replicated distributions for ${series.variableId}`} />
    <PlotLegend series={plots} />
  </figure>;
});
