import type { CovariateDataset } from "../data/dataset";
import type { DistributionSpec, ParameterSpec } from "../probabilistic/types";
import type { CausalModelMetadata, SourceCitation } from "./metadata";
import type { CopulaBlock } from "../stats/copula/types";
import type { EdgeMechanism, NodeMechanism, SimulationSelectionCondition } from "../simulation/types";
import type { GraphModel, VariableSimulationView } from "../graph/types";
import type { LongitudinalMetadata } from "../longitudinal/metadata";
import type { AnalysisIntent } from "./analysisPlan";

/**
 * Current authoring document. Constructors and hydration produce schema 5.
 * Versions 3 and 4 are accepted only for migration at the persistence boundary.
 * Persisted facts have one owner; resolution produces executable mechanisms without
 * changing authored intent. Legacy lookup fields are migration audit data.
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
  /** Recorded at sampling time; editing a generator never rewrites this provenance. */
  generatedFrom?: { signature: string; seed: number; rows: number; generator: ReferenceDgp };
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

/** One exchangeable row plate. Grouped, nested, and temporal plates are deliberately not inferred. */
export interface IidPlateIntent {
  id: string;
  kind: "iid_rows";
  datasetId?: string;
}

/**
 * Canonical probability factor for a graph variable. Observation is owned by DataIntent and execution
 * policy by ScenarioSpec; neither is an intrinsic role of the variable.
 */
export interface StatisticalFactorIntent {
  id: string;
  nodeId: string;
  /** Graph-native editable form. Absent only for an advanced arbitrary-expression factor. */
  form?: StatisticalFactorFormIntent;
  /** Compiled compatibility form. Rebuilt from `form` + model relations when an editable form exists. */
  distribution: DistributionSpec;
  plateId?: string;
  /** Statistical parents. The compiler also validates references in the distribution expression. */
  conditionalOn: string[];
  /** Graph relations whose numerical terms this factor owns. */
  relationIds: string[];
  description?: string;
  /** Contributions involving several parents, evaluated once at their common target. */
  jointTerms?: StatisticalJointTermIntent[];
  /** Contributions to the scale argument; an edge can contribute to both location and scale. */
  scaleRelations?: StatisticalRelationIntent[];
  /** Fit/use a marginal law while retaining the authored arrows and parent contributions. */
  omitParents?: boolean;
}

export interface StatisticalJointTermIntent {
  id: string;
  sourceNodeIds: string[];
  form: "product" | "sine_product";
  coefficientParameterId: string;
}

export type StatisticalResponseFamily =
  | "normal"
  | "student_t"
  | "laplace"
  | "lognormal"
  | "bernoulli_logit"
  | "poisson_log"
  | "gamma_log_mean"
  | "exponential_log_mean"
  | "beta_logit_mean";

export interface LinearResponseFactorIntent {
  kind: "linear_response";
  family: StatisticalResponseFamily;
  interceptParameterId: string;
  /** Omit the additive intercept while retaining its specification for restoration. */
  omitIntercept?: boolean;
  scaleParameterId?: string;
  degreesOfFreedomParameterId?: string;
  shapeParameterId?: string;
  precisionParameterId?: string;
  locationTransform?: "exp";
  scaleTransform?: "exp";
}

export interface NormalMixtureFactorIntent {
  kind: "normal_mixture";
  components: number;
  /** A scalar unit-interval weight for two components; component 2 receives one minus this value. */
  weightParameterId: string;
  meansParameterId: string;
  scalesParameterId: string;
}

export type StatisticalFactorFormIntent = LinearResponseFactorIntent | NormalMixtureFactorIntent;

export interface StatisticalRelationIntent {
  edgeId: string;
  factorId: string;
  sourceNodeId: string;
  targetNodeId: string;
  target: "linear_predictor" | "scale_predictor";
  basis:
    | { kind: "linear"; center: number }
    | { kind: "quadratic"; center: number }
    | { kind: "square"; center: number }
    | { kind: "indicator"; center: number; levels: number[] };
  coefficientParameterIds: string[];
}

export interface StatisticalModelIntent {
  schemaVersion: 1 | 2;
  parameters: ParameterSpec[];
  factors: Record<string, StatisticalFactorIntent>;
  plates: IidPlateIntent[];
  /** Canonical editable terms keyed by their canvas edge id. */
  relations?: Record<string, StatisticalRelationIntent>;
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
  /** Graph-native probability factors. The legacy equation fields remain migration inputs. */
  statisticalModel?: StatisticalModelIntent;
}

export type ScenarioValueSource =
  | { kind: "unassigned" }
  | { kind: "equation" }
  | { kind: "distribution_source"; sourceId: string }
  | { kind: "statistical_model"; factorId: string }
  | { kind: "fitted_model"; factorId: string }
  | { kind: "preserve_rows"; attachmentId: string }
  | { kind: "resample_rows"; blockId: string; legacySampling?: true };

export type ParameterRealizationPolicy = "point" | "posterior_draw_per_dataset" | "posterior_draw_per_row";

/** Small point runs may be inline; posterior artifacts are resolved by content hash outside the document. */
export interface ScenarioRunBinding {
  id: string;
  runId: string;
  artifactHash: string;
  factorIds: string[];
  parameterIds: string[];
  compatibilitySignature: string;
  realization: ParameterRealizationPolicy;
  point?: Record<string, number[]>;
  /** Posterior parameter summary for display; simulation still uses the selected draw policy. */
  summaryPoint?: Record<string, number[]>;
  /** Parameters remain usable after observations change, but no longer describe a current fit. */
  stale?: boolean;
  /** A manual EM point is usable without claiming that an optimization has converged. */
  em?: import("../probabilistic/manualEm").ManualEmState;
}

export interface ScenarioSpec {
  /** Portable fitted joint sources. Absent in legacy documents. */
  distributionSources?: Record<string, import("./sources/distribution").DistributionSource>;
  seed: number;
  overrides: Record<string, number>;
  selections: Record<string, SimulationSelectionCondition>;
  /** Canonical execution views; the copies in the v2-compatible graph variable are ignored after lowering. */
  nodeViews: Record<string, VariableSimulationView>;
  /** Absent means the legacy equation/source behavior. */
  valueSources?: Record<string, ScenarioValueSource>;
  /** Multiple bindings are valid only when their parameter sets are disjoint. */
  runBindings?: ScenarioRunBinding[];
  /** Explicit generated row count for factor-only models; conditioned plates determine their own size. */
  generatedRows?: number;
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

export interface ModelDocument {
  /** Schema 5 is canonical; 3/4 remain accepted only at the hydration boundary. */
  schemaVersion: 3 | 4 | 5;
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
  /** An explicitly supplied generator. The ordinary document remains the analyst's model.
   * Both use the same intent and compiler; observations are shared and never regenerated by an edit. */
  referenceDgp?: ReferenceDgp;
  /** Membership is independent of the shared variable registry and recorded columns.
   * Absent in older documents means every graph variable belongs to the analyst model. */
  analystNodeIds?: string[];
}

export type ModelFacet = "dgp" | "analyst";

export interface ReferenceDgp {
  /** Frozen input tables for mixed-source recordings. Older pure DGP snapshots omit this. */
  data?: ModelDocument["data"];
  graph: GraphModel;
  dgp: DgpIntent;
  scenario: ScenarioSpec;
  materialization: ResolutionMaterialization;
  sample?: { datasetId: string; signature: string; seed: number; rows: number };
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

export function emptyStatisticalModel(): StatisticalModelIntent {
  return { schemaVersion: 2, parameters: [], factors: {}, plates: [], relations: {} };
}
