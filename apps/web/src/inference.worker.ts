import { runInference } from "@nudagitty/analysis-worker";
import type { InferenceRequest, InferenceResponse } from "@nudagitty/core";

export type InferenceWorkerMessage =
  | { ok: true; response: InferenceResponse }
  | { ok: false; error: string };

self.onmessage = (event: MessageEvent<InferenceRequest>) => {
  try {
    self.postMessage({ ok: true, response: runInference(event.data) } satisfies InferenceWorkerMessage);
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies InferenceWorkerMessage);
  }
};
