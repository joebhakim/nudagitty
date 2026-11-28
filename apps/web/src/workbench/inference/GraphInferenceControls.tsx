import { inspectManualEm, normalMixtureGraph, stepManualEm } from "@nudagitty/core";
import type { InferencePlan, InferenceRequest, ModelDocument, StatisticalModelIntent } from "@nudagitty/core";
import { applyDgpCommand, compileProbabilisticModel, createInferenceRunArtifact, gaussianMeasurementLikelihood, statisticalFactorParameterIds, expressionParameterIds } from "@nudagitty/core";
import { Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { runInferenceTask } from "./runInferenceTask";
import { saveInferenceResult } from "./runStore";
import { applyFit, fitResultModel, compileFitSelection, selectedFit } from "./fitResults";
import type { StoredInferenceResult } from "./runStore";
import { displayNodeName } from "../../shared/labels";
import { ParameterEditor, StatisticalFitSettings } from "../editing/StatisticalModelEditor";

function StandardGraphInferenceControls(props: {
  document: ModelDocument;
  selectedNodeIds: string[];
  results?: StoredInferenceResult[];
  initialMethod?: InferencePlan["method"];
  onCommit: (document: ModelDocument) => void;
  onEditNode?: (nodeId: string) => void;
  onComplete: (result: StoredInferenceResult) => void;
}) {
  const scopeKey = `${props.document.id}:${JSON.stringify([...props.selectedNodeIds].sort())}`;
  const [methods, setMethods] = useState<Record<string, InferencePlan["method"]>>({});
  const previousMethods = [...new Set(props.selectedNodeIds.flatMap(id => {
    const result = selectedFit(props.results ?? [], id, props.document);
    return result ? [result.response.run.method] : [];
  }))];
  const mixedMethods = previousMethods.length > 1 && !methods[scopeKey];
  const method = methods[scopeKey] ?? (previousMethods.length === 1 ? previousMethods[0]! : props.initialMethod ?? "mle");
  const setMethod = (value: InferencePlan["method"]) => setMethods(previous => ({ ...previous, [scopeKey]: value }));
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
      const values = compileFitSelection(props.document, props.selectedNodeIds, method);
      values.forEach(value => compileProbabilisticModel(value.model, value.data));
      return { value: values[0]!, values, error: null };
    } catch (caught) {
      return { value: null, values: [], error: caught instanceof Error ? caught.message : String(caught) };
    }
  }, [props.selectedNodeIds, props.document, method]);
  const marginal = useMemo(() => compilation.value ? gaussianMeasurementLikelihood(compilation.value.model, compilation.value.data) : null, [compilation.value]);
  const model = useMemo(() => compilation.value ? fitResultModel(props.document, compilation.value.model) : null, [compilation.value, props.document]);
  const variables = compilation.values.flatMap(value => value.model.variables);
  const inputs = [...new Map(variables.filter(variable => variable.role === "input" && !props.selectedNodeIds.includes(variable.id)).map(v => [v.id, v])).values()];
  const latents = [...new Map(variables.filter(variable => variable.role === "latent").map(v => [v.id, v])).values()];
  const unsupportedMethod = latents.length > 0 && !marginal && method !== "metropolis";
  const normalMeasurement = latents.length === 1 && latents[0]?.distribution?.family === "normal" &&
    variables.filter(v => v.role === "observed").every(v => v.distribution?.family === "normal");
  const missingNode = props.document.graph.nodes.find(node => compilation.error === `${node.id}: distribution missing.`);
  const requiredNode = missingNode ?? props.document.graph.nodes.find(node => compilation.error === `${node.id}: select this latent variable to estimate its parameters.` ||
    compilation.error === `${node.id}: select this variable too; its model shares estimated parameters.`);
  const selectedLabels = props.selectedNodeIds.map(id => displayNodeName(props.document.graph.nodes.find(node => node.id === id)?.label ?? id));
  const title = selectedLabels.length ? selectedLabels.join(", ") : "selected variables";
  const canFitMarginal = requiredNode && !props.selectedNodeIds.includes(requiredNode.id) && !props.document.data.attachments.some(a => a.nodeId === requiredNode.id) &&
    props.selectedNodeIds.length === 1 && props.document.data.attachments.some(a => a.nodeId === props.selectedNodeIds[0]) &&
    Object.values(props.document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === props.selectedNodeIds[0] && f.form && f.conditionalOn.length > 0);
  const selectionIssue = missingNode ? `${displayNodeName(missingNode.label || missingNode.id)} needs a distribution.` : requiredNode
    ? `Select ${displayNodeName(requiredNode.label || requiredNode.id)} too: its parameters must be estimated jointly.`
    : compilation.error === "Select observed variables to fit alongside the latent variables."
      ? "No selected variable has observed rows. Select observed measurements alongside the latent variable."
      : compilation.error;
  const noRecordedData = props.document.data.attachments.length === 0;
  const compilationIssue = noRecordedData ? "No recorded data. Import a table, or use Data → Keep sample → Use table for fitting and Data."
    : selectionIssue && `${selectionIssue}${canFitMarginal ? ` To fit ${title} alone, choose “Use marginal model”.` : ""}`;
  const measurements = variables.filter(v => v.role === "observed");
  const freeCalibrations = measurements.filter(v => v.distribution?.family === "normal" && [...expressionParameterIds(v.distribution.location)]
    .some(id => compilation.value?.model.parameters.find(p => p.id === id)?.fixed === undefined));
  const methodIssue = !unsupportedMethod ? null : !normalMeasurement ? `${method.toUpperCase()}: not implemented for this latent model.`
    : measurements.length < 2 ? `This latent ${method.toUpperCase()} fitter needs at least two observed measurements selected with ${displayNodeName(latents[0]!.label ?? latents[0]!.id)}.`
    : freeCalibrations.length ? `This latent ${method.toUpperCase()} fitter requires fixed offsets and sensitivities for ${freeCalibrations.map(v => displayNodeName(v.label ?? v.id)).join(", ")}. Set α and β in Settings → Parameter constraints and priors.`
    : `This latent ${method.toUpperCase()} fitter supports a Normal latent root and linear Normal measurements with fixed offsets, nonzero fixed sensitivities and constant SDs. This specification is not supported.`;
  const mixedMethodIssue = mixedMethods ? "Different previous methods · choose a method in Settings." : null;
  const blockedReason = running ? "A fit is already running. Wait for it to finish." : compilationIssue || methodIssue || mixedMethodIssue || undefined;

  const execute = async () => {
    if (!compilation.value || unsupportedMethod || mixedMethods || running) return;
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
    try {
      const requests: InferenceRequest[] = compilation.values.map((part, i) => ({ ...part,
        plan: { ...plan, id: `${plan.id}:${i}`, predictive: { variableIds: part.model.variables.filter(v => v.role === "observed").map(v => v.id), draws: 50 } }
      }));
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
      // IndexedDB writes yield: validate again so a concurrent edit cannot be overwritten.
      next = latestDocument.current;
      for (const result of results) next = applyFit(next, result);
      props.onCommit(next);
      props.onComplete(results.at(-1)!);
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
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

  const selectionKey = props.selectedNodeIds.join("\0");
  useEffect(() => { pending.current?.abort(); setRunning(false); setError(null); }, [props.document.id, selectionKey]);
  useEffect(() => { setModelJson(JSON.stringify(props.document.dgp.statisticalModel, null, 2)); }, [props.document.dgp.statisticalModel]);
  const parameters = [...new Map(compilation.values.flatMap(value => value.model.parameters.map(p => [p.id, p] as const))).values()];
  const statisticalModel = props.document.dgp.statisticalModel;
  const selectedParameters = new Set(Object.values(statisticalModel?.factors ?? {}).filter(f => props.selectedNodeIds.includes(f.nodeId)).flatMap(f => [...statisticalFactorParameterIds(f)]));
  const editableParameters = statisticalModel?.parameters.filter(p => selectedParameters.has(p.id)) ?? [];
  const count = parameters.filter(parameter => parameter.fixed === undefined).length;
  const fixedCount = parameters.length - count;
  return <section className="graph-inference-controls" aria-label={`Fit ${title}`}>
    <strong>Fit to recorded data</strong>
    {compilation.value && <div className="fit-scope-compact">
      {compilation.values.length > 1 ? <details><summary>{compilation.values.length} separate fits</summary>
        {compilation.values.map(value => <div key={value.model.id}>{value.selection.nodeIds.map(id => props.document.graph.nodes.find(n => n.id === id)?.label ?? id).join(", ")}: {value.selection.includedRows} rows · {value.selection.excludedRows} excluded</div>)}
      </details> : <span>{compilation.value.selection.includedRows.toLocaleString()} {inputs.length + model!.variables.filter(v => v.role === "observed").length > 1 ? "paired " : ""}rows · {compilation.value.selection.excludedRows} excluded</span>}
      <span>{count} estimated · {fixedCount} fixed</span>
      {inputs.length > 0 && <span>Inputs: {inputs.map(v => v.label ?? v.id).join(", ")}</span>}
      {latents.length > 0 && <span>{marginal ? "Integrate" : "Latent"}: {latents.map(v => v.label ?? v.id).join(", ")}</span>}
      {marginal && <span>Independent Normal residuals</span>}
    </div>}
    {!compilation.value && <p className="fit-issue" role="status">
      {compilationIssue}
      {!noRecordedData && requiredNode && props.onEditNode && <> <button type="button" onClick={() => props.onEditNode!(requiredNode.id)}>
        {props.selectedNodeIds.includes(requiredNode.id) ? "Edit" : "Add to selection"}
      </button></>}
    </p>}
    {methodIssue && <p className="fit-issue" role="status">{methodIssue}</p>}
    {mixedMethodIssue && <p className="fit-issue">{mixedMethodIssue}</p>}
    <details className="inference-settings"><summary>Settings · {mixedMethods ? "Choose method" : method === "metropolis" ? "Posterior" : method.toUpperCase()}</summary>
      <fieldset disabled={running} title={running ? "Wait for the current fit to finish before editing its settings." : undefined}>
        <label className="field"><span>Method</span><select aria-label="Inference method" value={mixedMethods ? "" : method} onChange={event => setMethod(event.target.value as InferencePlan["method"])}>
          {mixedMethods && <option value="" disabled>Choose method…</option>}
          <option value="mle">MLE</option><option value="map">MAP</option><option value="metropolis">Posterior</option>
        </select></label>
        <label className="field"><span>Seed</span><input type="number" value={seed} onChange={event => setSeed(Number(event.target.value))} /></label>
        {statisticalModel && <StatisticalFitSettings model={statisticalModel} parameters={editableParameters} onChange={model => {
          const result = applyDgpCommand(props.document, { kind: "set_statistical_model", model });
          if (result.ok) props.onCommit(result.document); else setError(result.conflict.message);
        }} />}
        <details className="inference-model-contract"><summary>Model JSON</summary>
          <textarea aria-label="Model JSON" spellCheck={false} value={modelJson} onChange={event => setModelJson(event.target.value)} />
          <div className="editor-actions"><button type="button" onClick={() => { setModelJson(JSON.stringify(props.document.dgp.statisticalModel, null, 2)); setEditorMessage(null); }}>Reset</button>
            <button type="button" onClick={applyModelJson}>Apply model</button></div>
          {editorMessage && <p role="status">{editorMessage}</p>}
        </details>
      </fieldset>
    </details>
    <button type="button" className="run-button" disabled={Boolean(blockedReason)} title={blockedReason} aria-description={blockedReason} onClick={() => void execute()}>
      <Play size={15} />{running ? `Fitting ${title}…` : `Fit ${title}`}
    </button>
    {error && <p className="fit-issue" role="alert">{error}</p>}
  </section>;
}

/** Supported manual models use the canvas controls, not a second disabled fitter. */
export function GraphInferenceControls(props: Parameters<typeof StandardGraphInferenceControls>[0]) {
  const spec = Object.values(props.document.dgp.statisticalModel?.factors ?? {}).map(f => normalMixtureGraph(props.document.dgp.statisticalModel, f.nodeId))
    .find(s => s && props.selectedNodeIds.some(id => id === s.observedId || id === s.latentId));
  if (!spec) return <StandardGraphInferenceControls {...props} />;
  const ids = [spec.latentId, spec.observedId];
  const current = props.document.scenario.runBindings?.find(b => b.em && b.factorIds.includes(spec.factorIds[1]!));
  if (current) return <ManualEmSettings {...props} nodeIds={ids} />;
  const missing = ids.find(id => !props.selectedNodeIds.includes(id));
  if (missing) return <button type="button" onClick={() => props.onEditNode?.(missing)}>Select {missing} too for EM</button>;
  const state = inspectManualEm(props.document, ids);
  return <span title={state.error ?? undefined}><button type="button" disabled={state.error !== null} onClick={() => props.onCommit(stepManualEm(props.document, ids, "initialize"))}>Step EM on canvas</button>{state.error && <small role="status">{state.error}</small>}</span>;
}

function ManualEmSettings(props: Parameters<typeof StandardGraphInferenceControls>[0] & { nodeIds: string[] }) {
  const [error, setError] = useState<string | null>(null);
  const state = inspectManualEm(props.document, props.nodeIds);
  if (state.error !== null) return <small role="status">{state.error}</small>;
  const model = structuredClone(props.document.dgp.statisticalModel!);
  for (const p of model.parameters) if (p.fixed === undefined && state.point[p.id]) p.initial = state.point[p.id];
  const change = (changed: StatisticalModelIntent) => {
    try {
      const result = applyDgpCommand(props.document, { kind: "set_statistical_model", model: changed });
      if (!result.ok) throw new Error(result.conflict.message);
      props.onCommit(stepManualEm(result.document, props.nodeIds, "initialize")); setError(null);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  return <>
    <small className="muted">Fit · EM on canvas · <code>{props.nodeIds.join(", ")}</code></small>
    <details className="inference-settings"><summary>Settings · MLE</summary>
      {model.parameters.filter(p => state.spec.parameterIds.includes(p.id)).map(p => <details key={p.id}><summary>{p.label}{p.fixed !== undefined ? " · fixed" : ""}</summary>
        <ParameterEditor parameter={p} model={model} onChange={change} showPrior={false} />
      </details>)}
      {model.parameters.some(p => p.prior && state.spec.parameterIds.includes(p.id)) && <small>MLE does not use priors.</small>}
      {error && <small role="alert">{error}</small>}
      <details><summary>Posterior fitting</summary><StandardGraphInferenceControls {...props} selectedNodeIds={props.nodeIds} initialMethod="metropolis" /></details>
    </details>
  </>;
}
