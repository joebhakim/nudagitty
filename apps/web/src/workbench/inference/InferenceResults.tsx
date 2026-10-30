import type { InferenceResponse, ModelDocument, ProbabilisticModel } from "@nudagitty/core";
import type { ReactNode } from "react";
import { MeasurementLatentEstimates } from "./MeasurementModelReview";
import { PredictiveHistogram } from "./PredictiveHistogram";

export function InferenceResults({ response, document, model, datasetName, children }: {
  response: InferenceResponse;
  document: ModelDocument;
  model?: ProbabilisticModel;
  datasetName?: string;
  children?: ReactNode;
}) {
  const { run } = response;
  const observed = model?.variables.filter(variable => variable.observation);
  const label = (id: string) => model?.variables.find(variable => variable.id === id)?.label ?? id;
  return <div className="inference-results">
    {run.selection && <div className="fit-sample">
      <p><strong>{run.selection.includedRows.toLocaleString()} rows used</strong> · {run.selection.excludedRows.toLocaleString()} incomplete rows excluded</p>
      {datasetName && <p>Data: {datasetName}</p>}
      {observed && <p>Uses: {observed.map(variable => label(variable.id)).join(", ")}</p>}
      <p>{(observed?.length ?? run.selection.attachmentIds.length) > 1 ? "Columns matched by row. " : ""}Rows treated as independent.</p>
    </div>}
    <table className="inference-result-table"><thead><tr><th>Parameter</th><th>Estimate</th><th>{run.method === "metropolis" ? "90% interval" : "SE (approx.)"}</th></tr></thead><tbody>
      {run.estimates.map(estimate => {
        const parameter = model?.parameters.find(candidate => candidate.id === estimate.parameterId);
        const name = parameter?.label ?? estimate.label;
        return <tr key={`${estimate.parameterId}:${estimate.index}`}>
          <td title={estimate.parameterId}>{name}{parameter && (parameter.size ?? 1) > 1 ? ` [${estimate.index + 1}]` : ""}</td>
          <td>{estimate.value.toPrecision(5)}</td>
          <td>{parameter?.fixed !== undefined ? "Fixed" : estimate.lower90 !== undefined ? `${estimate.lower90.toPrecision(3)}–${estimate.upper90?.toPrecision(3)}` : estimate.standardDeviation?.toPrecision(3) ?? "—"}</td>
        </tr>;
      })}
    </tbody></table>
    {run.latentSummaries && <MeasurementLatentEstimates response={response} document={document} />}
    {run.diagnostics.warnings.map(warning => <p className="inference-warning" key={warning}>{warning}</p>)}
    {run.error && <p className="inference-warning">{run.error}</p>}
    {children}
    {response.predictive?.series.length ? <details className="fit-model-checks" open>
      <summary>Model checks</summary>
      <p>{response.predictive.kind === "posterior_predictive" ? "Replications include posterior parameter uncertainty." : "Replications use the fitted parameter estimates."} Compared with the rows used for fitting.</p>
      {response.predictive.series.map(series => <article className="graph-predictive-card" key={series.variableId}>
        <h4>{label(series.variableId)}</h4>
        <PredictiveHistogram series={series} />
        <div className="predictive-means"><span>Observed mean <strong>{series.observedMean?.toFixed(3) ?? "—"}</strong></span><span>Replicated mean range <strong>{series.replicatedMeans.length ? `${Math.min(...series.replicatedMeans).toFixed(3)}–${Math.max(...series.replicatedMeans).toFixed(3)}` : "—"}</strong></span></div>
      </article>)}
    </details> : <p className="fit-checks-empty">No model checks saved with this run.</p>}
  </div>;
}
