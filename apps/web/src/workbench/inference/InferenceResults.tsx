import type { InferenceResponse, ModelDocument, ProbabilisticModel } from "@nudagitty/core";
import { LatentEstimates } from "./LatentEstimates";
import { PredictiveHistogram } from "./PredictiveHistogram";
import { ResultNumber } from "../../shared/ResultNumber";

export function InferenceResults({ response, document, model, datasetName, active = true }: {
  response: InferenceResponse;
  document: ModelDocument;
  model?: ProbabilisticModel;
  datasetName?: string;
  active?: boolean;
}) {
  const { run } = response;
  const observed = model?.variables.filter(variable => variable.observation);
  const label = (id: string) => model?.variables.find(variable => variable.id === id)?.label ?? id;
  const estimateName = (parameterId: string, index: number, fallback: string) => {
    for (const variable of model?.variables ?? []) {
      if (variable.distribution?.family !== "categorical") continue;
      const categoryIndex = variable.distribution.probabilities.findIndex(p => p.kind === "parameter"
        && p.parameterId === parameterId && (p.index?.kind === "constant" ? p.index.value : p.index ? -1 : 0) === index);
      const category = document.graph.nodes.find(node => node.id === variable.id)?.variable.categories[categoryIndex];
      if (category !== undefined) return `${label(variable.id)} · P(${category})`;
    }
    const parameter = model?.parameters.find(p => p.id === parameterId);
    return (parameter?.label ?? fallback) + (parameter && (parameter.size ?? 1) > 1 ? ` [${index + 1}]` : "");
  };
  return <div className="inference-results">
    {run.selection && <details className="fit-sample"><summary>{run.selection.includedRows.toLocaleString()} {(observed?.length ?? 0) > 1 ? "paired " : ""}rows · {run.selection.excludedRows} excluded</summary>
      <p>{datasetName}</p><p>{observed?.map(variable => label(variable.id)).join(", ")} · independent rows</p>
    </details>}
    <table className="inference-result-table fit-estimates"><thead><tr><th>Parameter</th><th>Estimate</th></tr></thead><tbody>
      {run.estimates.filter(estimate => model?.parameters.find(p => p.id === estimate.parameterId)?.fixed === undefined).map(estimate => {
        return <tr key={`${estimate.parameterId}:${estimate.index}`}>
          <td title={estimate.parameterId}>{estimateName(estimate.parameterId, estimate.index, estimate.label)}</td>
          <td><ResultNumber value={estimate.value}>{estimate.value.toPrecision(5)}</ResultNumber></td>
        </tr>;
      })}
    </tbody></table>
    <details className="fit-uncertainty"><summary>Uncertainty and checks</summary>
      <table className="inference-result-table"><thead><tr><th>Parameter</th><th>{run.method === "metropolis" ? "90% interval" : "SE (approx.)"}</th></tr></thead><tbody>
        {run.estimates.map(estimate => { const p = model?.parameters.find(p => p.id === estimate.parameterId); return <tr key={`${estimate.parameterId}:${estimate.index}`}><td>{estimateName(estimate.parameterId, estimate.index, estimate.label)}</td><td>
          {p?.fixed !== undefined ? "Fixed" : estimate.lower90 !== undefined ? <><ResultNumber value={estimate.lower90}>{estimate.lower90?.toPrecision(3) ?? "—"}</ResultNumber> – <ResultNumber value={estimate.upper90}>{estimate.upper90?.toPrecision(3) ?? "—"}</ResultNumber></> : <ResultNumber value={estimate.standardDeviation}>{estimate.standardDeviation?.toPrecision(3) ?? "—"}</ResultNumber>}
        </td></tr>; })}
      </tbody></table>
    {run.diagnostics.warnings.map(warning => <p className="inference-warning" key={warning}>{warning}</p>)}
    {run.error && <p className="inference-warning">{run.error}</p>}
    {active && response.predictive?.series.length ? <details className="fit-model-checks">
      <summary>Model checks</summary>
      <p>{response.predictive.kind === "posterior_predictive" ? "Replications include posterior parameter uncertainty." : "Replications use the fitted parameter estimates."} Compared with the rows used for fitting.</p>
      {response.predictive.series.map(series => <article className="graph-predictive-card" key={series.variableId}>
        <h4>{label(series.variableId)}</h4>
        <PredictiveHistogram series={series} />
        <div className="predictive-means"><span>Observed mean <strong><ResultNumber value={series.observedMean}>{series.observedMean?.toFixed(3) ?? "—"}</ResultNumber></strong></span><span>Replicated mean range <strong>{series.replicatedMeans.length ? <>
          <ResultNumber value={Math.min(...series.replicatedMeans)}>{Math.min(...series.replicatedMeans).toFixed(3)}</ResultNumber>–<ResultNumber value={Math.max(...series.replicatedMeans)}>{Math.max(...series.replicatedMeans).toFixed(3)}</ResultNumber>
        </> : "—"}</strong></span></div>
      </article>)}
    </details> : null}
    </details>
    {active && run.latentSummaries && <LatentEstimates response={response} document={document} />}
  </div>;
}
