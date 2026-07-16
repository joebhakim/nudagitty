import type { CovariateDataset } from "../data/dataset";
import type {
  CopulaBlock,
  EdgeMechanism,
  GraphModel,
  LongitudinalMetadata,
  NodeMechanism,
  SimulationSelectionCondition,
  SourceCitation,
  VariableSimulationView
} from "../types";

/**
 * Internal schema-v3 model used while the public schema remains GraphDocument v2.
 *
 * The public document is still schema v2. Its one compatibility projection and the runtime attachment /
 * empirical-source queries use these intent types while persistence and public APIs await the v3 cutover.
 */

export type DatasetStorage = "builtin" | "carried" | "session";

export interface DatasetDescriptor {
  id: string;
  legacyName: string;
  storage: DatasetStorage;
  /** Null only when a v2 document names an asset that cannot be recovered during migration. */
  fingerprint: string | null;
  rowOrderFingerprint: string | null;
  columnFingerprints: Record<string, string>;
  data?: CovariateDataset;
}

export interface ColumnAttachment {
  id: string;
  nodeId: string;
  datasetId: string;
  column: string;
  /** Audit trail for v2 migration; this is not the attachment identity. */
  legacyLookupEdgeId?: string;
}

export type ColumnDerivation =
  | {
    id: string;
    kind: "point_mass_indicator";
    datasetId: string;
    sourceNodeId: string;
    sourceColumn: string;
    nodeId: string;
    outputColumn: string;
    at: number;
  }
  | {
    id: string;
    kind: "category_indicator";
    datasetId: string;
    sourceNodeId: string;
    sourceColumn: string;
    nodeId: string;
    outputColumn: string;
    level: number;
  };

export interface DataIntent {
  datasets: Record<string, DatasetDescriptor>;
  attachments: ColumnAttachment[];
  derivations: ColumnDerivation[];
}

export type NodeSource =
  | { kind: "equation" }
  | { kind: "empirical"; blockId: string }
  | { kind: "copula"; blockId: string };

export interface EmpiricalSourceBlock {
  id: string;
  datasetId: string;
  /** Digest of the member columns in row order; unrelated dataset columns do not invalidate the source. */
  sourceFingerprint: string | null;
  members: Array<{ nodeId: string; column: string; attachmentId: string }>;
  sampling: "joint_rows" | "independent_rows";
  sourceNodeId?: string;
}

/**
 * B2a retains normalized v2 forms as migration templates. They are intentionally not executable here;
 * later B2 steps will replace these templates with the resolved equation representation.
 */
export interface NodeEquationIntent {
  nodeId: string;
  migrationTemplate: NodeMechanism;
}

export interface EdgeEquationIntent {
  edgeId: string;
  migrationTemplate: EdgeMechanism;
}

export type NodeNoiseParameter =
  | "value"
  | "mean"
  | "sd"
  | "meanLog"
  | "sdLog"
  | "min"
  | "max"
  | "p"
  | "lambda"
  | "alpha"
  | "beta"
  | "scale"
  | "df"
  | "shape"
  | "rate";

export type ParameterRef =
  | { kind: "edge_coefficient"; edgeId: string }
  | { kind: "node_intercept"; nodeId: string }
  | { kind: "node_noise"; nodeId: string; parameter: NodeNoiseParameter }
  | { kind: "gate_intercept"; nodeId: string }
  | { kind: "gate_coefficient"; nodeId: string; sourceId: string }
  | { kind: "interaction_coefficient"; nodeId: string; interactionId: string };

export type ParameterAuthority =
  | { kind: "unset" }
  | { kind: "authored"; value: number }
  | { kind: "fitted"; fitId: string }
  | { kind: "derived"; constraintId: string };

export interface ParameterIntent {
  ref: ParameterRef;
  authority: ParameterAuthority;
}

export interface FitSpec {
  id: string;
  nodeId: string;
  datasetId: string;
  outcome: string;
  predictors: string[];
  parameters: ParameterRef[];
  family: string;
  policy: {
    intercept: boolean;
    noise: boolean;
    gate: boolean;
  };
}

export interface ImposedEffectConstraint {
  id: string;
  kind: "imposed_effect";
  exposure: string;
  outcome: string;
  target: number;
  extensiveShare?: number;
  /** Present when solving the estimand requires averaging over an observed covariate distribution. */
  datasetId?: string;
  parameters: ParameterRef[];
}

export type DgpConstraint = ImposedEffectConstraint;

export interface DgpIntent {
  nodeSources: Record<string, NodeSource>;
  nodeEquations: Record<string, NodeEquationIntent>;
  edgeEquations: Record<string, EdgeEquationIntent>;
  empiricalBlocks: Record<string, EmpiricalSourceBlock>;
  copulaBlocks: CopulaBlock[];
  parameters: ParameterIntent[];
  fits: FitSpec[];
  constraints: DgpConstraint[];
}

export interface ScenarioSpec {
  seed: number;
  overrides: Record<string, number>;
  selections: Record<string, SimulationSelectionCondition>;
  nodeViews: Record<string, VariableSimulationView>;
}

export type ResolutionStatus = "current" | "detached" | "stale" | "unresolved" | "failed";

export interface MaterializedParameter {
  ref: ParameterRef;
  value: number;
  dependencySignature: string;
}

export interface ResolutionUnitMaterialization {
  status: ResolutionStatus;
  dependencySignature: string;
  diagnostic?: string;
}

export interface ResolutionMaterialization {
  status: ResolutionStatus;
  parameters: MaterializedParameter[];
  fits: Record<string, ResolutionUnitMaterialization>;
  constraints: Record<string, ResolutionUnitMaterialization>;
}

export interface DocumentMetadataV3 {
  longitudinal: LongitudinalMetadata;
  sources: SourceCitation[];
}

export interface GraphDocumentV3 {
  schemaVersion: 3;
  id: string;
  title: string;
  graph: GraphModel;
  data: DataIntent;
  dgp: DgpIntent;
  scenario: ScenarioSpec;
  materialization: ResolutionMaterialization;
  metadata: DocumentMetadataV3;
  updatedAt: string;
}

/** Stable identity for maps and duplicate checks; unlike v2 pin keys, this is not a persisted authority. */
export function parameterRefKey(ref: ParameterRef): string {
  switch (ref.kind) {
    case "edge_coefficient": return `edge:${ref.edgeId}:coefficient`;
    case "node_intercept": return `node:${ref.nodeId}:intercept`;
    case "node_noise": return `node:${ref.nodeId}:noise:${ref.parameter}`;
    case "gate_intercept": return `node:${ref.nodeId}:gate:intercept`;
    case "gate_coefficient": return `node:${ref.nodeId}:gate:${ref.sourceId}`;
    case "interaction_coefficient": return `node:${ref.nodeId}:interaction:${ref.interactionId}`;
  }
}
