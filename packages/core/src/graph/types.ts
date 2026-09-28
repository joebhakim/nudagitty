export type GraphKind = "dag" | "digraph" | "mag" | "pdag" | "pag" | "graph";

export type EdgeKind =
  | "directed"
  | "bidirected"
  | "undirected"
  | "partialDirected"
  | "partialUndirected"
  | "unspecified";

export type ViewMode = "normal" | "moral" | "correlation" | "equivalence";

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
