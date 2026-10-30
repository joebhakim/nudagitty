import { runInference } from "@nudagitty/core";
import type { InferenceRequest, InferenceResponse } from "@nudagitty/core";
import type { InferenceWorkerMessage } from "../../app/workers/inference.worker";

/** Shared worker transport. Cancellation never retries an abandoned fit on the UI thread. */
export async function runInferenceTask(request: InferenceRequest, signal?: AbortSignal): Promise<InferenceResponse> {
  signal?.throwIfAborted();
  let worker: Worker;
  try {
    worker = new Worker(new URL("../../app/workers/inference.worker.ts", import.meta.url), { type: "module" });
  } catch {
    const result = runInference(request);
    signal?.throwIfAborted();
    return result;
  }
  return new Promise((resolve, reject) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => { finish(); reject(new DOMException("Fit cancelled.", "AbortError")); };
    const timer = window.setTimeout(() => { finish(); reject(new Error("Fitting timed out. Try different starting values.")); }, 120_000);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<InferenceWorkerMessage>) => {
      finish();
      event.data.ok ? resolve(event.data.response) : reject(new Error(event.data.error));
    };
    worker.onerror = event => {
      event.preventDefault();
      finish();
      reject(new Error(event.message || "The fitting worker failed. Please retry."));
    };
    worker.postMessage(request);
  });
}
