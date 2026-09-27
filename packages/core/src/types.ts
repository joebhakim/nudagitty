import type { CovariateDataset } from "./data/dataset";

export type GraphKind = "dag" | "digraph" | "mag" | "pdag" | "pag" | "graph";

export type EdgeKind =
  | "directed"
  | "bidirected"
  | "undirected"
  | "partialDirected"
  | "partialUndirected"
  | "unspecified";

export type ViewMode = "normal" | "moral" | "correlation" | "equivalence";

export type EffectKind = "total" | "direct" | "causalOdds" | "instrument";

export interface Point {
  x: number;
  y: number;
}

export interface NodeRoleFlags {
  exposure: boolean;
  outcome: boolean;
  adjusted: boolean;
  selected: boolean;
  latent: boolean;
  // An instrument: a cause of the exposure with no other path to the outcome (exclusion) and no shared
  // cause with it (independence). Lets the IV / 2SLS estimator recover the effect under unmeasured
  // confounding. Assigned explicitly by the user; candidate instruments are flagged structurally.
  instrument: boolean;
}

export type VariableValueType =
  | "continuous"
  | "binary"
  | "categorical"
  | "ordinal"
  | "count"
  | "positive"
  // Semicontinuous / two-part (Cragg): a point mass at 0 (the extensive margin, "did Y happen at
  // all") times a strictly-positive amount (the intensive margin, "how much given it happened").
  // The natural family for zero-inflated earnings — one part decides participation, the other the
  // positive amount. See `NodeMechanism.gate` for the extensive-margin model.
  | "semicontinuous"
  | "proportion"
  | "time_to_event"
  | "vector"
  | "time_series"
  | "text"
  | "embedding"
  | "distributional";

export type MeasurementModelKind =
  | "observed"
  | "noisy_proxy"
  | "latent_construct"
  | "censored"
  | "rounded"
  | "missing_prone";

export type SimulationDisplayMode =
  | "single_draw"
  | "expected_value"
  | "population_mean"
  | "uncertainty_band"
  | "causal_contrast";

export type AdjustmentMethodKind =
  | "none"
  | "bins"
  | "stabilized_ipw"
  | "propensity_score_todo";

export interface VariableMeasurementModel {
  kind: MeasurementModelKind;
  errorSd: number;
  missingRate: number;
  lowerLimit: number | null;
  upperLimit: number | null;
}

export interface VariableSimulationView {
  mode: SimulationDisplayMode;
  sampleSize: number;
}

export interface VariableAdjustmentModel {
  method: AdjustmentMethodKind;
  cutpoints: number[];
  // true  -> adjust: stratify on every level and standardize back to the population
  // false -> condition: stratify on every level and show each stratum, without combining
  standardize: boolean;
}

// Canonical description of a node's response support (its "family"). This is the
// intended single source of truth for a node's type; `VariableModel.valueType` is
// kept as a synced, derived mirror of `responseFamily.kind` (see normalizeVariableModel,
// which enforces `valueType === responseFamily.kind`). Level labels live in
// `VariableModel.categories`; `levels` records K for nominal/ordinal supports.
export interface ResponseFamily {
  kind: VariableValueType; // the family / support
  levels: number; // K for nominal/ordinal (0 otherwise); labels live in variable.categories
  thresholds: number[]; // ordinal cutpoints (empty otherwise)
}

export interface VariableModel {
  description: string;
  responseFamily: ResponseFamily;
  // Derived mirror of `responseFamily.kind`; normalize keeps the two in lockstep.
  valueType: VariableValueType;
  unit: string;
  categories: string[];
  measurement: VariableMeasurementModel;
  simulation: VariableSimulationView;
  adjustment: VariableAdjustmentModel;
  tags: string[];
}

export type LongitudinalVariableRole =
  | "baseline"
  | "treatment"
  | "time_varying_confounder"
  | "outcome"
  | "censoring"
  | "selection"
  | "competing_event"
  | "latent"
  | "mediator"
  | "other";

export interface LongitudinalTimePoint {
  id: string;
  label: string;
  order: number;
}

export interface LongitudinalVariableMetadata {
  series: string;
  time: string | null;
  role: LongitudinalVariableRole;
}

export type TreatmentStrategyKind = "static" | "dynamic" | "stochastic";

export type TreatmentStrategyRuleOperator = "eq" | "neq" | "lt" | "lte" | "gt" | "gte";

export interface TreatmentStrategyAssignment {
  variable: string;
  value: number;
}

export interface TreatmentStrategyRule {
  variable: string;
  value: number;
  conditionVariable: string;
  operator: TreatmentStrategyRuleOperator;
  conditionValue: number;
  otherwise: number;
}

export interface TreatmentStrategy {
  id: string;
  label: string;
  description: string;
  kind: TreatmentStrategyKind;
  assignments: TreatmentStrategyAssignment[];
  rules: TreatmentStrategyRule[];
}

export type LongitudinalEstimandType =
  | "risk_difference"
  | "mean_difference"
  | "risk_ratio"
  | "hazard_ratio"
  | "survival_difference";

export interface LongitudinalEstimand {
  id: string;
  label: string;
  type: LongitudinalEstimandType;
  outcome: string;
  strategies: string[];
  population: string;
  horizon: string;
}

export interface CensoringSpec {
  id: string;
  variable: string;
  time: string | null;
  description: string;
}

export interface SurvivalOutputSpec {
  id: string;
  label: string;
  timeVariable: string | null;
  eventVariable: string;
  eventVariables: string[];
  censoringVariable: string | null;
  censoringVariables: string[];
  timeScale: string;
}

export interface SourceCitation {
  id: string;
  label: string;
  authors: string;
  title: string;
  year: string;
  url: string;
  chapter: string;
  section: string;
  reference: string;
  note: string;
}

/** Scientific basis for an arrow. This is independent of how its numerical coefficient was obtained. */
export interface CausalEdgeAssertion {
  origin: "source_supported" | "analyst_authored" | "user_authored" | "legacy_unspecified";
  support: "explicit" | "interpretive" | "none";
  certainty: "asserted" | "timing_uncertain";
  sourceIds: string[];
  note?: string;
}

export interface CausalQuestionScope {
  treatments: string[];
  outcomes: string[];
}

export interface CausalModelMetadata {
  /** Partial is the honest default. Working-complete is an adopted assumption, never inferred from density. */
  status: "partial" | "working_complete";
  completeFor: CausalQuestionScope[];
  edgeAssertions: Record<string, CausalEdgeAssertion>;
}

export interface LongitudinalMetadata {
  timePoints: LongitudinalTimePoint[];
  variables: Record<string, LongitudinalVariableMetadata>;
  treatmentStrategies: TreatmentStrategy[];
  estimands: LongitudinalEstimand[];
  censoring: CensoringSpec[];
  survivalOutputs: SurvivalOutputSpec[];
}

export interface GraphDocumentMetadata {
  longitudinal: LongitudinalMetadata;
  sources: SourceCitation[];
  // Provenance keys — `e:<edgeId>` (edge coef), `ni:<nodeId>` (intercept), `nn:<nodeId>` (noise sd).
  // `pins` = numbers FITTED to data (live — recomputed on every commit). `authored` = numbers the user
  // explicitly SET. An edge into a DATA node that's in neither is "NOT LEARNED" (structural only). A data
  // node READS its column while all its equation numbers are not-learned; it GENERATES once any is
  // fitted/authored. Both absent/empty ⇒ every existing model (nodes generate, edges authored by default).
  pins: string[];
  authored: string[];
  causal: CausalModelMetadata;
  // The causal effect the DGP IMPOSES by construction. This is the AUTHORED OBJECT — the coefficients that
  // realize it are DERIVED from it on every reconcile (see solveImposedEffect). Storing the coefficient
  // instead would be a latent lie: change the fit and the coefficient no longer produces `target`, but a
  // separate "imposed = $1,794" badge would still claim it does.
  imposedEffect?: ImposedEffect | null;
}

// An imposed causal effect: the ESTIMAND you author, not the coefficient that happens to encode it.
//
// For an ADDITIVE outcome the coefficient IS the ATE (do(1)−do(0) = β for every unit), so this is trivial.
// For a TWO-PART outcome it is not: treatment acts on TWO margins — the participation gate γ (log-odds) and
// the amount δ (log-dollars) — and neither is in dollars. "ATE = target" is ONE equation in TWO unknowns, so
// it defines a ONE-PARAMETER FAMILY of causal stories, all delivering the same dollar effect. `extensiveShare`
// picks which member of that family you mean: how much of the effect comes from MORE PEOPLE WORKING versus
// HIGHER PAY AMONG WORKERS. (It is clamped to what the data can actually deliver — see the feasibility wall
// in docs/plan-imposed-estimand.md.)
export interface ImposedEffect {
  target: number;            // the ATE, in the outcome's own units
  extensiveShare?: number;   // two-part only: fraction of the effect delivered via the gate (0..1)
  exposure?: string;         // defaults to the graph's exposure-role node
  outcome?: string;          // defaults to the graph's outcome-role node
}

export interface GraphNode {
  id: string;
  label: string;
  position: Point;
  roles: NodeRoleFlags;
  variable: VariableModel;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  control?: Point;
}

export interface GraphModel {
  kind: GraphKind;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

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

// --- Copula / vine dependence model (functions live in copulaVine.ts) ---
export type CopulaFamily = "independence" | "gaussian" | "frank" | "clayton" | "gumbel";
export type CopulaRotation = 0 | 90 | 180 | 270;
export interface PairCopula { family: CopulaFamily; tau: number; rotation?: CopulaRotation }
/** A scalar that is constant (by === null) or a moderation curve of a conditioning variable's value. */
export interface Moderation { by: number | null; constant: number; mechanism?: EdgeMechanism }
export interface CopulaComponent { family: CopulaFamily; rotation: CopulaRotation; tau: Moderation }
export interface MixtureEdge { components: CopulaComponent[]; weights: Moderation[] }
/** A block of DAG nodes whose (root) marginals are coupled by a D-vine of mixture edges. */
export interface CopulaBlock {
  id: string;
  nodes: string[];          // DAG node ids in the block (roots)
  order: number[];          // D-vine order: line position → index into `nodes`
  edges: MixtureEdge[][];   // [tree][edge], truncatable
  depth: number;
  /**
   * The JOINT SOURCE: a real, latent DAG node that is the parent of every member via a `copula_draw` edge.
   *
   * It exists so the graph TELLS THE TRUTH. A copula coupling IS a latent common cause — the engine has
   * always known that (a do() on a coupled node severs its coupling, "because the copula is a latent common
   * cause"), but the graph did not contain one, so `analysis.ts` could not see the backdoor paths it opened.
   *
   * Absent ⇒ a LEGACY block from a share link written before this existed. Those still simulate correctly;
   * they just remain invisible to identification. `withJointSource` upgrades them.
   */
  source?: string;
  /**
   * WHERE THE NUMBERS CAME FROM — orthogonal to which rung the block is on. A Gaussian vine can be a GUESS
   * (τ = 0.4, authored) or LEARNED (τ̂ from a dataset). The old cloud looked data-learned either way; this is
   * what lets the UI say which. Absent ⇒ authored (the safe default: never claim data you did not use).
   */
  provenance?: { kind: "authored" } | { kind: "fitted"; dataset: string };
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

export interface LegacyGraphDocument {
  schemaVersion: 2;
  id: string;
  title: string;
  graph: GraphModel;
  simulation: SimulationSpec;
  metadata: GraphDocumentMetadata;
  updatedAt: string;
}

export interface ParsedModel {
  document: LegacyGraphDocument;
  warnings: string[];
}

export interface ConditionalIndependence {
  left: string;
  right: string;
  given: string[];
}

export interface AdjustmentReport {
  valid: boolean;
  message: string;
  minimalSets: string[][];
}

export interface InstrumentReport {
  instruments: Array<{ instrument: string; conditionedOn: string[] }>;
  message: string;
}

// How a conditioned-on variable relates to the exposure -> outcome estimand.
//  - "backdoor": conditioning on it CLOSES an otherwise-open biasing path (a valid adjuster)
//  - "collider": conditioning on it OPENS a biasing path (a bad control)
//  - "neutral":  conditioning on it neither opens nor closes any exposure->outcome path
export type ConditionedClassification = "backdoor" | "neutral" | "collider";

// The estimand operation applied to a variable. See docs/causal-operations.md.
//  intervene = do(V=v); select = condition on one stratum (sample inclusion);
//  condition = stratify and show every stratum; adjust = stratify and standardize.
export type AnalysisOperation = "none" | "intervene" | "select" | "condition" | "adjust";

export interface ConditioningRole {
  node: string;
  operation: AnalysisOperation;
  classification: ConditionedClassification;
  opensBiasingPath: boolean;
  blocksBiasingPath: boolean;
}

/** Endpoints for one structural question. Arrays preserve set-valued queries for grouped exposures. */
export interface AnalysisQuery {
  exposures: string[];
  outcomes: string[];
}

export interface AnalysisReport {
  cycle: string[] | null;
  semiCycle: string[] | null;
  exposures: string[];
  outcomes: string[];
  adjusted: string[];
  selected: string[];
  latent: string[];
  covariateCount: number;
  causalPathCount: number;
  openBiasingPathCount: number;
  causalPaths: string[][];
  biasingPaths: string[][];
  conditioningRoles: ConditioningRole[];
  totalEffect: AdjustmentReport;
  directEffect: AdjustmentReport;
  causalOdds: AdjustmentReport;
  instruments: InstrumentReport;
  implications: ConditionalIndependence[];
}

export interface AtomicPairAnalysis {
  key: string;
  exposure: string;
  outcome: string;
  analysis: AnalysisReport;
}

/** The complete atomic Cartesian product implied by the graph's declared roles. */
export interface AtomicAnalysisQuestionSpace {
  exposures: string[];
  outcomes: string[];
  pairs: AtomicPairAnalysis[];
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
