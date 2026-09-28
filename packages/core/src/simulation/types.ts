import type { CovariateDataset } from "../data/dataset";
import type { CopulaBlock } from "../stats/copula/types";

export type NodeDistribution =
  | { kind: "constant"; value: number }
  | { kind: "normal"; mean: number; sd: number }
  | { kind: "lognormal"; meanLog: number; sdLog: number }
  | { kind: "uniform"; min: number; max: number }
  | { kind: "bernoulli"; p: number }
  | { kind: "poisson"; lambda: number }
  | { kind: "beta"; alpha: number; beta: number }
  | { kind: "laplace"; mean: number; scale: number }
  | { kind: "student_t"; mean: number; scale: number; df: number }
  | { kind: "gamma"; shape: number; scale: number }
  | { kind: "exponential"; rate: number }
  // k unordered/ordinal levels; the sampled value is the level index 0..k-1, drawn ∝ weights.
  | { kind: "categorical"; weights: number[] };

export type NodeCombinerKind =
  | "additive"
  | "bounded_logistic"
  | "positive_softplus"
  | "bernoulli_logit"
  | "poisson_log"
  | "gamma_log"
  | "noisy_or"
  // Gaussian-copula marginal transform: treats the node's linear predictor η (built from
  // latent-Gaussian source parents + noise, so η ~ N(0,1)) as a copula coordinate and maps it
  // to the node's target marginal via L = F⁻¹(Φ(η)), where F = the node's `distribution`.
  // Used to give covariates a specified correlation while hitting exact marginals (NORTA).
  | "copula_marginal";

export type NodeInteraction =
  | { id: string; kind: "product"; left: string; right: string; coefficient: number }
  | { id: string; kind: "smooth_gated"; source: string; gate: string; coefficient: number; threshold: number; steepness: number };

// The extensive-margin (participation) model of a two-part `semicontinuous` node: its own
// logistic linear predictor, P(Y>0) = σ(intercept + Σ coefficients[parent]·parent). Kept separate
// from the node's edge coefficients (which carry the intensive/amount model), so the two margins
// are fit and interpreted independently — Cragg's whole point.
export interface NodeGate {
  intercept: number;
  coefficients: Record<string, number>; // keyed by source node id
}

export type PositiveAmountLaw =
  | { kind: "lognormal"; logSd: number }
  | { kind: "gamma_softplus"; shape: number; multiplierScale: number };

/**
 * Canonical stochastic response for an equation node. The linear predictor η is always
 * `intercept + edge contributions + interactions`; an empty parent set is not a different model.
 */
export type NodeResponseLaw =
  | { kind: "deterministic" }
  | { kind: "normal"; sd: number }
  | { kind: "student_t"; scale: number; df: number }
  | { kind: "laplace"; scale: number }
  | { kind: "uniform"; halfWidth: number }
  | { kind: "lognormal"; logSd: number }
  | { kind: "gamma"; shape: number }
  | { kind: "exponential" }
  | { kind: "softplus_normal"; latentSd: number }
  | { kind: "bernoulli"; probability: "logit" | "noisy_or" }
  | { kind: "poisson" }
  | { kind: "beta"; precision: number }
  | { kind: "logistic_normal"; latentSd: number }
  | { kind: "ordinal_logit"; thresholds: number[] }
  | { kind: "categorical_softmax"; baselines: number[] }
  | { kind: "two_part"; gate: NodeGate; amount: PositiveAmountLaw }
  | { kind: "copula_marginal"; marginal: NodeDistribution };

export interface NodeMechanism {
  /** Canonical in schema v4; absent only while decoding schema-v2/v3 documents. */
  response?: NodeResponseLaw;
  /** @deprecated Schema-v2/v3 compatibility input. */
  distribution: NodeDistribution;
  intercept: number;
  /** @deprecated Schema-v2/v3 compatibility input. */
  noise: NodeDistribution;
  /** @deprecated Schema-v2/v3 compatibility input. */
  combiner: NodeCombinerKind;
  interactions: NodeInteraction[];
  // Two-part gate. Present only on `semicontinuous` nodes; absent/undefined ⇒ single-part (the
  // node's ordinary behavior, byte-identical to before this field existed).
  gate?: NodeGate | null;
}

export type EdgeMechanismKind =
  | "linear"
  | "absorbing"
  | "threshold"
  | "smooth_threshold"
  | "saturating"
  | "quadratic"
  | "piecewise_linear"
  | "hill_emax"
  | "log_linear"
  | "power_law"
  | "monotone_spline"
  // Plasmode: the parent is a shared row-index source; this edge returns the embedded dataset's
  // value at dataTable[floor(parent)][dataColumn]. All covariates reading the same row reproduce
  // the real joint dependence exactly. See `dataset` / `dataColumn` below.
  | "table_lookup"
  // COPULA: the parent is the block's JOINT SOURCE — the latent common cause the coupled variables share.
  // Structurally it is an ordinary directed edge, which is the whole point: the IDENTIFICATION layer can see
  // it, so a copula finally opens the backdoor paths it has always actually opened. Generatively it
  // contributes NOTHING — the vine draws the whole block as a unit, exactly as a table_lookup node IS its
  // data cell. The edge is the STRUCTURE; the vine in `simulation.copulaBlocks` is the PARAMETER.
  //
  // Without this, a copula was form without structure: it created real confounding that analysis.ts could
  // not see. Measured on X1→T, X2→Y, T→Y with a coupling on (X1,X2): the DAG reported an EMPTY adjustment
  // set and AIPW returned +3.35 against a truth of +1.00.
  | "copula_draw";

export interface PiecewisePoint {
  x: number;
  y: number;
}

export interface EdgeMechanism {
  kind: EdgeMechanismKind;
  coefficient: number;
  enabled: boolean;
  threshold: number;
  low: number;
  high: number;
  scale: number;
  steepness: number;
  midpoint: number;
  beta1: number;
  beta2: number;
  baseline: number;
  maxEffect: number;
  ec50: number;
  exponent: number;
  offset: number;
  points: PiecewisePoint[];
  // For kind === "table_lookup": which embedded dataset and which column to read.
  dataset?: string;
  dataColumn?: number;
}

export interface SimulationSpec {
  seed: number;
  nodes: Record<string, NodeMechanism>;
  edges: Record<string, EdgeMechanism>;
  overrides: Record<string, number>;
  selections: Record<string, SimulationSelectionCondition>;
  /** Optional copula blocks coupling root-covariate marginals; absent/empty ⇒ independent draws. */
  copulaBlocks?: CopulaBlock[];
  /** Imported/session datasets carried WITH the spec so `table_lookup` resolves them across threads
   * (the sim runs in a worker with its own module instance — a global registry wouldn't reach it). */
  datasets?: Record<string, CovariateDataset>;
}

export type SimulationSelectionOperator = "at_least" | "at_most" | "between" | "one_of";

export type SimulationInferenceMode = "auto" | "analytic" | "rejection" | "importance";

export type SimulationSamplingMode = SimulationInferenceMode;

export interface SimulationSelectionCondition {
  operator: SimulationSelectionOperator;
  value: number;
  upper: number | null;
  // Optional node-id references that override the literal `value` / `upper` per draw.
  // When set, the bound is read from the current draw's value of that node, enabling
  // conditions like `Practice >= population_mean_Practice`. Forces rejection sampling.
  valueRef: string | null;
  upperRef: string | null;
  values?: number[] | null;
  sampling: SimulationSamplingMode;
}

export type SimulatedAnalyticDensity =
  | { kind: "truncated_normal"; mean: number; sd: number; lower: number | null; upper: number | null }
  | { kind: "bernoulli"; p: number };

export interface SimulatedAnalyticDistribution {
  distribution: NodeDistribution;
  mean: number | null;
  variance: number | null;
  note: string;
  density?: SimulatedAnalyticDensity;
}

export interface SimulatedEmpiricalDistribution {
  samples: number[];
  weights: number[];
  mean: number | null;
  variance: number | null;
  min: number | null;
  max: number | null;
  effectiveSampleSize: number | null;
}

export interface SimulatedNodeState {
  kind: "scalar" | "distribution";
  value: number;
  observed: number | null;
  analytic: SimulatedAnalyticDistribution | null;
  empirical: SimulatedEmpiricalDistribution;
}

export interface SimulationConditioningSummary {
  totalSamples: number;
  acceptedSamples: number;
  activeConditions: string[];
  analytic: string | null;
  empiricalMethod: "forward" | "rejection" | "importance";
  requestedInference: SimulationInferenceMode;
  primaryMethod: "forward" | "analytic" | "rejection" | "importance";
  effectiveSampleSize: number | null;
}

export interface SimulationResult {
  seed: number;
  values: Record<string, number>;
  nodeStates: Record<string, SimulatedNodeState>;
  contributions: Record<string, number>;
  changedNodes: string[];
  diagnostics: string[];
  conditioning: SimulationConditioningSummary;
}
