import type { ModelDocument } from "@nudagitty/core";
import { bindInferenceRun, createInferenceRunArtifact, measurementModelCandidate } from "@nudagitty/core";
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

export function GraphFitResults({ document, results, selectedNodeId, focusRunId, onCommit, onOpenFit }: {
  document: ModelDocument;
  results: StoredInferenceResult[];
  selectedNodeId?: string;
  focusRunId?: string;
  onCommit: (document: ModelDocument) => void;
  onOpenFit: (nodeIds: string[], result: StoredInferenceResult) => void;
}) {
  const result = selectedFit(results, selectedNodeId);
  const inspection = useMemo(() => result ? inspectFit(document, result.response.run) : null, [document, result]);
  const root = useRef<HTMLElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [result?.id, document]);
  useEffect(() => {
    if (focusRunId && result?.id === focusRunId) {
      root.current?.scrollIntoView({ block: "nearest" });
      root.current?.focus({ preventScroll: true });
    }
  }, [focusRunId, result?.id]);
  if (!result) return <section className="graph-fit-results" aria-label="Model fit results">
    <h3>Model fit</h3><p>{selectedNodeId ? `No fit for ${document.graph.nodes.find(node => node.id === selectedNodeId)?.label ?? selectedNodeId} yet.` : "No fit results yet."} Choose a probability law in the variable editor, then fit it to the observed data.</p>
  </section>;
  const { run } = result.response;
  const model = result.model ?? inspection?.model;
  const current = inspection?.current;
  const inUse = current && fitInUse(document, run);
  const previousInUse = !inUse && results.some(candidate => candidate.id !== result.id &&
    candidate.response.run.selection?.factorIds.some(id => run.selection?.factorIds.includes(id)) &&
    fitInUse(document, candidate.response.run) && inspectFit(document, candidate.response.run).current);
  const canUse = current && run.status === "completed" && (!measurementModelCandidate(document) || run.diagnostics.converged);
  const families = [...new Set(model?.variables.filter(variable => variable.distribution).map(variable => variable.distribution!.family.replaceAll("_", " ")))];
  const useFit = () => {
    if (!canUse || !run.selection || !run.compatibilitySignature) return;
    const artifact = result.artifact ?? createInferenceRunArtifact(run, result.response.latentTrajectories);
    const bound = bindInferenceRun(document, run, run.selection, run.compatibilitySignature, artifact.hash);
    if (!bound.ok) { setError(bound.conflict ?? "The fit could not be activated."); return; }
    onCommit(bound.document);
  };
  return <section ref={root} tabIndex={-1} className="graph-fit-results" aria-label="Model fit results">
    <h3>Model fit</h3>
    <h4>{fitTitle(run, model)}</h4>
    <p className="fit-status">{families.length ? `${families.join(", ")} · ` : ""}{run.method === "metropolis" ? "Posterior" : run.method.toUpperCase()} · {run.status === "failed" ? "failed" : !run.diagnostics.converged ? "check diagnostics" : current ? "fitted" : "previous fit"}</p>
    {!current && <p className="inference-warning" role="status">Previous fit · model or data changed. Refit to update these results.</p>}
    <div className="fit-result-actions">
      {current && <span className="fit-use-status">{inUse ? "In use" : previousInUse ? "Not in use · previous fit still active" : "Not in use"}</span>}
      {current && !inUse && <button type="button" disabled={!canUse} onClick={useFit}>Use fit</button>}
      <button type="button" className="secondary-button" onClick={() => onOpenFit(run.selection?.nodeIds ?? [], result)}>Refit…</button>
    </div>
    {error && <p className="inference-warning" role="alert">{error}</p>}
    <InferenceResults response={result.response} document={document} model={model} datasetName={result.datasetName ?? model?.defaultDatasetId} />
  </section>;
}
