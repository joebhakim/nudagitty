import { resolveDgp, runResolvedSimulation } from "@nudagitty/core";
import type { GraphDocumentV3 } from "@nudagitty/core";

self.onmessage = (event: MessageEvent<GraphDocumentV3>) => {
  self.postMessage(runResolvedSimulation(resolveDgp(event.data).execution, event.data.scenario));
};
