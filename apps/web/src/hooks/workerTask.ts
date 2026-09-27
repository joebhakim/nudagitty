import { WORKER_FALLBACK_MS } from "../app/constants";

/** One request: first result wins; cancellation rejects late worker and fallback results. */
export function startWorkerTask<Input, Output>(task: {
  name: string;
  input: Input;
  createWorker: () => Worker;
  fallback: () => Output;
  onResult: (result: Output) => void;
  onSettled: () => void;
}): () => void {
  let cancelled = false, settled = false;
  let worker: Worker | null = null;
  const finish = () => {
    settled = true;
    clearTimeout(timer);
    worker?.terminate();
    task.onSettled();
  };
  const complete = (result: Output) => {
    if (cancelled || settled) return;
    task.onResult(result);
    finish();
  };
  const fallback = () => {
    if (cancelled || settled) return;
    try { complete(task.fallback()); }
    catch (error) {
      console.error(`${task.name} worker fallback failed`, error);
      if (!cancelled && !settled) finish();
    }
  };
  const timer = setTimeout(fallback, WORKER_FALLBACK_MS);
  try {
    worker = task.createWorker();
    worker.onmessage = (event: MessageEvent<Output>) => complete(event.data);
    worker.onerror = event => { event.preventDefault(); fallback(); };
    worker.onmessageerror = fallback;
    worker.postMessage(task.input);
  } catch (error) {
    console.error(`${task.name} worker start failed`, error);
    fallback();
  }
  return () => { cancelled = true; clearTimeout(timer); worker?.terminate(); };
}
