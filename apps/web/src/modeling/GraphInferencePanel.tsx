import { Check, FlaskConical, Play, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  PROBABILISTIC_EXAMPLES,
  applyDgpCommand,
  bindInferenceRun,
  compileGraphInference,
  createInferenceRunArtifact,
  probabilisticModelToGraphDocument,
  runInference,
  statisticalModelFromEquationDgp
} from "@nudagitty/core";
import type {
  GraphDocumentV3,
  InferencePlan,
  InferenceRequest,
  InferenceResponse,
  ParameterRealizationPolicy,
  StatisticalModelIntent
} from "@nudagitty/core";
import type { InferenceWorkerMessage } from "../inference.worker";
import { saveInferenceResult } from "./runStore";
import { PredictiveHistogram } from "./PredictiveHistogram";

async function runOffThread(request: InferenceRequest): Promise<InferenceResponse> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../inference.worker.ts", import.meta.url), { type: "module" });
    const timer = window.setTimeout(() => { worker.terminate(); reject(new Error("Inference worker timed out.")); }, 120_000);
    worker.onmessage = (event: MessageEvent<InferenceWorkerMessage>) => {
      window.clearTimeout(timer);
      worker.terminate();
      event.data.ok ? resolve(event.data.response) : reject(new Error(event.data.error));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      window.clearTimeout(timer);
      worker.terminate();
      reject(new Error(event.message || "Inference worker failed."));
    };
    worker.postMessage(request);
  });
}

export function GraphInferencePanel(props: {
  document: GraphDocumentV3;
  selectedNodeIds: string[];
  onCommit: (document: GraphDocumentV3) => void;
  onOpenDocument: (document: GraphDocumentV3, selectedNodeIds: string[]) => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<InferencePlan["method"]>("mle");
  const [seed, setSeed] = useState(props.document.scenario.seed || 1);
  const [running, setRunning] = useState(false);
  const [response, setResponse] = useState<InferenceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeNodeIds, setActiveNodeIds] = useState(() => props.selectedNodeIds.slice());
  const [realization, setRealization] = useState<ParameterRealizationPolicy>("posterior_draw_per_dataset");
  const [templateId, setTemplateId] = useState(PROBABILISTIC_EXAMPLES.find((example) => example.id === "old-faithful-joint")?.id ?? PROBABILISTIC_EXAMPLES[0]!.id);
  const [modelJson, setModelJson] = useState(() => JSON.stringify(props.document.dgp.statisticalModel, null, 2));
  const [editorMessage, setEditorMessage] = useState<string | null>(null);
  useEffect(() => {
    setActiveNodeIds(props.selectedNodeIds.slice());
    setModelJson(JSON.stringify(props.document.dgp.statisticalModel, null, 2));
    setEditorMessage(null);
    setResponse(null);
  }, [props.document.id]);
  const compilation = useMemo(() => {
    try {
      return { value: compileGraphInference(props.document, activeNodeIds), error: null };
    } catch (caught) {
      return { value: null, error: caught instanceof Error ? caught.message : String(caught) };
    }
  }, [activeNodeIds, props.document]);
  const hasLatents = compilation.value?.model.variables.some((variable) => variable.role === "latent") ?? false;

  const execute = async () => {
    if (!compilation.value) return;
    setRunning(true);
    setError(null);
    const plan: InferencePlan = {
      id: `${props.document.id}:${method}:${Date.now()}`,
      method,
      seed,
      optimization: { starts: 3, maxIterations: 3_000 },
      sampling: { chains: 4, warmup: 500, draws: 1_000, stepScale: 0.3 },
      predictive: { variableIds: compilation.value.selection.nodeIds, draws: 50 },
      latentRetention: "summaries"
    };
    const request: InferenceRequest = {
      model: compilation.value.model,
      data: compilation.value.data,
      plan,
      selection: compilation.value.selection,
      compatibilitySignature: compilation.value.compatibilitySignature
    };
    try {
      let result: InferenceResponse;
      try { result = await runOffThread(request); }
      catch (workerError) {
        console.warn("Inference worker unavailable; using same-thread fallback.", workerError);
        result = runInference(request);
      }
      const artifact = createInferenceRunArtifact(result.run, result.latentTrajectories);
      await saveInferenceResult({ id: result.run.id, modelTitle: props.document.title, response: result, artifact });
      setResponse(result);
      if (result.run.draws.length === 0) setRealization("point");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRunning(false);
    }
  };

  const useRun = () => {
    if (!response?.run.selection || !response.run.compatibilitySignature) return;
    const artifact = createInferenceRunArtifact(response.run, response.latentTrajectories);
    const bound = bindInferenceRun(
      props.document,
      response.run,
      response.run.selection,
      response.run.compatibilitySignature,
      artifact.hash,
      response.run.draws.length > 0 ? realization : "point"
    );
    if (!bound.ok) { setError(bound.conflict ?? "The run could not be activated."); return; }
    props.onCommit(bound.document);
  };

  const useAuthored = () => {
    if (!compilation.value) return;
    const document = structuredClone(props.document);
    document.scenario.valueSources ??= {};
    for (const factorId of compilation.value.selection.factorIds) {
      const factor = document.dgp.statisticalModel?.factors[factorId];
      if (factor) document.scenario.valueSources[factor.nodeId] = { kind: "statistical_model", factorId };
    }
    document.updatedAt = new Date().toISOString();
    props.onCommit(document);
  };

  const stopGeneratingSelectedFactors = () => {
    if (!compilation.value) return;
    const document = structuredClone(props.document);
    document.scenario.valueSources ??= {};
    for (const factorId of compilation.value.selection.factorIds) {
      const factor = document.dgp.statisticalModel?.factors[factorId];
      if (!factor) continue;
      const attachment = document.data.attachments.find((candidate) => candidate.nodeId === factor.nodeId);
      document.scenario.valueSources[factor.nodeId] = attachment
        ? { kind: "preserve_rows", attachmentId: attachment.id }
        : { kind: "equation" };
    }
    document.scenario.runBindings = (document.scenario.runBindings ?? []).filter((binding) =>
      binding.factorIds.some((factorId) => {
        const nodeId = document.dgp.statisticalModel?.factors[factorId]?.nodeId;
        return nodeId ? document.scenario.valueSources?.[nodeId]?.kind === "fitted_model" : false;
      }));
    document.updatedAt = new Date().toISOString();
    props.onCommit(document);
  };

  const openTemplate = () => {
    const example = PROBABILISTIC_EXAMPLES.find((candidate) => candidate.id === templateId);
    if (!example) return;
    const document = probabilisticModelToGraphDocument(example.model, example.data);
    const observed = example.model.variables.filter((variable) => variable.role === "observed").map((variable) => variable.id);
    props.onOpenDocument(document, observed);
  };

  const applyModelJson = () => {
    try {
      const model = JSON.parse(modelJson) as StatisticalModelIntent;
      const result = applyDgpCommand(props.document, { kind: "set_statistical_model", model });
      if (!result.ok) throw new Error(result.conflict.message);
      props.onCommit(result.document);
      setResponse(null);
      setEditorMessage("Probability factors and priors compiled into this graph document.");
    } catch (caught) {
      setEditorMessage(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const seedFromSem = () => {
    try {
      const observed = new Set(props.document.data.attachments.map((attachment) => attachment.nodeId));
      const requested = activeNodeIds.length > 0
        ? activeNodeIds
        : props.document.graph.nodes.filter((node) => observed.has(node.id)).map((node) => node.id);
      if (requested.length === 0) throw new Error("Select at least one variable, or attach observed columns first.");
      const model = statisticalModelFromEquationDgp(props.document, requested);
      const result = applyDgpCommand(props.document, { kind: "set_statistical_model", model });
      if (!result.ok) throw new Error(result.conflict.message);
      setModelJson(JSON.stringify(model, null, 2));
      setActiveNodeIds(requested);
      setEditorMessage("Selected SEM equations are now probability factors. Add priors below or run MLE as written.");
      props.onCommit(result.document);
    } catch (caught) {
      setEditorMessage(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const selectedLabels = activeNodeIds.map((id) => props.document.graph.nodes.find((node) => node.id === id)?.label ?? id);

  return (
    <div className="explanation-overlay graph-inference-overlay" role="dialog" aria-modal="true" aria-label="Fit selected graph factors" onClick={props.onClose}>
      <div className="explanation-modal wide graph-inference-modal" onClick={(event) => event.stopPropagation()}>
        <div className="explanation-modal-header">
          <strong><FlaskConical size={16} /> Fit and generate from this graph</strong>
          <button type="button" aria-label="Close inference" onClick={props.onClose}><X size={16} /></button>
        </div>
        <div className="graph-inference-grid">
          <section>
            <span className="eyebrow">Selected likelihood</span>
            <h3>{selectedLabels.length > 0 ? selectedLabels.join(" · ") : "Nothing selected"}</h3>
            {Object.keys(props.document.dgp.statisticalModel?.factors ?? {}).length === 0 && <div className="inference-template-picker">
              <strong>This graph has no probability factors yet.</strong>
              <p>Open an acceptance model on this same canvas, or define the complete factor contract below.</p>
              <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
                {PROBABILISTIC_EXAMPLES.map((example) => <option value={example.id} key={example.id}>{example.title}</option>)}
              </select>
              <button type="button" className="secondary-button" onClick={openTemplate}>Open as graph model</button>
              <span className="inference-template-divider">or</span>
              <button type="button" className="secondary-button" onClick={seedFromSem}>Make selected SEM equations fit-ready</button>
            </div>}
            {compilation.value ? <>
              <p>{compilation.value.selection.includedRows.toLocaleString()} complete rows included{compilation.value.selection.excludedRows ? ` · ${compilation.value.selection.excludedRows.toLocaleString()} excluded` : ""}.</p>
              <div className="factor-map compact-factor-map">
                {compilation.value.model.variables.map((variable) => <div className="factor-row" key={variable.id}>
                  <div className={`variable-chip role-${variable.role}`}><strong>{variable.label ?? variable.id}</strong><small>{variable.role}</small></div>
                  <span>{variable.conditionalOn?.length ? `given ${variable.conditionalOn.join(", ")}` : "marginal factor"}</span>
                </div>)}
              </div>
              <p><strong>{compilation.value.selection.parameterIds.length}</strong> free/fixed parameter blocks enter this run.</p>
              <div className="inference-source-actions">
                <button type="button" className="secondary-button" onClick={useAuthored}>Generate with authored working values</button>
                <button type="button" className="secondary-button" onClick={stopGeneratingSelectedFactors}>Use observed rows / equations</button>
              </div>
            </> : <pre className="run-error"><TriangleAlert size={15} />{compilation.error}</pre>}
            <details className="inference-model-contract">
              <summary>Probability factors + priors — complete JSON editor</summary>
              <p>Variables and relations remain on the canvas. This contract defines distributions, expressions, parameter domains, and priors; data attachments remain in the graph document.</p>
              <textarea spellCheck={false} value={modelJson} onChange={(event) => setModelJson(event.target.value)} />
              <div className="editor-actions">
                <button type="button" className="secondary-button" onClick={() => { setModelJson(JSON.stringify(props.document.dgp.statisticalModel, null, 2)); setEditorMessage(null); }}><RotateCcw size={14} /> Reset</button>
                <button type="button" onClick={applyModelJson}><Check size={14} /> Compile into graph</button>
              </div>
              {editorMessage && <pre className="editor-message">{editorMessage}</pre>}
            </details>
          </section>
          <section>
            <span className="eyebrow">Inference operation</span>
            <div className="method-tabs" role="tablist" aria-label="Inference method">
              {(["mle", "map", "metropolis"] as const).map((candidate) => <button key={candidate} type="button" disabled={hasLatents && candidate !== "metropolis"} className={method === candidate ? "active" : ""} onClick={() => setMethod(candidate)}>{candidate === "metropolis" ? "Posterior" : candidate.toUpperCase()}</button>)}
            </div>
            {hasLatents && <p className="method-description">This closure contains row latents. The optimizer methods are disabled because joint state maximization is not marginal MLE/MAP.</p>}
            <label className="number-setting"><span>Seed</span><input type="number" value={seed} onChange={(event) => setSeed(Number(event.target.value))} /></label>
            <button type="button" className="run-button" disabled={running || !compilation.value || (hasLatents && method !== "metropolis")} onClick={() => void execute()}><Play size={17} />{running ? "Running…" : `Run ${method === "metropolis" ? "posterior" : method.toUpperCase()}`}</button>
            {error && <pre className="run-error"><TriangleAlert size={15} />{error}</pre>}
          </section>
          <section>
            <span className="eyebrow">Immutable result</span>
            {!response ? <div className="result-placeholder"><FlaskConical size={28} /><p>A fit does not alter the graph. Inspect it here, then explicitly use it for simulation.</p></div> : <>
              <h3>{response.run.method === "metropolis" ? "Posterior" : response.run.method.toUpperCase()} · {response.run.diagnostics.converged ? "completed" : "check diagnostics"}</h3>
              <table className="inference-result-table"><thead><tr><th>parameter</th><th>estimate</th><th>uncertainty</th></tr></thead><tbody>
                {response.run.estimates.map((estimate) => <tr key={`${estimate.parameterId}:${estimate.index}`}><td>{estimate.label}</td><td>{estimate.value.toPrecision(5)}</td><td>{estimate.lower90 !== undefined ? `${estimate.lower90.toPrecision(3)}–${estimate.upper90?.toPrecision(3)}` : estimate.standardDeviation?.toPrecision(3) ?? "—"}</td></tr>)}
              </tbody></table>
              {response.run.latentSummaries && <p>{response.run.latentSummaries.length.toLocaleString()} row-latent posterior summaries retained.</p>}
              {response.run.diagnostics.warnings.map((warning) => <p className="inference-warning" key={warning}>{warning}</p>)}
              {response.predictive?.series.map((series) => <article className="graph-predictive-card" key={series.variableId}>
                <h4>{response.predictive!.kind === "posterior_predictive" ? "Posterior-predictive" : "Plug-in predictive"} · {props.document.graph.nodes.find((node) => node.id === series.variableId)?.label ?? series.variableId}</h4>
                <PredictiveHistogram series={series} />
                <div className="predictive-means"><span>Observed mean <strong>{series.observedMean?.toFixed(3) ?? "—"}</strong></span><span>Replicated mean range <strong>{series.replicatedMeans.length ? `${Math.min(...series.replicatedMeans).toFixed(3)}–${Math.max(...series.replicatedMeans).toFixed(3)}` : "—"}</strong></span></div>
              </article>)}
              {response.run.draws.length > 0 && <label className="number-setting"><span>Generation uncertainty</span><select value={realization} onChange={(event) => setRealization(event.target.value as ParameterRealizationPolicy)}><option value="posterior_draw_per_dataset">Draw once per generated dataset</option><option value="posterior_draw_per_row">Draw a coherent vector per row</option><option value="point">Posterior mean plug-in</option></select></label>}
              <button type="button" className="run-button use-run-button" onClick={useRun}><Check size={17} /> Use for simulation</button>
            </>}
          </section>
        </div>
      </div>
    </div>
  );
}
