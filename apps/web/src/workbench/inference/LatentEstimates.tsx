import type { InferenceResponse, ModelDocument } from "@nudagitty/core";
import { ResultNumber } from "../../shared/ResultNumber";

export function LatentEstimates({ response, document }: { response: InferenceResponse; document: ModelDocument }) {
  const summaries = response.run.latentSummaries;
  if (!summaries?.length) return null;
  return <details className="measurement-latent-estimates">
    <summary>Inferred values · {summaries.length} rows</summary>
    <p>Inferred values, not recorded observations.{response.run.method !== "metropolis" && " 90% intervals exclude fitted-parameter uncertainty."}</p>
    <div className="measurement-latent-table"><table className="inference-result-table"><thead><tr><th>Included row</th><th>Latent variable</th><th>Mean</th><th>90% interval</th></tr></thead><tbody>
      {summaries.map(s => <tr key={`${s.variableId}:${s.row}`}><td>{s.row + 1}</td><td>{document.graph.nodes.find(n => n.id === s.variableId)?.label ?? s.variableId}</td><td><ResultNumber value={s.mean}>{s.mean.toFixed(3)}</ResultNumber></td><td><ResultNumber value={s.lower90}>{s.lower90.toFixed(3)}</ResultNumber> – <ResultNumber value={s.upper90}>{s.upper90.toFixed(3)}</ResultNumber></td></tr>)}
    </tbody></table></div>
  </details>;
}
