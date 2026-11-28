import type { AnalysisPlan, ModelDocument } from "@nudagitty/core";
import { canvasEstimationModels } from "@nudagitty/core";
import { useMemo } from "react";
import { NodeText } from "../../shared/NodeNames";
import { EstimatorModelInputs } from "./EstimatorModelInputs";

export function AnalysisModelsControls(props: {
  document: ModelDocument; plan: AnalysisPlan; onChange: (plan: AnalysisPlan) => void;
  onOpen: (id: string) => void; onFit: (ids: string[]) => void;
}) {
  const { plan, document } = props;
  const ids = [...plan.treatments, plan.outcome];
  const canvas = plan.modelSource === "canvas";
  const models = useMemo(() => canvas ? canvasEstimationModels(document, plan.treatments, plan.outcome) : null,
    [canvas, document, plan.treatments, plan.outcome]);
  const selected = plan.view.kind === "adjusted" ? plan.view.covariates.map(c => c.nodeId) : undefined;
  const ready = ids.every(id => Object.values(document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === id));
  return <section className="output-box analysis-model-controls" aria-label="Analysis models">
    <header className="output-section-header"><strong>Estimator models</strong>
      <select aria-label="Analysis model source" value={canvas ? "canvas" : "legacy"} onChange={event => props.onChange({ ...plan, modelSource: event.target.value as "canvas" | "legacy" })}>
        <option value="canvas">Canvas models</option><option value="legacy">Legacy analysis settings</option>
      </select>
    </header>
    {canvas ? <>
      {ids.map(id => <div className="analysis-estimator-model" key={id}>
        <button type="button" onClick={() => props.onOpen(id)}><NodeText>{id}</NodeText> model</button>
        <small>{id === plan.outcome ? "Outcome regression · AIPW" : "IPW · matching · g-estimation · AIPW"}</small>
        <EstimatorModelInputs specification={(id === plan.outcome ? models?.outcome : models?.propensity)?.specification} selected={selected} endpoints={ids} />
      </div>)}
      <div className="analysis-model-actions"><button type="button" disabled={!ready} onClick={() => props.onFit(ids)}>Edit analysis models</button></div>
      <small>{ready ? "Fixed or fitted canvas parameters · edits require refitting · no clipping" : "Specify and fit the selected models in the editor."}</small>
    </> : <small>Outcome specification in the method details; treatment probabilities from the selected exact values or bin cutpoints. These settings are separate from the canvas models. Smoothing is explicit; clipping is off.</small>}
    <label className="analysis-ipw-normalization">IPW normalization <select aria-label="IPW normalization" value={plan.ipwNormalization ?? "hajek"} onChange={event => props.onChange({ ...plan, ipwNormalization: event.target.value as "hajek" | "horvitz_thompson" })}>
      <option value="hajek">Hájek · divide by arm weight</option><option value="horvitz_thompson">Horvitz–Thompson · divide by population weight</option>
    </select></label>
  </section>;
}
