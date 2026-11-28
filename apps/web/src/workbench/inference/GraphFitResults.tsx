import type { ModelDocument } from "@nudagitty/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { InferenceResults } from "./InferenceResults";
import { fitInUse, fitMatchesDocument, fitTitle, inspectFit, selectedFit } from "./fitResults";
import { listInferenceResults, subscribeInferenceResults } from "./runStore";
import type { StoredInferenceResult } from "./runStore";

export function useGraphFitResults(document: ModelDocument) {
  const [results, setResults] = useState<StoredInferenceResult[]>([]);
  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      void listInferenceResults().then(runs => { if (!cancelled && current === revision) setResults(runs); });
    };
    const unsubscribe = subscribeInferenceResults(refresh);
    refresh();
    return () => { cancelled = true; unsubscribe(); };
  }, [document.id]);
  return useMemo(() => results.filter(result => fitMatchesDocument(result, document)), [results, document]);
}

export function GraphFitResults({ document, results, selectedNodeId, selectedNodeIds, focusRunId }: {
  document: ModelDocument; results: StoredInferenceResult[]; selectedNodeId?: string;
  selectedNodeIds?: string[]; focusRunId?: string;
}) {
  const ids = selectedNodeIds ?? (selectedNodeId ? [selectedNodeId] : []);
  const shown = [...new Map((ids.length ? ids.map(id => selectedFit(results, id, document)) :
    [results.find(result => result.id === focusRunId) ?? results[0]])
    .flatMap(result => result ? [[result.id, result] as const] : [])).values()];
  const em = document.scenario.runBindings?.find(b => b.em && (!ids.length || b.em.nodeIds.some(id => ids.includes(id))));
  return <section className="graph-fit-results" aria-label="Model fit results">
    {!shown.length ? <p className="muted">{em ? `EM · ${em.em!.iteration === 0 ? "starting values" : `estimates at iteration ${em.em!.iteration}`}${em.stale ? " · data changed; restart EM" : ""}. Continue in Fit · EM on the canvas.` : "No fit yet."}</p> : shown.map(result =>
      <FitResult key={result.id} document={document} result={result} focus={result.id === focusRunId} />)}
  </section>;
}

function FitResult({ document, result, focus }: { document: ModelDocument; result: StoredInferenceResult; focus: boolean }) {
  const inspection = useMemo(() => inspectFit(document, result.response.run), [document, result]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) { root.current?.scrollIntoView({ block: "nearest" }); root.current?.focus({ preventScroll: true }); }
  }, [focus]);
  const { run } = result.response;
  const model = result.model ?? inspection.model;
  const active = inspection.current && fitInUse(document, run);
  return <article ref={root} tabIndex={-1} className="fit-result-card">
    <header><strong>Fit · {fitTitle(run, model)}</strong><small>{run.method === "metropolis" ? "Posterior" : run.method.toUpperCase()} · {active ? "Fitted" : "Needs refit"}</small></header>
    {!active && <p className="fit-impact" role="status">Previous estimates · not active</p>}
    <InferenceResults response={result.response} document={document} model={model} active={active} datasetName={result.datasetName ?? model?.defaultDatasetId} />
  </article>;
}
