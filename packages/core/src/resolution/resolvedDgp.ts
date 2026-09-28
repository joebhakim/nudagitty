import type { CovariateDataset } from "../data/dataset";
import type { EmpiricalSourceBlock, ModelDocument, ResolutionDiagnostic, ResolutionMaterialization } from "../model/types";
import type { CopulaBlock } from "../stats/copula/types";
import type { EdgeMechanism, NodeMechanism } from "../simulation/types";
import type { GraphModel } from "../graph/types";

export type ResolvedEdgeRealization =
  | { kind: "equation"; edgeId: string; mechanism: EdgeMechanism }
  | { kind: "source_relation"; edgeId: string; blockKind: "empirical" | "copula"; blockId: string }
  | { kind: "structural_only"; edgeId: string }
  | { kind: "legacy_observed_term"; edgeId: string; datasetId: string; column: string; dataColumn: number }
  | { kind: "legacy_noop"; edgeId: string };

export interface ResolvedEmpiricalSourceBlock extends EmpiricalSourceBlock {
  dataset: CovariateDataset;
  members: Array<{ nodeId: string; column: string; attachmentId: string; dataColumn: number }>;
}

/** Concrete, scenario-independent scientific model. No registry lookup or authority inference remains. */
export interface ResolvedDgp {
  graph: GraphModel;
  nodeSources: ModelDocument["dgp"]["nodeSources"];
  nodeMechanisms: Record<string, NodeMechanism>;
  edgeRealizations: Record<string, ResolvedEdgeRealization>;
  empiricalBlocks: Record<string, ResolvedEmpiricalSourceBlock>;
  copulaBlocks: CopulaBlock[];
  datasets: Record<string, CovariateDataset>;
  fingerprint: string;
}

export type ResolutionExecution =
  | { ok: true; dgp: ResolvedDgp }
  | { ok: false; diagnostics: ResolutionDiagnostic[] };

export interface ResolutionResult {
  execution: ResolutionExecution;
  materialization: ResolutionMaterialization;
  diagnostics: ResolutionDiagnostic[];
}

export interface ResolveDgpOptions {
  /** Hydration validates only. Authoring transactions explicitly request recomputation. */
  mode?: "validate" | "recompute";
  maxIterations?: number;
}
