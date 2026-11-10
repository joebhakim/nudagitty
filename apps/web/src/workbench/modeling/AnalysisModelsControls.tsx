import type { AnalysisPlan, ModelDocument } from "@nudagitty/core";
import { NodeText } from "../../shared/NodeNames";

export function AnalysisModelsControls(props: {
  document: ModelDocument; plan: AnalysisPlan; onChange: (plan: AnalysisPlan) => void;
  onOpen: (id: string) => void; onFit: (ids: string[]) => void;
}) {
  const { plan, document } = props;
  const ids = [...plan.treatments, plan.outcome];
  const canvas = plan.modelSource === "canvas";
  const ready = ids.every(id => Object.values(document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === id));
  return <section className="output-box analysis-model-controls" aria-label="Analysis models">
    <header className="output-section-header"><strong>Analysis models</strong>
      <select aria-label="Analysis model source" value={canvas ? "canvas" : "legacy"} onChange={event => props.onChange({ ...plan, modelSource: event.target.value as "canvas" | "legacy" })}>
        <option value="canvas">Canvas models</option><option value="legacy">Legacy analysis settings</option>
      </select>
    </header>
    {canvas ? <>
      <div className="analysis-model-actions">{ids.map(id => <button key={id} type="button" onClick={() => props.onOpen(id)}><NodeText>{id}</NodeText> model</button>)}
        <button type="button" disabled={!ready} onClick={() => props.onFit(ids)}>Fit analysis models</button></div>
      <small>{ready ? "Fixed or fitted canvas parameters · edits require refitting · no clipping" : "Specify the treatment and outcome models on their nodes, then fit them here."}</small>
    </> : <small>Outcome specification in the method details; treatment probabilities from joint covariate bins. These settings are separate from the canvas models. Smoothing is explicit; clipping is off.</small>}
    <label className="analysis-ipw-normalization">IPW normalization <select aria-label="IPW normalization" value={plan.ipwNormalization ?? "hajek"} onChange={event => props.onChange({ ...plan, ipwNormalization: event.target.value as "hajek" | "horvitz_thompson" })}>
      <option value="hajek">Hájek · divide by arm weight</option><option value="horvitz_thompson">Horvitz–Thompson · divide by population weight</option>
    </select></label>
  </section>;
}
