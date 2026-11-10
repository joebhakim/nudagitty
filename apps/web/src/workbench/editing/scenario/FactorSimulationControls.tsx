import { compileGraphInference } from "@nudagitty/core";
import type { ModelDocument, ParameterRealizationPolicy } from "@nudagitty/core";

type Source = "empirical" | "authored" | "model";

/** Keep the factors supplied by a joint fit together when switching generation. */
export function factorGenerationScope(document: ModelDocument, nodeId: string): string[] {
  const factor = Object.values(document.dgp.statisticalModel?.factors ?? {}).find(candidate => candidate.nodeId === nodeId);
  if (!factor) return [];
  const binding = document.scenario.runBindings?.find(candidate => candidate.factorIds.includes(factor.id));
  if (binding) return binding.factorIds;
  try { return compileGraphInference(document, [nodeId]).selection.factorIds; }
  catch { return [factor.id]; }
}

export function setFactorGenerationSource(input: ModelDocument, factorIds: string[], source: Source): ModelDocument {
  const document = structuredClone(input);
  document.scenario.valueSources ??= {};
  let clearsLatents = false;
  for (const factorId of factorIds) {
    const factor = document.dgp.statisticalModel?.factors[factorId];
    if (!factor) continue;
    const attachment = document.data.attachments.find(candidate => candidate.nodeId === factor.nodeId);
    document.scenario.valueSources[factor.nodeId] = source === "model" ? { kind: "fitted_model", factorId }
      : source === "authored" ? { kind: "statistical_model", factorId }
      : attachment ? { kind: "preserve_rows", attachmentId: attachment.id } : { kind: "unassigned" };
    clearsLatents ||= source === "empirical" && !attachment;
  }
  if (clearsLatents) {
    document.scenario.runBindings = document.scenario.runBindings?.filter(binding => !binding.factorIds.some(id => factorIds.includes(id)));
  }
  document.updatedAt = new Date().toISOString();
  return document;
}

export function FactorSimulationControls({ document, nodeId, onCommit, hideSource = false }: {
  hideSource?: boolean;
  document: ModelDocument;
  nodeId: string;
  onCommit: (document: ModelDocument) => void;
}) {
  const factorIds = factorGenerationScope(document, nodeId);
  const factors = factorIds.flatMap(id => document.dgp.statisticalModel?.factors[id] ? [document.dgp.statisticalModel.factors[id]!] : []);
  const binding = document.scenario.runBindings?.find(candidate => candidate.factorIds.some(id => factorIds.includes(id)));
  const hasLatents = factors.some(factor => !document.data.attachments.some(attachment => attachment.nodeId === factor.nodeId));
  const source = document.scenario.valueSources?.[nodeId];
  const value = source?.kind === "fitted_model" ? "model" : source?.kind === "statistical_model" ? "authored" : "empirical";
  return <div className="factor-simulation-controls">
    {factors.length > 1 && <p className="muted">Applies to {factors.map(factor => document.graph.nodes.find(node => node.id === factor.nodeId)?.label ?? factor.nodeId).join(", ")} together.</p>}
    {!hideSource && <label className="generation-source compact-source-row"><span>Generate from</span>
      <select aria-label={`${nodeId} generation source`} value={value} onChange={event => onCommit(setFactorGenerationSource(document, factorIds, event.target.value as Source))}>
        <option value="empirical">{hasLatents ? "Observed rows / clear latent draws" : "Observed rows"}</option>
        <option value="authored">Authored working values</option>
        {binding && <option value="model">Fitted model</option>}
      </select>
    </label>}
    {binding && !binding.point && value === "model" && <details className="simulation-uncertainty"><summary>Parameter uncertainty</summary>
      <label className="field"><span>Generation uncertainty</span><select value={binding.realization} onChange={event => {
        const next = structuredClone(document);
        next.scenario.runBindings!.find(candidate => candidate.id === binding.id)!.realization = event.target.value as ParameterRealizationPolicy;
        next.updatedAt = new Date().toISOString();
        onCommit(next);
      }}><option value="posterior_draw_per_dataset">Draw once per generated dataset</option><option value="posterior_draw_per_row">Draw a coherent vector per row</option><option value="point">Posterior mean plug-in</option></select></label>
    </details>}
  </div>;
}
