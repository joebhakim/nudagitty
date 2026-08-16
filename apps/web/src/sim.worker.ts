import { runGraphDocumentSimulation } from "@nudagitty/core";
import type { GraphDocumentV3, InferenceRunArtifact } from "@nudagitty/core";

interface SimulationWorkerRequest {
  document: GraphDocumentV3;
  artifacts: Record<string, InferenceRunArtifact>;
}

self.onmessage = (event: MessageEvent<SimulationWorkerRequest | GraphDocumentV3>) => {
  const payload = event.data;
  const request = "document" in payload ? payload : { document: payload, artifacts: {} };
  self.postMessage(runGraphDocumentSimulation(request.document, request.artifacts));
};
