import { compileGraphInference } from "@nudagitty/core";
import type { ModelDocument, ParameterRealizationPolicy } from "@nudagitty/core";

/** Keep the factors supplied by a joint fit together when switching generation. */
export function factorGenerationScope(document: ModelDocument, nodeId: string): string[] {
  const factor = Object.values(document.dgp.statisticalModel?.factors ?? {}).find(candidate => candidate.nodeId === nodeId);
  if (!factor) return [];
  const binding = document.scenario.runBindings?.find(candidate => candidate.factorIds.includes(factor.id));
  if (binding) return binding.factorIds;
  try { return compileGraphInference(document, [nodeId]).selection.factorIds; }
  catch { return [factor.id]; }
}

export function FactorSimulationControls({ document, nodeId, onCommit }: {
  document: ModelDocument;
  nodeId: string;
  onCommit: (document: ModelDocument) => void;
}) {
  const factorIds = factorGenerationScope(document, nodeId);
  const factors = factorIds.flatMap(id => document.dgp.statisticalModel?.factors[id] ? [document.dgp.statisticalModel.factors[id]!] : []);
  const binding = document.scenario.runBindings?.find(candidate => candidate.factorIds.some(id => factorIds.includes(id)));
  const source = document.scenario.valueSources?.[nodeId];
  const value = source?.kind === "fitted_model" ? "model" : source?.kind === "statistical_model" ? "authored" : "empirical";
  return <div className="factor-simulation-controls">
    {factors.length > 1 && <p className="muted">Applies to {factors.map(factor => document.graph.nodes.find(node => node.id === factor.nodeId)?.label ?? factor.nodeId).join(", ")} together.</p>}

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
