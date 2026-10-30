import type { ModelDocument } from "@nudagitty/core";
import { useEffect, useMemo, useState } from "react";
import { InferenceResults } from "./InferenceResults";
import { fitInUse, fitMatchesDocument, fitTitle, inspectFit } from "./fitResults";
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

export function GraphFitResults({ document, results, selectedNodeId, onOpenFit }: {
  document: ModelDocument;
  results: StoredInferenceResult[];
  selectedNodeId?: string;
  onOpenFit: (nodeIds: string[], result: StoredInferenceResult) => void;
}) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  // Follow newly saved fits and canvas selection; manual run selection lasts until either changes.
  useEffect(() => { setChosenId(null); }, [document.id, selectedNodeId, results[0]?.id]);
  const result = results.find(candidate => candidate.id === chosenId) ??
    results.find(candidate => candidate.response.run.selection?.nodeIds.includes(selectedNodeId ?? "")) ?? results[0];
  const inspection = useMemo(() => result ? inspectFit(document, result.response.run) : null, [document, result]);
  if (!result) return <section className="graph-fit-results" aria-label="Model fit results">
    <h3>Model fits</h3><p>No fit results yet. Choose a variable’s probability law, then fit it to the observed data.</p>
  </section>;
  const { run } = result.response;
  const model = result.model ?? inspection?.model;
  const current = inspection?.current;
  const inUse = current && fitInUse(document, run);
  const families = [...new Set(model?.variables.filter(variable => variable.distribution).map(variable => variable.distribution!.family.replaceAll("_", " ")))];
  return <section className="graph-fit-results" aria-label="Model fit results">
    <h3>Model fits</h3>
    {results.length > 1 && <label className="fit-run-picker">Saved fit
      <select aria-label="Saved fit" value={result.id} onChange={event => setChosenId(event.target.value)}>
        {results.map(candidate => <option key={candidate.id} value={candidate.id}>{fitTitle(candidate.response.run, candidate.model)} · {new Date(candidate.response.run.createdAt).toLocaleString()}</option>)}
      </select>
    </label>}
    <h4>{fitTitle(run, model)}</h4>
    <p className="fit-status">{families.length ? `${families.join(", ")} · ` : ""}{run.method === "metropolis" ? "Posterior" : run.method.toUpperCase()} · {run.status === "failed" ? "failed" : !run.diagnostics.converged ? "check diagnostics" : current ? "fitted" : "previous fit"}</p>
    {!current && <p className="inference-warning" role="status">Model or data changed. These are previous results; refit to update them.</p>}
    {current && <p className="fit-use-status">{inUse ? "In use" : "Not in use"}</p>}
    <InferenceResults response={result.response} document={document} model={model} datasetName={result.datasetName ?? model?.defaultDatasetId}>
      <button type="button" className="secondary-button" onClick={() => onOpenFit(run.selection?.nodeIds ?? [], result)}>Refit / use fit</button>
    </InferenceResults>
  </section>;
}
