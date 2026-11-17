import type { OutcomeBasisSpec, OutcomeModelSpec } from "../fit/outcomeModel";
import { basisLabel, createDefaultOutcomeModelSpec, fitOutcomeModelSpec } from "../fit/outcomeModel";
import { normalizeVariableModel } from "../graph/index";
import { runSimulation } from "../simulation/index";
import { quantileSorted } from "../stats/index";
import { solveNormalEquations } from "../stats/linalg";
import { weightedMean } from "../stats/moments";
import type { GraphModel } from "../graph/types";
import type { SimulationResult, SimulationSpec } from "../simulation/types";

// ---------------------------------------------------------------------------
// Family-general causal-effect comparison for a CONTINUOUS (ordered numeric)
// exposure — the dose-response analog of the binary g-methods panel.
//
// For a binary treatment the estimand is a two-arm contrast E[Y|do 1]−E[Y|do 0];
// for a continuous dose it is the whole function E[Y | do(X = x)]. Each estimator
// produces that function (a CURVE over a shared dose grid); the headline numbers
// are read off the curve at the p10 / p90 doses:
//
//   slope        = (Ŷ(p90) − Ŷ(p10)) / (p90 − p10)   — average causal effect per unit X
//   standardized = Ŷ(p90) − Ŷ(p10)                    — the effect over a realistic dose swing
//
// Unsupported weighting and augmentation slots report their reason instead of a fallback.

export type EffectMethodId = "crude" | "g-computation" | "gps-ipw" | "aipw" | "oracle";

/**
 * Provisional outcome-model choices for ordered exposures. These are intentionally
 * separate from OutcomeLearnerId while we test the continuous-dose interaction:
 * they describe the geometry of X in E[Y | X, L], not a second estimator.
 */
export interface EffectMethodEstimate {
  reason?: string;
  id: EffectMethodId;
  label: string;
  /** ΔŶ per unit of X, read at [p10, p90]. */
  slope: number;
  /** Ŷ(p90) − Ŷ(p10): the effect of a p10→p90 dose swing on the outcome scale. */
  standardized: number;
  /** The estimated E[Y|do(X=x)] over the shared grid, for the overlay. */
  curve: number[];
  /** Stabilized-weight effective sample size fraction (IPW/AIPW only), else null. */
  ess: number | null;
  /** Whether the estimator uses the covariates (crude = false). */
  adjusted: boolean;
}

// Generalized-propensity overlap: continuous-treatment positivity. The stabilized
// weights f(X)/f(X|C) blow up where a dose is implausible given the covariates, so
// weight concentration (low ESS, a big max weight) is the positivity strain signal.
export interface GpsOverlap {
  model: string;
  essFraction: number;
  maxWeight: number;
  /** Share of units whose stabilized weight stays within 20× the median (heavy-tail cue). */
  commonSupportShare: number;
  weights: number[];
}

export interface ContinuousEffectComparison {
  xId: string;
  yId: string;
  grid: number[];
  /** p10 / p90 doses the standardized contrast is read at. */
  loHiDose: [number, number];
  covariates: string[];
  methods: EffectMethodEstimate[];
  overlap: GpsOverlap | null;
  xUnit: string;
  yUnit: string;
  /** Canonical model shared with binary-treatment estimators and the UI. */
  outcomeModelSpec: OutcomeModelSpec;
  outcomeModelRefusal: string | null;
  shapeSensitivity: Array<{
    basis: OutcomeBasisSpec;
    slope: number | null;
    standardized: number | null;
    curve: number[] | null;
    refusal: string | null;
  }>;
}

export interface ContinuousEffectOptions {
  oracleAt?: (dose: number) => number;
  gridSize?: number;
  outcomeModelSpec?: OutcomeModelSpec;
}

function isContinuousExposureFamily(graph: GraphModel, id: string): boolean {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  if (!node) return false;
  const kind = normalizeVariableModel(node.variable).valueType;
  // Ordered numeric families ride the dose-response path; binary/categorical do not.
  return kind === "continuous" || kind === "count" || kind === "ordinal" || kind === "positive" || kind === "proportion";
}

// Observed (non-latent) backdoor covariates: the marked adjustment set, else the
// direct parents of the exposure. Never the exposure, outcome, or a latent.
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

function interpolateCurve(grid: number[], curve: number[], x: number): number {
  if (x <= grid[0]!) return curve[0]!;
  if (x >= grid[grid.length - 1]!) return curve[curve.length - 1]!;
  let k = 0;
  while (k < grid.length - 1 && grid[k + 1]! < x) k += 1;
  const t = (x - grid[k]!) / Math.max(1e-9, grid[k + 1]! - grid[k]!);
  return curve[k]! + t * (curve[k + 1]! - curve[k]!);
}

/**
 * Compute the continuous-exposure effect comparison for an exposure→outcome pair,
 * or null when the pairing is not a supported ordered-numeric exposure with an
 * ordered-numeric outcome. `baseResult` is the already-computed simulation for the
 * displayed cohort; only the oracle re-runs the engine.
 */
export function analyzeContinuousEffect(
  graph: GraphModel,
  spec: SimulationSpec,
  baseResult: SimulationResult,
  pair: { x: string; y: string },
  options: ContinuousEffectOptions = {}
): ContinuousEffectComparison | null {
  const xNode = graph.nodes.find((node) => node.id === pair.x);
  const yNode = graph.nodes.find((node) => node.id === pair.y);
  if (!xNode || !yNode || !xNode.roles.exposure) return null;
  if (!isContinuousExposureFamily(graph, pair.x) || !isContinuousExposureFamily(graph, pair.y)) return null;

  const xSamples = (baseResult.nodeStates[pair.x]?.empirical.samples ?? []);
  const ySamples = (baseResult.nodeStates[pair.y]?.empirical.samples ?? []);
  const baseWeights = baseResult.nodeStates[pair.x]?.empirical.weights ?? [];
  const covariates = adjustmentCovariates(graph, pair.x, pair.y);

  // Assemble the complete-case rows over the displayed cohort.
  const xs: number[] = [];
  const ys: number[] = [];
  const cs: number[][] = [];
  const ws: number[] = [];
  const n0 = Math.min(xSamples.length, ySamples.length);
  for (let i = 0; i < n0; i += 1) {
    const x = xSamples[i]!;
    const y = ySamples[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const cov = covariates.map((id) => baseResult.nodeStates[id]?.empirical.samples[i] ?? NaN);
    if (cov.some((v) => !Number.isFinite(v))) continue;
    xs.push(x); ys.push(y); cs.push(cov); ws.push(baseWeights[i] ?? 1);
  }
  if (xs.length < 24) return null;

  const sortedX = [...xs].sort((a, b) => a - b);
  const lo = quantileSorted(sortedX, 0.01);
  const hi = quantileSorted(sortedX, 0.99);
  const p10 = quantileSorted(sortedX, 0.1);
  const p90 = quantileSorted(sortedX, 0.9);
  if (!(hi > lo) || !(p90 > p10)) return null;
  const gridSize = Math.max(5, options.gridSize ?? 13);
  const grid = Array.from({ length: gridSize }, (_, i) => lo + ((hi - lo) * i) / (gridSize - 1));

  const meanX = weightedMean(xs, ws, { missingWeight: 1, missingValue: NaN, denominatorFloor: 1e-9 });
  const meanY = weightedMean(ys, ws, { missingWeight: 1, missingValue: NaN, denominatorFloor: 1e-9 });
  // A line from slope + a pinned anchor point (x0, y0): y = y0 + slope·(x − x0).
  const lineCurve = (slope: number, x0: number, y0: number): number[] => grid.map((x) => y0 + slope * (x - x0));
  const readContrast = (slope: number): { slope: number; standardized: number } => ({ slope, standardized: slope * (p90 - p10) });
  const readCurveContrast = (curve: number[]): { slope: number; standardized: number } => {
    const standardized = interpolateCurve(grid, curve, p90) - interpolateCurve(grid, curve, p10);
    return { slope: standardized / (p90 - p10), standardized };
  };

  const methods: EffectMethodEstimate[] = [];

  const cohortRows = xs.map((x, index) => {
    const row: Record<string, number> = { [pair.x]: x, [pair.y]: ys[index]! };
    covariates.forEach((id, covariateIndex) => { row[id] = cs[index]![covariateIndex]!; });
    return row;
  });
  const outcomeModelSpec = options.outcomeModelSpec ?? createDefaultOutcomeModelSpec(graph, {
    exposure: pair.x,
    outcome: pair.y,
    covariates
  });
  const fittedOutcome = fitOutcomeModelSpec({ result: baseResult, rows: cohortRows, weights: ws, sampleSize: cohortRows.length }, outcomeModelSpec);

  // --- crude: weighted OLS of Y on X ---
  const crude = solveNormalEquations(xs.map((x) => [1, x]), ys, ws, { ridge: 0 });
  const crudeSlope = crude ? crude[1]! : NaN;
  methods.push({ id: "crude", label: "crude (unadjusted)", ...(!crude ? { reason: "The unadjusted regression has a singular design." } : {}), ...readContrast(crudeSlope), curve: lineCurve(crudeSlope, meanX, meanY), ess: null, adjusted: false });

  // --- g-computation: selected E[Y|X,L], standardized over the observed L distribution ---
  const outcomeFit = fittedOutcome.ok ? fittedOutcome.model : null;
  const gcompCurve = outcomeFit
    ? grid.map((dose) => weightedMean(cohortRows.map((row) => outcomeFit.predict(row, new Map([[pair.x, dose]]))), ws, { missingWeight: 1, missingValue: NaN, denominatorFloor: 1e-9 }))
    : grid.map(() => Number.NaN);
  const exposureTerm = outcomeModelSpec.terms.find((term) => term.predictor.id === pair.x);
  methods.push({
    id: "g-computation",
    label: `g-computation (${exposureTerm ? basisLabel(exposureTerm.basis) : "outcome model"})`,
    ...readCurveContrast(gcompCurve),
    curve: gcompCurve,
    ess: null,
    adjusted: true
  });
  const sensitivityBases: OutcomeBasisSpec[] = [
    { kind: "linear" },
    { kind: "quadratic" },
    { kind: "restricted_cubic_spline", degreesOfFreedom: 4, knots: { kind: "quantiles", probabilities: [0.05, 0.275, 0.5, 0.725, 0.95] } }
  ];
  const shapeSensitivity = sensitivityBases.map((basis) => {
    const candidateSpec: OutcomeModelSpec = {
      ...outcomeModelSpec,
      terms: outcomeModelSpec.terms.map((term) => term.predictor.id === pair.x ? { ...term, basis } : term)
    };
    const candidate = exposureTerm?.basis.kind === basis.kind && outcomeFit
      ? { ok: true as const, model: outcomeFit }
      : fitOutcomeModelSpec({ result: baseResult, rows: cohortRows, weights: ws, sampleSize: cohortRows.length }, candidateSpec);
    if (!candidate.ok) return { basis, slope: null, standardized: null, curve: null, refusal: candidate.reason };
    const curve = grid.map((dose) => weightedMean(cohortRows.map((row) => candidate.model.predict(row, new Map([[pair.x, dose]]))), ws, { missingWeight: 1, missingValue: NaN, denominatorFloor: 1e-9 }));
    const contrast = readCurveContrast(curve);
    return { basis, ...contrast, curve, refusal: null };
  });

  // These former approximations changed the estimator (hidden Gaussian treatment fit,
  // p99 cap, and residual refit). Keep the slots explicit until validated implementations exist.
  const overlap: GpsOverlap | null = null;
  methods.push({ id: "gps-ipw", label: "GPS-IPW · not implemented", slope: NaN, standardized: NaN, curve: [], ess: null, adjusted: true,
    reason: "Continuous-treatment weighting from an explicitly specified density model is not implemented. The former hidden Gaussian fit and p99 clipping have been removed." });
  methods.push({ id: "aipw", label: "Continuous AIPW · not implemented", slope: NaN, standardized: NaN, curve: [], ess: null, adjusted: true,
    reason: "A validated doubly robust continuous-treatment estimator is not implemented. Weighted residual regression is not a general AIPW estimator." });

  // --- oracle: re-simulate forcing X = dose (pure interventional) ---
  const oracleCurve = grid.map((dose) => {
    if (options.oracleAt) return options.oracleAt(dose);
    const result = runSimulation(graph, { ...spec, overrides: { ...spec.overrides, [pair.x]: dose }, selections: {} });
    return result.nodeStates[pair.y]?.empirical.mean ?? NaN;
  });
  methods.push({ id: "oracle", label: "oracle E[Y | do(X)]", ...readCurveContrast(oracleCurve), curve: oracleCurve, ess: null, adjusted: true });

  return {
    xId: pair.x,
    yId: pair.y,
    grid,
    loHiDose: [p10, p90],
    covariates,
    methods,
    overlap,
    xUnit: normalizeVariableModel(xNode.variable).unit,
    yUnit: normalizeVariableModel(yNode.variable).unit,
    outcomeModelSpec,
    outcomeModelRefusal: fittedOutcome.ok ? null : fittedOutcome.reason,
    shapeSensitivity
  };
}
