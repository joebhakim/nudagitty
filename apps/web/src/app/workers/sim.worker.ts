import type { InferenceRunArtifact, ModelDocument } from "@nudagitty/core";
import { runGraphDocumentSimulation } from "@nudagitty/core";

interface SimulationWorkerRequest {
  document: ModelDocument;
  artifacts: Record<string, InferenceRunArtifact>;
}

self.onmessage = (event: MessageEvent<SimulationWorkerRequest | ModelDocument>) => {
  const payload = event.data;
  const request = "document" in payload ? payload : { document: payload, artifacts: {} };
  self.postMessage(runGraphDocumentSimulation(request.document, request.artifacts));
};
