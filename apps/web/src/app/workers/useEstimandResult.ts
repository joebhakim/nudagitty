import { useEffect, useState } from "react";
import type { EstimandQuery, EstimandResult, ModelDocument } from "@nudagitty/core";

/** Cancel obsolete calculations. Never display the preceding model's value as current. */
export function useEstimandResult(document: ModelDocument, treatment: string, outcome: string, query: EstimandQuery | undefined) {
  const [completed, setCompleted] = useState<{ document: ModelDocument; query: EstimandQuery; outcome: string; treatment: string; result: EstimandResult } | null>(null);
  useEffect(() => {
    if (!query) return;
    let worker: Worker | undefined;
    const timeout = setTimeout(() => {
      worker = new Worker(new URL("./estimand.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<EstimandResult>) => {
        setCompleted({ document, query, outcome, treatment, result: event.data }); worker?.terminate();
      };
      worker.onerror = () => { setCompleted({ document, query, outcome, treatment, result: { value: null, method: "Unavailable", population: "", description: "", issue: "The calculation worker failed. Retry by changing a query setting." } }); worker?.terminate(); };
      worker.postMessage({ document, treatment, outcome, query });
    }, 120);
    return () => { clearTimeout(timeout); worker?.terminate(); };
  }, [document, query, outcome, treatment]);
  return completed?.document === document && completed.query === query && completed.outcome === outcome && completed.treatment === treatment ? completed.result : null;
}
