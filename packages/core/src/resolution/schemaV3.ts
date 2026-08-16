import type { CovariateDataset } from "../data/dataset";
import type { AnalysisIntent } from "../analysisPlan";
import type {
  CopulaBlock,
  EdgeMechanism,
  GraphModel,
  LongitudinalMetadata,
  NodeMechanism,
  SimulationSelectionCondition,
  SourceCitation,
  CausalModelMetadata,
  VariableSimulationView
} from "../types";

/**
 * Transitional public type name for the canonical schema-v4 document, retained until the public-type cleanup.
 *
 * Unlike the v2 compatibility document, this schema gives every persisted fact one owner. Resolution and
 * execution consume these types directly; legacy names and lookup facts are retained only as migration audit
 * data or explicit compatibility intents.
 */

export type DatasetStorage = "builtin" | "carried" | "session";

export interface DatasetDescriptor {
  id: string;
  /** Human-facing name. Identity and correctness are always based on `id` plus fingerprints. */
  name: string;
  /** V2 registry key retained only so a migrated asset can be located. */
  legacyName?: string;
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

/** The authored equation shape. Solver-owned scalar slots are overlaid only by the parameter ledger. */
export interface NodeEquationIntent {
  nodeId: string;
  template: NodeMechanism;
}

export interface EquationEdgeIntent {
  kind: "equation";
  edgeId: string;
  template: EdgeMechanism;
}

/** A causal/latent graph relation whose numerical realization belongs to an external source block. */
export interface SourceRelationEdgeIntent {
  kind: "source_relation";
  edgeId: string;
  blockKind: "empirical" | "copula";
  blockId: string;
}

/**
 * A directed causal/structural assertion used by graph analysis, with no claimed numerical
 * contribution to data generation. This is the native representation for literature DAG arrows
 * when the publication identifies a relation but does not specify a simulation equation.
 */
export interface StructuralOnlyEdgeIntent {
  kind: "structural_only";
  edgeId: string;
}

/**
 * Migration-only representation of the old lookup-plus-interaction hybrid. Native v4 authoring never creates
 * one; it exists so decoding a v2 document does not silently change its seeded equation.
 */
export interface LegacyObservedTermEdgeIntent {
  kind: "legacy_observed_term";
  edgeId: string;
  attachmentId: string;
}

/** A v2 edge deliberately omitted from generation. Native v4 uses unset parameters instead. */
export interface LegacyNoopEdgeIntent {
  kind: "legacy_noop";
  edgeId: string;
  reason: "disabled" | "attachment_only" | "non_directed";
}

export type EdgeRealizationIntent =
  | EquationEdgeIntent
  | SourceRelationEdgeIntent
  | StructuralOnlyEdgeIntent
  | LegacyObservedTermEdgeIntent
  | LegacyNoopEdgeIntent;

export type NodeResponseParameter =
  | "sd"
  | "scale"
  | "df"
  | "shape"
  | "halfWidth"
  | "logSd"
  | "latentSd"
  | "precision"
  | "multiplierScale";

export type ParameterRef =
  | { kind: "edge_coefficient"; edgeId: string }
  | { kind: "node_intercept"; nodeId: string }
  | { kind: "node_response"; nodeId: string; parameter: NodeResponseParameter }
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

export type EquationFitFamily =
  | "continuous_identity"
  | "binary_logit"
  | "positive_log"
  | "positive_identity"
  | "proportion_logit"
  | "two_part_log"
  | "two_part_identity";

export interface FitAttachmentRef {
  nodeId: string;
  attachmentId: string;
}

export interface FitPredictorSpec extends FitAttachmentRef {
  /** Exact structural terms using this observed predictor. Empty for interaction-only modifiers. */
  edgeIds: string[];
}

export interface EquationFitSpec {
  kind: "equation";
  id: string;
  nodeId: string;
  datasetId: string;
  outcome: FitAttachmentRef;
  predictors: FitPredictorSpec[];
  outputs: ParameterRef[];
  family: EquationFitFamily;
}

export interface CopulaFitSpec {
  kind: "copula";
  id: string;
  blockId: string;
  datasetId: string;
  members: FitAttachmentRef[];
  algorithm: { kind: "gaussian_vine"; pairwiseCap: number };
}

export type ResolutionArtifactRef = { kind: "copula_block"; blockId: string };

/** A migrated fitted artifact whose v2 document did not retain enough information to recreate its recipe. */
export interface LegacyFrozenFitSpec {
  kind: "legacy_frozen";
  id: string;
  artifact: ResolutionArtifactRef;
  datasetId?: string;
  reason: string;
}

export type FitSpec = EquationFitSpec | CopulaFitSpec | LegacyFrozenFitSpec;

export interface CopulaBlockIntent {
  id: string;
  nodes: string[];
  source?: string;
  authority:
    | { kind: "authored"; value: CopulaBlock }
    | { kind: "fitted"; fitId: string };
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
  outputs: ParameterRef[];
}

export type DgpConstraint = ImposedEffectConstraint;

export interface DgpIntent {
  nodeSources: Record<string, NodeSource>;
  nodeEquations: Record<string, NodeEquationIntent>;
  edgeRealizations: Record<string, EdgeRealizationIntent>;
  empiricalBlocks: Record<string, EmpiricalSourceBlock>;
  copulaBlocks: CopulaBlockIntent[];
  parameters: ParameterIntent[];
  fits: FitSpec[];
  constraints: DgpConstraint[];
}

export interface ScenarioSpec {
  seed: number;
  overrides: Record<string, number>;
  selections: Record<string, SimulationSelectionCondition>;
  /** Canonical execution views; the copies in the v2-compatible graph variable are ignored after lowering. */
  nodeViews: Record<string, VariableSimulationView>;
}

export type ResolutionStatus = "current" | "detached" | "stale" | "unresolved" | "failed";

export type ResolutionDiagnosticCode =
  | "asset_fingerprint_mismatch"
  | "convergence_failed"
  | "duplicate_authority"
  | "duplicate_producer"
  | "fit_parent_mismatch"
  | "invalid_attachment"
  | "invalid_block"
  | "invalid_edge_realization"
  | "invalid_parameter_ref"
  | "missing_asset"
  | "missing_column"
  | "missing_equation"
  | "missing_materialization"
  | "missing_parameter_authority"
  | "ownership_conflict"
  | "stale_materialization"
  | "unknown_dependency_cycle"
  | "unresolved_parameter"
  | "unsupported_fit";

export interface ResolutionDiagnostic {
  code: ResolutionDiagnosticCode;
  message: string;
  severity: "error" | "warning";
  path?: string;
  unitId?: string;
  nodeId?: string;
  edgeId?: string;
  parameter?: string;
  datasetId?: string;
  blockId?: string;
}

export interface MaterializedParameter {
  ref: ParameterRef;
  value: number;
  dependencySignature: string;
}

export interface MaterializedArtifact {
  ref: ResolutionArtifactRef;
  value: CopulaBlock;
  dependencySignature: string;
}

export interface ResolutionUnitMaterialization {
  status: ResolutionStatus;
  dependencySignature: string;
  diagnostics?: ResolutionDiagnostic[];
}

export interface ResolutionMaterialization {
  /** Summary for recomputation/provenance only; execution availability is reported separately. */
  status: ResolutionStatus;
  parameters: MaterializedParameter[];
  artifacts: MaterializedArtifact[];
  fits: Record<string, ResolutionUnitMaterialization>;
  constraints: Record<string, ResolutionUnitMaterialization>;
}

export interface DocumentMetadataV3 {
  longitudinal: LongitudinalMetadata;
  sources: SourceCitation[];
  causal: CausalModelMetadata;
  migrationNotices?: string[];
}

export interface GraphDocumentV3 {
  /** Schema 4 is canonical; 3 remains accepted only at the hydration boundary. */
  schemaVersion: 3 | 4;
  id: string;
  title: string;
  graph: GraphModel;
  data: DataIntent;
  dgp: DgpIntent;
  scenario: ScenarioSpec;
  analysis: AnalysisIntent;
  materialization: ResolutionMaterialization;
  metadata: DocumentMetadataV3;
  updatedAt: string;
}

/** Stable identity for maps and duplicate checks; unlike v2 pin keys, this is not a persisted authority. */
export function parameterRefKey(ref: ParameterRef): string {
  switch (ref.kind) {
    case "edge_coefficient": return `edge:${ref.edgeId}:coefficient`;
    case "node_intercept": return `node:${ref.nodeId}:intercept`;
    case "node_response": return `node:${ref.nodeId}:response:${ref.parameter}`;
    case "gate_intercept": return `node:${ref.nodeId}:gate:intercept`;
    case "gate_coefficient": return `node:${ref.nodeId}:gate:${ref.sourceId}`;
    case "interaction_coefficient": return `node:${ref.nodeId}:interaction:${ref.interactionId}`;
  }
}

export function artifactRefKey(ref: ResolutionArtifactRef): string {
  return `${ref.kind}:${ref.blockId}`;
}
