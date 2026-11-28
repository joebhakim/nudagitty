import type { AnalysisReport, GraphNode, LegacyGraphDocument, OutcomeModelSpec, SimulatedNodeState, SimulationResult } from "@nudagitty/core";
import type { ReactNode } from "react";
import type { ScatterPoint } from "../../shared/charts/CategoryOutcomePlot";
import type { BinaryCell, BinaryContinuousGroup, BinaryOutcomeContrastSummary } from "../../shared/simulation/types";
import type { BasicOutputPunchlineMetric } from "./modules";
import type { OutputMode } from "./OutputDocument";

export interface OutputContext {
  benchmark?: import("@nudagitty/core").EstimandResult | null;
  analysis: AnalysisReport;
  document: LegacyGraphDocument;
  simulation: SimulationResult;
  /** Observation summaries use original rows; model intervention runs remain separate. */
  sampleSource?: "observed" | "simulated";
  unselectedObservations?: SimulationResult;
  analysisModelSource?: "canvas" | "legacy";
  outcomeModelSpec?: OutcomeModelSpec;
  propensityPseudocount?: number;
}

export interface CompletedOutputModule<Result> {
  id: string;
  label: string;
  compute: (context: OutputContext) => Result | null;
  render: (result: Result, options?: CompletedOutputRenderOptions) => ReactNode;
  fallback: ReactNode;
  presentation?: CompletedOutputPresentation<Result>;
}

export type CompletedOutputFrame = {
  label: string;
  title: string;
  detail: string;
};

/** Module-owned presentation policy. Omitted fields inherit the generic workspace behavior. */
export type CompletedOutputPresentation<Result> = {
  frame?: (result: Result | null) => CompletedOutputFrame;
  analysisControls?: "default" | "hidden";
  genericEstimates?: "default" | "hidden";
  pairwise?: "auto" | "hidden";
};

export type CompletedOutputRenderOptions = {
  mode: OutputMode;
};

export type BasicRelationSummary = {
  relationLabel: string;
  observed: BasicOutputPunchlineMetric;
  comparison: BasicOutputPunchlineMetric | null;
  ledgerRows?: BasicComparisonLedgerRow[];
  note: string;
};

export type BasicComparisonLedgerRow = {
  id: string;
  label: string;
  sample: string;
  adjustment: string;
  method: string;
  status: "raw" | "adjusted" | "selected" | "intervention" | "dgp";
  metric: BasicOutputPunchlineMetric;
};

export type BasicDemoContext = {
  interventions: string[];
  selections: string[];
};

export type BinaryAdjustmentOutput = {
  exposure: GraphNode;
  outcome: GraphNode;
  rawPoints: ScatterPoint[];
  rawCells: BinaryCell[];
  rawContrast: BinaryOutcomeContrastSummary;
  adjustedNodes: GraphNode[];
  binaryAdjustedNodes: GraphNode[];
  binnedAdjustedNodes: BinnedAdjustmentNode[];
  unsupportedAdjustedNodes: GraphNode[];
  strata: BinaryAdjustmentStratum[];
  stabilizedIpw: StabilizedIpwOutput | null;
  truncated: boolean;
};

export type BinaryContinuousAdjustmentOutput = {
  exposure: GraphNode;
  outcome: GraphNode;
  rawPoints: ScatterPoint[];
  rawGroups: BinaryContinuousGroup[];
  rawGap: number | null;
  yDomain: [number, number];
  adjustedNodes: GraphNode[];
  binaryAdjustedNodes: GraphNode[];
  binnedAdjustedNodes: BinnedAdjustmentNode[];
  unsupportedAdjustedNodes: GraphNode[];
  strata: BinaryContinuousAdjustmentStratum[];
  stabilizedIpw: StabilizedIpwOutput | null;
  adjustedGap: number | null;
  truncated: boolean;
};

export type StabilizedIpwOutput = {
  exposure: GraphNode;
  outcome: GraphNode | null;
  adjustedNodes: GraphNode[];
  treatedShare: number;
  rawTreated: number | null;
  rawUntreated: number | null;
  rawDiff: number | null;
  weightedTreated: number | null;
  weightedUntreated: number | null;
  weightedDiff: number | null;
  effectiveSampleSize: number | null;
  maxWeight: number | null;
  clippedCount: number;
  sampleCount: number;
  weightedPoints: ScatterPoint[];
  weightedCells: BinaryCell[];
  weightedContrast: BinaryOutcomeContrastSummary;
  balances: StabilizedIpwBalance[];
};

export type StabilizedIpwBalance = {
  node: GraphNode;
  domain: [number, number];
  rawTreatedMean: number | null;
  rawUntreatedMean: number | null;
  weightedTreatedMean: number | null;
  weightedUntreatedMean: number | null;
  rawSmd: number | null;
  weightedSmd: number | null;
};

export type BinnedAdjustmentNode = {
  node: GraphNode;
  state: SimulatedNodeState;
  domain: [number, number];
  cutpoints: number[];
  automatic?: boolean;
};

export type BinaryAdjustmentStratum = {
  id: string;
  label: string;
  points: ScatterPoint[];
  cells: BinaryCell[];
  contrast: BinaryOutcomeContrastSummary;
  weight: number;
};

export type BinaryContinuousAdjustmentStratum = {
  id: string;
  label: string;
  displayLabels: string[];
  points: ScatterPoint[];
  groups: BinaryContinuousGroup[];
  gap: number | null;
  weight: number;
};

export type AdjustmentStratumCondition =
  | { kind: "binary"; node: GraphNode; value: 0 | 1; state: SimulatedNodeState }
  | { kind: "bin"; node: GraphNode; lower: number; upper: number; index: number; last: boolean; state: SimulatedNodeState };

export type PositivityRow = { lower: number; upper: number; exposed: number; unexposed: number; total: number; warning: string | null };
