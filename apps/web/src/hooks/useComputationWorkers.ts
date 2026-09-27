import type { AnalysisReport, GraphModel, InferenceRunArtifact, ModelDocument, SimulationResult } from "@nudagitty/core";
import { analyzeGraph, runGraphDocumentSimulation } from "@nudagitty/core";
import type { Dispatch, SetStateAction } from "react";
import { useEffect } from "react";
import { startWorkerTask } from "./workerTask";

interface ComputationWorkersArgs {
  analysisSignature: string;
  analysisGraph: GraphModel;
  setAnalysis: Dispatch<SetStateAction<AnalysisReport>>;
  setAnalysisResultSignature: Dispatch<SetStateAction<string>>;
  simulationSignature: string;
  simulationDocument: ModelDocument;
  simulationArtifacts: Readonly<Record<string, InferenceRunArtifact>>;
  setSimulation: Dispatch<SetStateAction<SimulationResult>>;
  setSimulationResultSignature: Dispatch<SetStateAction<string>>;
}

/** Signatures exclude node positions, so moving a node does not restart computation. */
export function useComputationWorkers(args: ComputationWorkersArgs): void {
  const { analysisSignature, analysisGraph, simulationSignature, simulationDocument, simulationArtifacts } = args;
  useEffect(() => startWorkerTask({
    name: "analysis", input: analysisGraph,
    createWorker: () => new Worker(new URL("../analysis.worker.ts", import.meta.url), { type: "module" }),
    fallback: () => analyzeGraph(analysisGraph),
    onResult: args.setAnalysis,
    onSettled: () => args.setAnalysisResultSignature(analysisSignature)
  }), [analysisGraph, analysisSignature]);
  useEffect(() => startWorkerTask({
    name: "simulation", input: { document: simulationDocument, artifacts: simulationArtifacts },
    createWorker: () => new Worker(new URL("../sim.worker.ts", import.meta.url), { type: "module" }),
    fallback: () => runGraphDocumentSimulation(simulationDocument, simulationArtifacts),
    onResult: args.setSimulation,
    onSettled: () => args.setSimulationResultSignature(simulationSignature)
  }), [simulationDocument, simulationSignature]);
}
