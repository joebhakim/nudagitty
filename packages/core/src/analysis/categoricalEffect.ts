import type { OutcomeModelSpec } from "../fit/outcomeModel";
import { createDefaultOutcomeModelSpec, fitOutcomeModelSpec } from "../fit/outcomeModel";
import { normalizeVariableModel } from "../graph/index";
import { runSimulation } from "../simulation/index";
import { weightedMean } from "../stats/moments";
import type { GraphModel } from "../graph/types";
import type { SimulationResult, SimulationSpec } from "../simulation/types";

// ---------------------------------------------------------------------------
// Multi-arm causal-effect comparison for a CATEGORICAL (unordered) exposure.
//
// A categorical treatment has no dose axis, so the estimand is not a slope but a
// PER-LEVEL set E[Y | do(X = k)] for k = 0 … K−1, summarized as contrasts against a
// reference level. Three estimators, mirroring the binary/continuous panels:
//
//   crude          observed mean of Y within each level (biased by confounding)
//   g-computation  OLS of Y on one-hot(level) + covariates, covariate-standardized
//   oracle         re-simulate forcing X = k (the truth)
//
// (Multinomial-propensity IPW / AIPW are a follow-up — a categorical exposure at
// least now gets an adjusted per-level output instead of only the grouped scatter.)
// ---------------------------------------------------------------------------

export interface CategoricalLevelEstimate {
  level: number;
  label: string;
  n: number;
  /** Observed mean of Y at X = level. */
  crude: number;
  /** g-computation E[Y | do(X = level)]. */
  adjusted: number;
  /** Re-simulated truth E[Y | do(X = level)]. */
  oracle: number;
}

export interface CategoricalEffectComparison {
  benchmarkLabel?: string;
  xId: string;
  yId: string;
  reference: number;
  levels: CategoricalLevelEstimate[];
  covariates: string[];
  yUnit: string;
  outcomeModelSpec: OutcomeModelSpec;
  outcomeModelRefusal: string | null;
}

function orderedNumericOutcome(graph: GraphModel, id: string): boolean {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  if (!node) return false;
  const kind = normalizeVariableModel(node.variable).valueType;
  return kind === "continuous" || kind === "count" || kind === "ordinal" || kind === "positive" || kind === "proportion" || kind === "binary";
}

function adjustmentCovariates(graph: GraphModel, xId: string, yId: string): string[] {
  const eligible = (id: string): boolean => {
    if (id === xId || id === yId) return false;
    const node = graph.nodes.find((candidate) => candidate.id === id);
    return node !== undefined && !node.roles.latent;
  };
  const marked = graph.nodes.filter((node) => node.roles.adjusted && eligible(node.id)).map((node) => node.id);
  if (marked.length > 0) return marked;
  const parents = graph.edges
    .filter((edge) => edge.kind === "directed" && edge.target === xId)
    .map((edge) => edge.source);
  return [...new Set(parents)].filter(eligible);
}

/**
 * Per-level causal-effect comparison for a categorical exposure, or null when the
 * pairing is not a categorical exposure with an ordered-numeric outcome.
 */
export function analyzeCategoricalEffect(
  graph: GraphModel,
  spec: SimulationSpec,
  baseResult: SimulationResult,
  pair: { x: string; y: string },
  options: { outcomeModelSpec?: OutcomeModelSpec; oracleAt?: (level: number) => number } = {}
): CategoricalEffectComparison | null {
  const xNode = graph.nodes.find((node) => node.id === pair.x);
  const yNode = graph.nodes.find((node) => node.id === pair.y);
  if (!xNode || !yNode || !xNode.roles.exposure) return null;
  const xVar = normalizeVariableModel(xNode.variable);
  if (xVar.valueType !== "categorical") return null;
  if (!orderedNumericOutcome(graph, pair.y)) return null;

  const xSamples = baseResult.nodeStates[pair.x]?.empirical.samples ?? [];
  const ySamples = baseResult.nodeStates[pair.y]?.empirical.samples ?? [];
  const baseWeights = baseResult.nodeStates[pair.x]?.empirical.weights ?? [];
  const covariates = adjustmentCovariates(graph, pair.x, pair.y);

  const n0 = Math.min(xSamples.length, ySamples.length);
  const levelsSeen = new Set<number>();
  const xs: number[] = [];
  const ys: number[] = [];
  const cs: number[][] = [];
  const ws: number[] = [];
  for (let i = 0; i < n0; i += 1) {
    const x = xSamples[i]!;
    const y = ySamples[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const cov = covariates.map((id) => baseResult.nodeStates[id]?.empirical.samples[i] ?? NaN);
    if (cov.some((v) => !Number.isFinite(v))) continue;
    const level = Math.round(x);
    levelsSeen.add(level);
    xs.push(level); ys.push(y); cs.push(cov); ws.push(baseWeights[i] ?? 1);
  }
  const K = Math.max(2, Math.floor(xVar.responseFamily.levels) || xVar.categories.length || (Math.max(...levelsSeen) + 1));
  if (xs.length < 24 || levelsSeen.size < 2) return null;

  const rows = xs.map((x, index) => {
    const row: Record<string, number> = { [pair.x]: x, [pair.y]: ys[index]! };
    covariates.forEach((id, covariateIndex) => { row[id] = cs[index]![covariateIndex]!; });
    return row;
  });
  const outcomeModelSpec = options.outcomeModelSpec ?? createDefaultOutcomeModelSpec(graph, { exposure: pair.x, outcome: pair.y, covariates });
  const fit = fitOutcomeModelSpec({ result: baseResult, rows, weights: ws, sampleSize: rows.length }, outcomeModelSpec);

  const levels: CategoricalLevelEstimate[] = [];
  for (let k = 0; k < K; k += 1) {
    const rowsAtK = xs.map((level, i) => ({ level, y: ys[i]!, w: ws[i]! })).filter((row) => row.level === k);
    const wsum = rowsAtK.reduce((sum, row) => sum + row.w, 0);
    const crude = wsum > 0 ? rowsAtK.reduce((sum, row) => sum + row.w * row.y, 0) / wsum : NaN;
    const adjusted = fit.ok
      ? weightedMean(rows.map((row) => fit.model.predict(row, new Map([[pair.x, k]]))), ws, { missingWeight: 1, missingValue: NaN, denominatorFloor: 1e-9 })
      : Number.NaN;
    const oracleResult = options.oracleAt ? null : runSimulation(graph, { ...spec, overrides: { ...spec.overrides, [pair.x]: k }, selections: {} });
    const oracle = options.oracleAt ? options.oracleAt(k) : oracleResult?.nodeStates[pair.y]?.empirical.mean ?? NaN;
    levels.push({
      level: k,
      label: xVar.categories[k] ?? `level ${k}`,
      n: rowsAtK.length,
      crude,
      adjusted,
      oracle
    });
  }

  return {
    xId: pair.x,
    yId: pair.y,
    reference: 0,
    levels,
    covariates,
    yUnit: normalizeVariableModel(yNode.variable).unit,
    outcomeModelSpec,
    outcomeModelRefusal: fit.ok ? null : fit.reason
  };
}
