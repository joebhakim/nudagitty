import type { AnalysisReport, LegacyGraphDocument, OutcomeModelSpec, SimulationResult } from "@nudagitty/core";
import type { ReactNode } from "react";
import type { OutputMode } from "./OutputDocument";

export interface OutputContext {
  analysis: AnalysisReport;
  document: LegacyGraphDocument;
  simulation: SimulationResult;
  outcomeModelSpec?: OutcomeModelSpec;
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
