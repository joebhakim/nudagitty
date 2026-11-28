import { calculateEstimand } from "@nudagitty/core";
import type { EstimandQuery, ModelDocument } from "@nudagitty/core";
self.onmessage = (event: MessageEvent<{ document: ModelDocument; treatment: string; outcome: string; query: EstimandQuery }>) => {
  const { document, treatment, outcome, query } = event.data;
  self.postMessage(calculateEstimand(document, treatment, outcome, query));
};
