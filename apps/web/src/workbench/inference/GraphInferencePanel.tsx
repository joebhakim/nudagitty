import type { InferencePlan, InferenceRequest, ModelDocument, StatisticalModelIntent } from "@nudagitty/core";
import { applyDgpCommand, compileGraphInference, compileProbabilisticModel, createInferenceRunArtifact, gaussianMeasurementLikelihood, measurementModelCandidate } from "@nudagitty/core";
import { Check, FlaskConical, Play, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { runInferenceTask } from "./runInferenceTask";
import { MeasurementModelReview } from "./MeasurementModelReview";
import { saveInferenceResult } from "./runStore";
import { applyFit, fitResultModel } from "./fitResults";
import type { StoredInferenceResult } from "./runStore";
import { displayNodeName } from "../../shared/labels";

export function GraphInferencePanel(props: {
  document: ModelDocument;
  selectedNodeIds: string[];
  initialResult?: StoredInferenceResult;
  onCommit: (document: ModelDocument) => void;
  onComplete: (result: StoredInferenceResult) => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<InferencePlan["method"]>(props.initialResult?.response.run.method ?? "mle");
  const [seed, setSeed] = useState(props.document.scenario.seed || 1);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelJson, setModelJson] = useState(() => JSON.stringify(props.document.dgp.statisticalModel, null, 2));
  const [editorMessage, setEditorMessage] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const latestDocument = useRef(props.document);
  latestDocument.current = props.document;
  useEffect(() => () => pending.current?.abort(), []);
  const compilation = useMemo(() => {
    try {
      const value = compileGraphInference(props.document, props.selectedNodeIds);
      compileProbabilisticModel(value.model, value.data);
      return { value, error: null };
    } catch (caught) {
      return { value: null, error: caught instanceof Error ? caught.message : String(caught) };
    }
  }, [props.selectedNodeIds, props.document]);
  const measurement = useMemo(() => measurementModelCandidate(props.document), [props.document]);
  const needsMeasurementSetup = Boolean(measurement?.unmodeled.length);
  const marginal = useMemo(() => compilation.value ? gaussianMeasurementLikelihood(compilation.value.model, compilation.value.data) : null, [compilation.value]);
  const model = useMemo(() => compilation.value ? fitResultModel(props.document, compilation.value.model) : null, [compilation.value, props.document]);
  const inputs = model?.variables.filter(variable => variable.role === "input") ?? [];
  const latents = model?.variables.filter(variable => variable.role === "latent") ?? [];
  const unsupportedMethod = latents.length > 0 && !marginal && method !== "metropolis";
  const selectedLabels = props.selectedNodeIds.map(id => displayNodeName(props.document.graph.nodes.find(node => node.id === id)?.label ?? id));
  const title = selectedLabels.length ? selectedLabels.join(", ") : "selected variables";
  const hasLaws = Object.keys(props.document.dgp.statisticalModel?.factors ?? {}).length > 0;

  const execute = async () => {
    if (!compilation.value || unsupportedMethod || running) return;
    const controller = new AbortController();
    pending.current = controller;
    setRunning(true);
    setError(null);
    const plan: InferencePlan = {
      id: `${props.document.id}:${method}:${Date.now()}`, method, seed,
      optimization: { starts: 3, maxIterations: 3_000 },
      sampling: { chains: 4, warmup: 500, draws: 1_000, stepScale: 0.3 },
      predictive: { variableIds: compilation.value.model.variables.filter(variable => variable.role === "observed").map(variable => variable.id), draws: 50 },
      latentRetention: "summaries"
    };
    const request: InferenceRequest = {
      model: compilation.value.model, data: compilation.value.data, plan,
      selection: compilation.value.selection, compatibilitySignature: compilation.value.compatibilitySignature
    };
    try {
      // Independent observed factors get separate bindings, so editing one does not
      // invalidate another. Shared parameters and latent likelihoods remain joint.
      const parts = props.selectedNodeIds.length > 1 && latents.length === 0 && method === "mle"
        ? props.selectedNodeIds.map(id => compileGraphInference(props.document, [id])) : [];
      const seen = new Set<string>();
      const disjoint = parts.every(part => part.selection.parameterIds.every(id => {
        if (seen.has(id)) return false; seen.add(id); return true;
      }));
      const existingJoint = props.document.scenario.runBindings?.some(binding => binding.factorIds.length > 1 && binding.factorIds.some(id => compilation.value!.selection.factorIds.includes(id)));
      const requests: InferenceRequest[] = parts.length && disjoint && !existingJoint
        ? parts.map((part, i) => ({ ...part, plan: { ...plan, id: `${plan.id}:${i}`, predictive: { variableIds: part.selection.nodeIds, draws: 50 } } }))
        : [request];
      const results: StoredInferenceResult[] = [];
      for (const task of requests) {
        const response = await runInferenceTask(task, controller.signal);
        controller.signal.throwIfAborted();
        if (response.run.status === "failed") throw new Error(response.run.error ?? "Fitting failed. Check the model and try again.");
        if (response.run.diagnostics.converged === false) throw new Error("The fit did not converge; parameters were not activated.");
        const artifact = createInferenceRunArtifact(response.run, response.latentTrajectories);
        const result: StoredInferenceResult = {
          id: response.run.id, modelTitle: props.document.title, response, artifact,
          model: fitResultModel(props.document, task.model), datasetName: props.document.data.datasets[task.model.defaultDatasetId!]?.name
        };
        results.push(result);
      }
      let next = latestDocument.current;
      for (const result of results) next = applyFit(next, result);
      for (const result of results) await saveInferenceResult(result);
      controller.signal.throwIfAborted();
      props.onCommit(next);
      props.onComplete(results.at(-1)!);
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  };

  const changeModel = (model: StatisticalModelIntent) => {
    const result = applyDgpCommand(props.document, { kind: "set_statistical_model", model });
    if (!result.ok) { setError(result.conflict.message); return; }
    props.onCommit(result.document);
    setModelJson(JSON.stringify(result.document.dgp.statisticalModel, null, 2));
    setError(null);
  };
  const applyModelJson = () => {
    try {
      const model = JSON.parse(modelJson) as StatisticalModelIntent;
      const result = applyDgpCommand(props.document, { kind: "set_statistical_model", model });
      if (!result.ok) throw new Error(result.conflict.message);
      props.onCommit(result.document);
      setEditorMessage("Model updated.");
    } catch (caught) {
      setEditorMessage(caught instanceof Error ? caught.message : String(caught));
    }
  };

  return <div className={`explanation-overlay graph-inference-overlay${props.document.referenceDgp ? " facet-analyst comparison-inference" : ""}`} role="dialog" aria-modal="true" aria-label="Fit selected graph factors" onClick={props.onClose}>
    <div className="explanation-modal graph-inference-modal" onClick={event => event.stopPropagation()}>
      <div className="explanation-modal-header">
        <strong><FlaskConical size={16} />{props.document.referenceDgp ? "Analyst · " : ""}Fit {title}</strong>
        <button type="button" aria-label="Close inference" onClick={props.onClose}><X size={16} /></button>
      </div>
      <div className="graph-inference-body">
        {measurement && (needsMeasurementSetup ? <MeasurementModelReview document={props.document} onChange={changeModel} /> :
          <details className="fit-measurement-settings"><summary>Measurement assumptions</summary><MeasurementModelReview document={props.document} onChange={changeModel} /></details>)}
        {compilation.value && model ? <dl className="fit-scope">
          <dt>Outcome{selectedLabels.length > 1 ? "s" : ""}</dt><dd>{title}</dd>
          {inputs.length > 0 && <><dt>Given</dt><dd>{inputs.map(variable => variable.label ?? variable.id).join(", ")}</dd></>}
          {latents.length > 0 && <><dt>Latent</dt><dd>{latents.map(variable => variable.label ?? variable.id).join(", ")}</dd></>}
          <dt>Law{model.variables.filter(variable => variable.distribution).length > 1 ? "s" : ""}</dt>
          <dd>{model.variables.filter(variable => variable.distribution).map(variable => `${variable.label ?? variable.id}: ${variable.distribution!.family.replaceAll("_", " ")}`).join("; ")}</dd>
          <dt>Recorded table</dt><dd>{props.document.data.datasets[model.defaultDatasetId ?? ""]?.name ?? model.defaultDatasetId}</dd>
          <dt>Data</dt><dd>{compilation.value.selection.includedRows.toLocaleString()} rows · {compilation.value.selection.excludedRows.toLocaleString()} excluded</dd>
          <dt>Estimate</dt><dd>{model.parameters.filter(parameter => parameter.fixed === undefined).map(parameter => parameter.label ?? parameter.id).join(", ") || "All parameters fixed"}</dd>
        </dl> : !needsMeasurementSetup && <p className="run-error" role="alert"><TriangleAlert size={15} />{hasLaws ? compilation.error : "Choose a probability law in the variable editor before fitting."}</p>}
        <details className="inference-method-options">
          <summary>Method · {method === "metropolis" ? "Posterior" : method.toUpperCase()}</summary>
          <div className="method-tabs" role="tablist" aria-label="Inference method">
            {(["mle", "map", "metropolis"] as const).map(candidate => <button key={candidate} type="button" role="tab" aria-selected={method === candidate} disabled={running || (latents.length > 0 && !marginal && candidate !== "metropolis")} className={method === candidate ? "active" : ""} onClick={() => setMethod(candidate)}>{candidate === "metropolis" ? "Posterior" : candidate.toUpperCase()}</button>)}
          </div>
        </details>
        {unsupportedMethod && <p className="inference-warning">MLE and MAP are not implemented for this latent model. Posterior sampling is available under Method.</p>}
        {marginal && <p className="method-description">The readings are fitted jointly, integrating out {props.document.graph.nodes.find(node => node.id === marginal.latentId)?.label ?? marginal.latentId}.</p>}
        {measurement && latents.length > 0 && !marginal && <p className="inference-warning">Free sensitivities and noise levels with only two readings can leave this model unidentified. Posterior sampling does not resolve that by itself.</p>}
        <details className="inference-settings"><summary>Settings</summary>
          <fieldset disabled={running}>
            <label className="number-setting"><span>Seed</span><input type="number" value={seed} onChange={event => setSeed(Number(event.target.value))} /></label>
            <details className="inference-model-contract"><summary>Model JSON</summary>
              <textarea spellCheck={false} value={modelJson} onChange={event => setModelJson(event.target.value)} />
              <div className="editor-actions">
                <button type="button" className="secondary-button" onClick={() => { setModelJson(JSON.stringify(props.document.dgp.statisticalModel, null, 2)); setEditorMessage(null); }}><RotateCcw size={14} /> Reset</button>
                <button type="button" onClick={applyModelJson}><Check size={14} /> Apply model</button>
              </div>
              {editorMessage && <pre className="editor-message">{editorMessage}</pre>}
            </details>
          </fieldset>
        </details>
        <button type="button" className="run-button" disabled={running || !compilation.value || unsupportedMethod} onClick={() => void execute()}><Play size={17} />{running ? "Fitting…" : "Fit"}</button>
        {error && <p className="run-error" role="alert"><TriangleAlert size={15} />{error}</p>}
      </div>
    </div>
  </div>;
}
