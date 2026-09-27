import { activeDistributionSources, distributionData } from '@nudagitty/core';
import type { GraphDocumentV3 } from '@nudagitty/core';

export interface FittedMarginal {
  observed: number[];
  components: Array<{ weight: number; mean: number; variance: number }>;
}

export function fittedMarginals(document: GraphDocumentV3): Record<string, FittedMarginal> {
  const result: Record<string, FittedMarginal> = {};
  for (const source of activeDistributionSources(document)) {
    let rows: number[][] = [];
    try { rows = distributionData(document, source.datasetId, source.members.map(m => m.nodeId)).rows; } catch { /* The fitted curve remains available without raw data. */ }
    source.members.forEach((member, index) => {
      result[member.nodeId] = { observed: rows.map(row => row[index]!).filter(Number.isFinite),
        components: source.fit.components.map(c => ({ weight: c.weight, mean: c.mean[index]!, variance: c.covariance[index]![index]! })) };
    });
  }
  return result;
}

/** Both layers use probability density, with one shared vertical scale. */
export function marginalPlotData(marginal: FittedMarginal) {
  const bounds = marginal.components.flatMap(c => [c.mean - 4 * Math.sqrt(c.variance), c.mean + 4 * Math.sqrt(c.variance)]);
  let low = Math.min(...bounds), high = Math.max(...bounds);
  for (const x of marginal.observed) { low = Math.min(low, x); high = Math.max(high, x); }
  const binWidth = (high - low) / 20;
  const bins = Array<number>(20).fill(0);
  for (const x of marginal.observed) bins[Math.min(19, Math.max(0, Math.floor((x - low) / binWidth)))]! += 1 / (marginal.observed.length * binWidth);
  const density = (x: number) => marginal.components.reduce((total, c) => total + c.weight * Math.exp(-0.5 * (x - c.mean) ** 2 / c.variance) / Math.sqrt(2 * Math.PI * c.variance), 0);
  const curve = Array.from({length: 161}, (_, i) => density(low + (high - low) * i / 160));
  return { bins, curve, low, high, binWidth, peak: Math.max(...bins, ...curve) };
}
