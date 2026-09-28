import { normalizeVariableModel } from "../graph/index";
import { runSimulation } from "../simulation/index";
import { quantileSorted } from "../stats/index";
import type { GraphModel } from "../graph/types";
import type { SimulationResult, SimulationSpec } from "../simulation/types";

// ---------------------------------------------------------------------------
// Continuous dose-response curves for the scatter overlay.
//
// When the exposure on the x-axis is a continuous node we intervene on, the
// causal estimand is not a two-arm contrast but the whole DOSE-RESPONSE
// FUNCTION E[Y | do(X = x)] over the dose axis. This module produces three
// curves sharing that axis:
//
//   observed  (gray)  — the crude E[Y | X = x] you naively read off the data
//   oracle    (ochre) — E[Y | do(X = x)], by re-simulating the DGP forcing X=x
//   adjusted  (blue)  — a from-data g-computation that adjusts for confounders
//
// The gap between observed and oracle is the confounding bias; a valid
// adjustment set pulls the blue curve onto the ochre one. The adjusted curve is
// supplied by the canonical effect analysis so this presentation layer never
// fits a second, potentially inconsistent outcome model.
// ---------------------------------------------------------------------------

export interface DoseResponseCurves {
  xId: string;
  yId: string;
  grid: number[];
  /** Crude linear fit E[Y|X=x] evaluated on the grid (gray). */
  observed: number[];
  /** Re-simulated truth E[Y|do(X=x)] (ochre). */
  oracle: number[];
  /** From-data regression-adjusted dose-response (blue), or null if no adjustment set. */
  adjusted: number[] | null;
  /** Lower / upper 95% band for the adjusted curve (sparse-dose regions widen). */
  adjustedLower: number[] | null;
  adjustedUpper: number[] | null;
  /** Adjustment set actually used (node ids). */
  covariates: string[];
}

export interface DoseResponseOptions {
  gridSize?: number;
  /** Already-standardized curve from the canonical continuous-effect analysis. */
  adjustedCurve?: { grid: number[]; values: number[] };
}

function interpolateCurve(grid: number[], values: number[], x: number): number {
  if (grid.length === 0 || values.length !== grid.length) return Number.NaN;
  if (x <= grid[0]!) return values[0]!;
  if (x >= grid[grid.length - 1]!) return values[values.length - 1]!;
  let upper = 1;
  while (upper < grid.length && grid[upper]! < x) upper += 1;
  const lower = upper - 1;
  const fraction = (x - grid[lower]!) / Math.max(1e-12, grid[upper]! - grid[lower]!);
  return values[lower]! + fraction * (values[upper]! - values[lower]!);
}

function isContinuous(graph: GraphModel, id: string): boolean {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  return node !== undefined && normalizeVariableModel(node.variable).valueType !== "binary";
}

// Observed (non-latent) nodes to adjust for: the user-marked adjustment set when
// present, otherwise the direct causes of the exposure (the backdoor parents in a
// canonical confounding triangle). Never the exposure, the outcome, or a latent.
function adjustmentCovariates(graph: GraphModel, xId: string, yId: string): string[] {
  const eligible = (id: string): boolean => {
    if (id === xId || id === yId) return false;
    const node = graph.nodes.find((candidate) => candidate.id === id);
    return node !== undefined && !node.roles.latent;
  };
  const marked = graph.nodes
    .filter((node) => node.roles.adjusted && eligible(node.id))
    .map((node) => node.id);
  if (marked.length > 0) return marked;
  const parents = graph.edges
    .filter((edge) => edge.kind === "directed" && edge.target === xId)
    .map((edge) => edge.source);
  return [...new Set(parents)].filter(eligible);
}

/**
 * Compute the three dose-response curves for a continuous-exposure scatter.
 * Returns null when the pairing is not a continuous exposure -> continuous
 * outcome (the caller then shows the ordinary crude scatter).
 *
 * `baseResult` is the already-computed simulation for the displayed pair (reused
 * for the cohort and the crude line); only the oracle curve re-runs the engine.
 */
export function computeDoseResponseCurves(
  graph: GraphModel,
  spec: SimulationSpec,
  baseResult: SimulationResult,
  pair: { x: string; y: string },
  options: DoseResponseOptions = {}
): DoseResponseCurves | null {
  const xNode = graph.nodes.find((node) => node.id === pair.x);
  const yNode = graph.nodes.find((node) => node.id === pair.y);
  if (!xNode || !yNode) return null;
  if (!xNode.roles.exposure) return null;
  if (!isContinuous(graph, pair.x) || !isContinuous(graph, pair.y)) return null;

  const xSamples = (baseResult.nodeStates[pair.x]?.empirical.samples ?? []).filter(Number.isFinite);
  if (xSamples.length < 16) return null;
  const sorted = [...xSamples].sort((a, b) => a - b);
  const lo = quantileSorted(sorted, 0.01);
  const hi = quantileSorted(sorted, 0.99);
  if (!(hi > lo)) return null;

  const gridSize = Math.max(5, options.gridSize ?? 13);
  const grid = Array.from({ length: gridSize }, (_, i) => lo + ((hi - lo) * i) / (gridSize - 1));

  // Crude observed line: weighted least-squares slope of Y on X over the cohort.
  const xWeights = baseResult.nodeStates[pair.x]?.empirical.weights ?? [];
  const ySamples = baseResult.nodeStates[pair.y]?.empirical.samples ?? [];
  let sumW = 0;
  let meanX = 0;
  let meanY = 0;
  const n = Math.min(xSamples.length, ySamples.length);
  for (let i = 0; i < n; i += 1) {
    const x = xSamples[i]!;
    const y = ySamples[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const w = xWeights[i] ?? 1;
    sumW += w;
    meanX += w * x;
    meanY += w * y;
  }
  meanX /= Math.max(1e-9, sumW);
  meanY /= Math.max(1e-9, sumW);
  let cov = 0;
  let varX = 0;
  for (let i = 0; i < n; i += 1) {
    const x = xSamples[i]!;
    const y = ySamples[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const w = xWeights[i] ?? 1;
    cov += w * (x - meanX) * (y - meanY);
    varX += w * (x - meanX) * (x - meanX);
  }
  const slope = varX <= Number.EPSILON ? 0 : cov / varX;
  const intercept = meanY - slope * meanX;
  const observed = grid.map((x) => intercept + slope * x);

  // Oracle: re-simulate forcing X to each grid dose (pure interventional — drop
  // any conditioning), read the outcome mean.
  const oracle = grid.map((dose) => {
    const result = runSimulation(graph, {
      ...spec,
      overrides: { ...spec.overrides, [pair.x]: dose },
      selections: {}
    });
    return result.nodeStates[pair.y]?.empirical.mean ?? NaN;
  });

  // Adjusted: from-data g-computation over the displayed cohort.
  const covariates = adjustmentCovariates(graph, pair.x, pair.y);
  let adjusted: number[] | null = null;
  let adjustedLower: number[] | null = null;
  let adjustedUpper: number[] | null = null;
  if (options.adjustedCurve && options.adjustedCurve.grid.length === options.adjustedCurve.values.length) {
    adjusted = grid.map((dose) => interpolateCurve(options.adjustedCurve!.grid, options.adjustedCurve!.values, dose));
  }

  return {
    xId: pair.x,
    yId: pair.y,
    grid,
    observed,
    oracle,
    adjusted,
    adjustedLower,
    adjustedUpper,
    covariates
  };
}
