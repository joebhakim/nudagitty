import type { AnalysisReport, GraphDocument, OutcomeModelSpec, SimulationResult } from "@nudagitty/core";
import type { ReactNode } from "react";
import type { OutputMode } from "./OutputDocument";

export interface OutputContext {
  analysis: AnalysisReport;
  document: GraphDocument;
  simulation: SimulationResult;
  outcomeModelSpec?: OutcomeModelSpec;
}

export interface CompletedOutputModule<Result> {
  id: string;
  label: string;
  compute: (context: OutputContext) => Result | null;
  render: (result: Result, options?: CompletedOutputRenderOptions) => ReactNode;
  fallback: ReactNode;
}

export type CompletedOutputRenderOptions = {
  mode: OutputMode;
};
