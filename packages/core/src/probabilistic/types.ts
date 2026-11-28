import type { CovariateDataset } from "../data/dataset";

/**
 * Backend-neutral compiler IR. GraphDocumentV3.statisticalModel is the canonical
 * authoring contract; this row-role view is also retained for standalone backend
 * adapters. A statistical dependency never creates a causal assertion.
 */
export interface ProbabilisticModel {
  schemaVersion: 1;
  id: string;
  title: string;
  description?: string;
  defaultDatasetId?: string;
  /** Row count for a pure generative model with no attached data plate. */
  defaultRows?: number;
  parameters: ParameterSpec[];
  variables: RandomVariableSpec[];
  causalAssertions?: CausalAssertion[];
  metadata?: Record<string, string | number | boolean>;
}

export type Expression =
  | { kind: "constant"; value: number }
  | { kind: "parameter"; parameterId: string; index?: Expression }
  | { kind: "variable"; variableId: string }
  | { kind: "indicator"; value: Expression; level: number }
  | { kind: "add" | "multiply"; values: Expression[] }
  | { kind: "subtract" | "divide" | "power"; left: Expression; right: Expression }
  | { kind: "negate" | "exp" | "log" | "log1p" | "sqrt" | "abs" | "sin" | "sigmoid" | "softplus"; value: Expression };

export type DistributionSpec =
  | { family: "normal"; location: Expression; scale: Expression }
  | { family: "student_t"; degreesOfFreedom: Expression; location: Expression; scale: Expression }
  | { family: "laplace"; location: Expression; scale: Expression }
  | { family: "uniform"; lower: Expression; upper: Expression }
  | { family: "lognormal"; logLocation: Expression; logScale: Expression }
  | { family: "gamma"; shape: Expression; rate: Expression }
  | { family: "exponential"; rate: Expression }
  | { family: "beta"; alpha: Expression; beta: Expression }
  | { family: "bernoulli"; probability: Expression }
  | { family: "poisson"; rate: Expression }
  | { family: "categorical"; probabilities: Expression[] }
  | { family: "mixture"; weights: Expression[]; components: DistributionSpec[] };

export type ParameterDomain =
  | { kind: "real" }
  | { kind: "positive"; lower?: number }
  | { kind: "unit_interval" }
  | { kind: "bounded"; lower: number; upper: number }
  | { kind: "ordered" }
  | { kind: "simplex" };

export interface ParameterPrior {
  distribution: DistributionSpec;
  /** A scalar prior targets one value; iid applies the same prior to every element. */
  application?: "scalar" | "iid";
}

export interface ParameterSpec {
  id: string;
  label?: string;
  domain: ParameterDomain;
  /** Number of constrained values. Omit for a scalar parameter. */
  size?: number;
  initial?: number | number[];
  fixed?: number | number[];
  prior?: ParameterPrior;
  description?: string;
}

export interface ObservationBinding {
  datasetId: string;
  column: string;
}

export interface RandomVariableSpec {
  id: string;
  label?: string;
  /**
   * input: conditioned-on data with no probability factor
   * observed: a data column with a likelihood factor
   * generated: an unobserved variable available to forward/predictive simulation
   * latent: reserved for backends which explicitly advertise latent-state support
   */
  role: "input" | "observed" | "generated" | "latent";
  observation?: ObservationBinding;
  distribution?: DistributionSpec;
  /** Statistical parents, used for graph display and checked against expression references. */
  conditionalOn?: string[];
  description?: string;
}

export interface CausalAssertion {
  id: string;
  cause: string;
  effect: string;
  status: "asserted" | "assumed" | "rejected";
  /** What justifies treating the statistical dependency as intervention-stable. */
  justification?: string;
}

export type ModelData = Record<string, CovariateDataset>;

export interface ModelIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  path?: string;
}

export interface InferencePlan {
  id: string;
  method: "mle" | "map" | "metropolis";
  seed: number;
  optimization?: {
    maxIterations?: number;
    tolerance?: number;
    starts?: number;
  };
  sampling?: {
    chains?: number;
    warmup?: number;
    draws?: number;
    thin?: number;
    stepScale?: number;
  };
  predictive?: {
    variableIds: string[];
    draws?: number;
  };
  /** Row-latent trajectories are potentially large; summaries are the default retained artifact. */
  latentRetention?: "summaries" | "all";
}

export interface InferenceSelectionSnapshot {
  factorIds: string[];
  nodeIds: string[];
  parameterIds: string[];
  attachmentIds: string[];
  includedRows: number;
  excludedRows: number;
}

export interface ParameterEstimate {
  parameterId: string;
  index: number;
  label: string;
  value: number;
  standardDeviation?: number;
  median?: number;
  lower90?: number;
  upper90?: number;
  effectiveSampleSize?: number;
  rHat?: number;
}

export interface ParameterDraw {
  chain: number;
  iteration: number;
  /** Constrained parameter values keyed by parameter id. */
  values: Record<string, number[]>;
}

export interface LatentEstimate {
  variableId: string;
  row: number;
  mean: number;
  standardDeviation: number;
  lower90: number;
  upper90: number;
}

export interface InferenceDiagnostics {
  converged: boolean;
  iterations: number;
  objective?: number;
  acceptanceRate?: number;
  warnings: string[];
}

export interface InferenceRun {
  schemaVersion: 1;
  id: string;
  planId: string;
  modelId: string;
  modelFingerprint: string;
  dataFingerprint: string;
  createdAt: string;
  completedAt: string;
  status: "completed" | "failed";
  method: InferencePlan["method"];
  selection?: InferenceSelectionSnapshot;
  compatibilitySignature?: string;
  estimates: ParameterEstimate[];
  point: Record<string, number[]>;
  draws: ParameterDraw[];
  latentSummaries?: LatentEstimate[];
  diagnostics: InferenceDiagnostics;
  error?: string;
}

export interface InferenceRunArtifact {
  schemaVersion: 1;
  hash: string;
  run: InferenceRun;
  /** Full latent trajectories are absent unless the run explicitly requested them. */
  latentTrajectories?: Record<string, number[][]>;
}

export interface PredictiveSeries {
  variableId: string;
  observed: number[];
  replicated: number[][];
  observedMean?: number;
  replicatedMeans: number[];
}

export interface PredictiveResult {
  runId: string;
  seed: number;
  kind: "plug_in_predictive" | "posterior_predictive";
  series: PredictiveSeries[];
}

export interface InferenceRequest {
  model: ProbabilisticModel;
  data: ModelData;
  plan: InferencePlan;
  selection?: InferenceSelectionSnapshot;
  compatibilitySignature?: string;
}

export interface InferenceResponse {
  run: InferenceRun;
  predictive?: PredictiveResult;
  latentTrajectories?: Record<string, number[][]>;
}
