import { histogram } from "@nudagitty/core";
import type { CategoryOutcomeSummary, ScatterPoint } from "./categoryOutcomePlotTypes";

/** Display metadata, not a request to fit or generate anything. */
export type PlotSource = "observations" | "simulation" | "prediction" | "estimate" | "reference";
export interface PlotSeries<T> {
  id: string;
  label: string;
  source: PlotSource;
  values: T[];
  unit?: string;
  counts?: { supplied: number; finite: number };
  color?: string;
}
export type XYValue = { x: number; y: number };
export type PlotBin = { low: number; high: number; value: number };
export type DistributionUnit = "density" | "probability" | "count";

/** Preserve original row identity and pairing, including across missing values. */
export function pairedPoints(rows: readonly (readonly number[])[], x: number, y: number, weights?: readonly number[]): ScatterPoint[] {
  return rows.flatMap((row, index) => Number.isFinite(row[x]) && Number.isFinite(row[y])
    ? [{ x: row[x]!, y: row[y]!, index, weight: weights?.[index] ?? 1 }] : []);
}

export function finiteDomain(values: Iterable<number>, fallback: [number, number] = [-1, 1], padding = .06): [number, number] {
  let low = Infinity, high = -Infinity;
  for (const value of values) if (Number.isFinite(value)) { low = Math.min(low, value); high = Math.max(high, value); }
  if (!Number.isFinite(low)) return fallback;
  const margin = (high - low || Math.max(1, Math.abs(low) * .1)) * padding;
  return low === high ? [low - (margin || .5), high + (margin || .5)] : [low - margin, high + margin];
}

/** Equal-width continuous bins; exact unit-width masses for discrete values. */
export function distributionBins(values: readonly number[], domain: [number, number], unit: DistributionUnit = "density", weights?: readonly number[], count = 24): PlotBin[] {
  const [low, high] = domain;
  const width = (high - low) / count;
  const finiteValues: number[] = [], finiteWeights: number[] = [];
  let total = 0;
  values.forEach((value, index) => {
    const weight = weights?.[index] ?? 1;
    if (!Number.isFinite(value) || !Number.isFinite(weight) || weight < 0) return;
    total += weight;
    if (value < low || value > high || width <= 0) return;
    finiteValues.push(value); finiteWeights.push(weight);
  });
  const divisor = unit === "count" ? 1 : total * (unit === "density" ? width : 1);
  return binsFromValues(histogram(finiteValues, domain, count, finiteWeights).map(value => divisor > 0 ? value / divisor : 0), domain);
}

export function binsFromValues(values: readonly number[], domain: [number, number]): PlotBin[] {
  const width = (domain[1] - domain[0]) / values.length;
  return values.map((value, i) => ({ low: domain[0] + i * width, high: domain[0] + (i + 1) * width, value }));
}

export function curveValues(grid: readonly number[], values: readonly number[]): XYValue[] {
  return grid.map((x, i) => ({ x, y: values[i] ?? NaN }));
}

export function adaptivePairKind(x: string, y: string): "binary" | "groups" | "risk" | "scatter" | "unavailable" {
  const categorical = (type: string) => type === "categorical" || type === "ordinal";
  if (categorical(y) || categorical(x) && y === "binary") return "unavailable";
  if (x === "binary" && y === "binary") return "binary";
  if (x === "binary" || categorical(x)) return "groups";
  if (y === "binary") return "risk";
  return "scatter";
}

/** Every facet uses the union of supplied rows and interval endpoints. */
export function sharedFacetYDomain(facets: Array<{ points: ScatterPoint[]; summaries: CategoryOutcomeSummary[] }>, binary: boolean): [number, number] {
  return finiteDomain(facets.flatMap(f => [...f.points.map(p => p.y), ...f.summaries.flatMap(s => [s.mean, s.lower, s.upper].filter((v): v is number => v !== null))]), binary ? [0, 1] : [-1, 1], .08);
}
