import { calibratedMeasurementModel, measurementModelCandidate } from "@nudagitty/core";
import { useState } from "react";
import type { InferenceResponse, ModelDocument, StatisticalModelIntent } from "@nudagitty/core";
import { GraphFactorEditor, StatisticalRelationEditor } from "../editing/StatisticalModelEditor";
import { ResultNumber } from "../../shared/ResultNumber";

export function MeasurementModelReview({ document, onChange }: {
  document: ModelDocument;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const candidate = measurementModelCandidate(document);
  if (!candidate) return null;
  const { latent, readings } = candidate;
  const model = document.dgp.statisticalModel;
  const hasLaws = Object.keys(model?.factors ?? {}).length > 0;
  return <div className="measurement-model-review">
    <h3>{candidate.unmodeled.length ? "Choose measurement assumptions" : "Measurement assumptions"}</h3>
    {candidate.unmodeled.length ? <>
      <p>No distribution specified for {candidate.unmodeled.map(n => n.label || n.id).join(", ")}.</p>
      <p>A simple model treats both instruments as calibrated measurements of {latent.label}:</p>
      <div className="measurement-equations">{readings.map(node => <div key={node.id}>{node.label} = {latent.label} + error</div>)}</div>
      <ul>
        <li>Both sensitivities fixed at <b>1</b>, both offsets fixed at <b>0</b>. These are calibration assumptions, not estimates.</li>
        <li>A Normal distribution for {latent.label}; independent, zero-mean Normal errors for each reading.</li>
        <li>Rows are paired measurements from independent occasions.</li>
      </ul>
      <p>Estimate four quantities together: the latent mean and SD, and the two error SDs. Both free sensitivities and noise levels would need additional restrictions.</p>
      {hasLaws && <p>This replaces the existing laws and calibration for {Object.values(model!.factors).map(f => document.graph.nodes.find(n => n.id === f.nodeId)?.label ?? f.nodeId).join(", ")} and clears affected fits. To keep those choices, specify the missing distributions in their node editors instead.</p>}
      <button type="button" className="run-button" onClick={() => {
        try { onChange(calibratedMeasurementModel(document, { replaceExisting: hasLaws })); setError(null); }
        catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
      }}>{hasLaws ? "Replace with these assumptions" : "Use these assumptions"}</button>
      {error && <p role="alert">{error}</p>}
      <p className="muted">This specifies laws. It does not fit them or change the recorded readings. You can edit the assumptions afterward.</p>
    </> : <>
      <p>Fit the paired readings jointly. The latent law describes variation across occasions; each child law describes its reading conditional on the latent value.</p>
      <div className="measurement-equations">{[latent, ...readings].map(node => {
        const factor = Object.values(model!.factors).find(f => f.nodeId === node.id);
        return <div key={node.id}>{node.label}: {factor?.distribution.family ?? "no law"}{node.id !== latent.id ? ` given ${latent.label}` : " population"}</div>;
      })}</div>
      <ul className="measurement-calibration">{model!.parameters.filter(p => p.fixed !== undefined).map(p => <li key={p.id}>{p.label ?? p.id}: fixed at {String(p.fixed)}</li>)}</ul>
      <p>{model!.parameters.filter(p => p.fixed === undefined).length} quantities to estimate. Observations remain attached and unchanged.</p>
      <details className="measurement-assumption-editor"><summary>Edit assumptions</summary>
        <p>Changing a law or calibration retires the active fit. Refit before activating new model output.</p>
        {[latent, ...readings].map(node => <details key={node.id}><summary>{node.label} law</summary>
          {Object.values(model!.factors).some(f => f.nodeId === node.id)
            ? <GraphFactorEditor document={document} node={node} onAdd={() => {}} onChange={onChange} />
            : <p>Add this variable’s probability law on the canvas.</p>}
        </details>)}
        {candidate.edges.map(edge => <details key={edge.id}><summary>{latent.label} → {readings.find(n => n.id === edge.target)?.label}</summary><StatisticalRelationEditor document={document} edge={edge} onChange={onChange} /></details>)}
      </details>
    </>}
  </div>;
}

export function MeasurementLatentEstimates({ response, document }: { response: InferenceResponse; document: ModelDocument }) {
  const summaries = response.run.latentSummaries;
  if (!summaries?.length) return null;
  return <details className="measurement-latent-estimates">
    <summary>Inferred latent values · {summaries.length} rows</summary>
    <p>Latent estimates for recorded occasions. These are inferred values, not observations or new population draws.{response.run.method !== "metropolis" && " The 90% intervals condition on fitted parameters and exclude their uncertainty."}</p>
    <div className="measurement-latent-table"><table className="inference-result-table"><thead><tr><th>Included row</th><th>Latent variable</th><th>Mean</th><th>90% interval</th></tr></thead><tbody>
      {summaries.map(s => <tr key={`${s.variableId}:${s.row}`}><td>{s.row + 1}</td><td>{document.graph.nodes.find(n => n.id === s.variableId)?.label ?? s.variableId}</td><td><ResultNumber value={s.mean}>{s.mean.toFixed(3)}</ResultNumber></td><td><ResultNumber value={s.lower90}>{s.lower90.toFixed(3)}</ResultNumber> – <ResultNumber value={s.upper90}>{s.upper90.toFixed(3)}</ResultNumber></td></tr>)}
    </tbody></table></div>
  </details>;
}
