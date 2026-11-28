import type { ModelDocument, ParameterRealizationPolicy } from "@nudagitty/core";

export function FactorSimulationControls({ document, nodeId, onCommit }: {
  document: ModelDocument;
  nodeId: string;
  onCommit: (document: ModelDocument) => void;
}) {
  const factor = Object.values(document.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === nodeId);
  const binding = factor && document.scenario.runBindings?.find(candidate => candidate.factorIds.includes(factor.id));
  if (!binding || binding.point) return null;
  const factors = binding.factorIds.flatMap(id => document.dgp.statisticalModel?.factors[id] ? [document.dgp.statisticalModel.factors[id]!] : []);
  return <div className="factor-simulation-controls">
    <details className="simulation-uncertainty"><summary>DGP parameter uncertainty</summary>
      {factors.length > 1 && <p className="muted">Shared parameter draws: {factors.map(factor => document.graph.nodes.find(node => node.id === factor.nodeId)?.label ?? factor.nodeId).join(", ")}. Each variable keeps its own Data/DGP choice.</p>}
      <label className="field"><span>Parameter values</span><select value={binding.realization} onChange={event => {
        const next = structuredClone(document);
        next.scenario.runBindings!.find(candidate => candidate.id === binding.id)!.realization = event.target.value as ParameterRealizationPolicy;
        next.updatedAt = new Date().toISOString();
        onCommit(next);
      }}><option value="posterior_draw_per_dataset">Draw once per generated dataset</option><option value="posterior_draw_per_row">Draw a coherent vector per row</option><option value="point">Posterior mean plug-in</option></select></label>
    </details>
  </div>;
}
