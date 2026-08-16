import { ArrowLeft, Check, Database, Download, FlaskConical, Play, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  PROBABILISTIC_EXAMPLES,
  compileProbabilisticModel,
  dataFrameToDataset,
  parseCsvToDataFrame,
  runInference
} from "@nudagitty/core";
import type {
  DistributionSpec,
  Expression,
  InferencePlan,
  InferenceRequest,
  InferenceResponse,
  ModelData,
  PredictiveSeries,
  ProbabilisticExample,
  ProbabilisticModel
} from "@nudagitty/core";
import type { InferenceWorkerMessage } from "../inference.worker";
import { listInferenceResults, loadModelingWorkspace, saveInferenceResult, saveModelingWorkspace } from "./runStore";
import type { StoredInferenceResult } from "./runStore";

function expressionText(expression: Expression): string {
  switch (expression.kind) {
    case "constant": return Number.isInteger(expression.value) ? String(expression.value) : expression.value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    case "parameter": return `${expression.parameterId}${expression.index ? `[${expressionText(expression.index)}]` : ""}`;
    case "variable": return expression.variableId;
    case "add": return expression.values.map(expressionText).join(" + ");
    case "multiply": return expression.values.map((value) => `(${expressionText(value)})`).join(" · ");
    case "subtract": return `${expressionText(expression.left)} − ${expressionText(expression.right)}`;
    case "divide": return `${expressionText(expression.left)} / ${expressionText(expression.right)}`;
    case "power": return `${expressionText(expression.left)}^${expressionText(expression.right)}`;
    case "negate": return `−${expressionText(expression.value)}`;
    case "log1p": return `log(1 + ${expressionText(expression.value)})`;
    default: return `${expression.kind}(${expressionText(expression.value)})`;
  }
}

function distributionText(distribution: DistributionSpec): string {
  switch (distribution.family) {
    case "normal": return `Normal(${expressionText(distribution.location)}, ${expressionText(distribution.scale)})`;
    case "student_t": return `Student-t(${expressionText(distribution.degreesOfFreedom)}, ${expressionText(distribution.location)}, ${expressionText(distribution.scale)})`;
    case "laplace": return `Laplace(${expressionText(distribution.location)}, ${expressionText(distribution.scale)})`;
    case "uniform": return `Uniform(${expressionText(distribution.lower)}, ${expressionText(distribution.upper)})`;
    case "lognormal": return `LogNormal(${expressionText(distribution.logLocation)}, ${expressionText(distribution.logScale)})`;
    case "gamma": return `Gamma(${expressionText(distribution.shape)}, ${expressionText(distribution.rate)})`;
    case "exponential": return `Exponential(${expressionText(distribution.rate)})`;
    case "beta": return `Beta(${expressionText(distribution.alpha)}, ${expressionText(distribution.beta)})`;
    case "bernoulli": return `Bernoulli(${expressionText(distribution.probability)})`;
    case "poisson": return `Poisson(${expressionText(distribution.rate)})`;
    case "categorical": return `Categorical(${distribution.probabilities.map(expressionText).join(", ")})`;
    case "mixture": return `Mixture[${distribution.components.map(distributionText).join("; ")}]`;
  }
}

function cloneExample(example: ProbabilisticExample): { model: ProbabilisticModel; data: ModelData; plan: InferencePlan } {
  return structuredClone({ model: example.model, data: example.data, plan: example.recommendedPlan });
}

async function runInWorker(request: InferenceRequest): Promise<InferenceResponse> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("../inference.worker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      reject(error);
      return;
    }
    const timer = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("Inference worker timed out."));
    }, 120_000);
    worker.onmessage = (event: MessageEvent<InferenceWorkerMessage>) => {
      window.clearTimeout(timer);
      worker.terminate();
      if (event.data.ok) resolve(event.data.response);
      else reject(new Error(event.data.error));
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

function Histogram({ series }: { series: PredictiveSeries }) {
  const observed = series.observed.filter(Number.isFinite);
  const replicated = series.replicated.flat().filter(Number.isFinite);
  if (observed.length === 0 || replicated.length === 0) return <p className="modeling-empty">No comparable values were generated.</p>;
  const all = [...observed, ...replicated];
  let minimum = Math.min(...all);
  let maximum = Math.max(...all);
  if (maximum === minimum) { minimum -= 0.5; maximum += 0.5; }
  const integerRange = Number.isInteger(minimum) && Number.isInteger(maximum) && maximum - minimum <= 12;
  const bins = integerRange ? Math.round(maximum - minimum + 1) : 18;
  const width = (maximum - minimum) / bins;
  const counts = (values: number[]) => {
    const output = Array.from({ length: bins }, () => 0);
    for (const value of values) output[Math.min(bins - 1, Math.max(0, Math.floor((value - minimum) / width)))]! += 1 / values.length;
    return output;
  };
  const observedCounts = counts(observed);
  const replicatedCounts = counts(replicated);
  const peak = Math.max(...observedCounts, ...replicatedCounts, 1e-9);
  const chartWidth = 620;
  const chartHeight = 176;
  const plotHeight = 130;
  return (
    <figure className="predictive-chart">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`Observed and replicated distributions for ${series.variableId}`}>
        <line x1="34" y1={plotHeight + 12} x2={chartWidth - 12} y2={plotHeight + 12} className="axis-line" />
        {replicatedCounts.map((count, index) => {
          const barWidth = (chartWidth - 52) / bins;
          const height = (count / peak) * plotHeight;
          return <rect key={`r${index}`} x={34 + index * barWidth} y={plotHeight + 12 - height} width={Math.max(1, barWidth - 1)} height={height} className="replicated-bar" />;
        })}
        {observedCounts.map((count, index) => {
          const barWidth = (chartWidth - 52) / bins;
          const height = (count / peak) * plotHeight;
          return <rect key={`o${index}`} x={34 + index * barWidth + barWidth * 0.18} y={plotHeight + 12 - height} width={Math.max(1, barWidth * 0.64)} height={height} className="observed-bar" />;
        })}
        <text x="34" y="168">{minimum.toFixed(integerRange ? 0 : 2)}</text>
        <text x={chartWidth - 12} y="168" textAnchor="end">{maximum.toFixed(integerRange ? 0 : 2)}</text>
      </svg>
      <figcaption><span className="observed-key" /> observed <span className="replicated-key" /> model replications</figcaption>
    </figure>
  );
}

function methodDescription(method: InferencePlan["method"]): string {
  if (method === "mle") return "Maximize only the data likelihood. Priors are retained in the model but ignored for this run.";
  if (method === "map") return "Maximize likelihood × prior and return one posterior mode, with a local curvature approximation.";
  return "Sample the posterior with adaptive random-walk Metropolis. Inspect R-hat, effective sample size, and predictive checks.";
}

function downloadResponse(response: InferenceResponse): void {
  const blob = new Blob([JSON.stringify(response, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${response.run.id}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function ProbabilisticWorkbench() {
  const requestedExampleId = useMemo(() => new URLSearchParams(window.location.search).get("example"), []);
  const startingExample = useMemo(() => PROBABILISTIC_EXAMPLES.find((example) => example.id === requestedExampleId) ?? PROBABILISTIC_EXAMPLES[0]!, [requestedExampleId]);
  const initial = useMemo(() => cloneExample(startingExample), [startingExample]);
  const [exampleId, setExampleId] = useState(startingExample.id);
  const [model, setModel] = useState(initial.model);
  const [data, setData] = useState(initial.data);
  const [plan, setPlan] = useState(initial.plan);
  const [modelJson, setModelJson] = useState(() => JSON.stringify(initial.model, null, 2));
  const [editorMessage, setEditorMessage] = useState<string | null>(null);
  const [response, setResponse] = useState<InferenceResponse | null>(null);
  const [history, setHistory] = useState<StoredInferenceResult[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void listInferenceResults().then(setHistory);
    if (requestedExampleId) { setWorkspaceReady(true); return; }
    void loadModelingWorkspace().then((workspace) => {
      if (workspace) {
        try {
          compileProbabilisticModel(workspace.model, workspace.data);
          setExampleId(workspace.exampleId);
          setModel(workspace.model);
          setData(workspace.data);
          setPlan(workspace.plan);
          setModelJson(JSON.stringify(workspace.model, null, 2));
        } catch { /* ignore an obsolete workspace */ }
      }
      setWorkspaceReady(true);
    });
  }, [requestedExampleId]);

  useEffect(() => {
    if (!workspaceReady) return;
    const timer = window.setTimeout(() => {
      void saveModelingWorkspace({ id: "active", exampleId, model, data, plan });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [data, exampleId, model, plan, workspaceReady]);

  const compiled = useMemo(() => {
    try { return { model: compileProbabilisticModel(model, data), error: null }; }
    catch (compileError) { return { model: null, error: compileError instanceof Error ? compileError.message : String(compileError) }; }
  }, [data, model]);

  const loadExample = (id: string) => {
    const example = PROBABILISTIC_EXAMPLES.find((candidate) => candidate.id === id)!;
    const next = cloneExample(example);
    setExampleId(id);
    setModel(next.model);
    setData(next.data);
    setPlan(next.plan);
    setModelJson(JSON.stringify(next.model, null, 2));
    setResponse(null);
    setError(null);
    setEditorMessage(null);
    window.history.replaceState(null, "", `${window.location.pathname}?example=${encodeURIComponent(id)}`);
  };

  const applyModelJson = () => {
    try {
      const parsed = JSON.parse(modelJson) as ProbabilisticModel;
      compileProbabilisticModel(parsed, data);
      setModel(parsed);
      setEditorMessage("Model compiled. The previous runs remain immutable.");
      setResponse(null);
    } catch (jsonError) {
      setEditorMessage(jsonError instanceof Error ? jsonError.message : String(jsonError));
    }
  };

  const replaceData = async (file: File) => {
    const datasetId = model.defaultDatasetId;
    if (!datasetId) { setError("This model has no defaultDatasetId for an imported table."); return; }
    const frame = parseCsvToDataFrame(await file.text());
    if (frame.nRows === 0 || frame.columns.length === 0) { setError("The CSV has no usable rows or columns."); return; }
    const nextData = { ...data, [datasetId]: dataFrameToDataset(frame, file.name) };
    try {
      compileProbabilisticModel(model, nextData);
      setData(nextData);
      setResponse(null);
      setError(null);
    } catch (compileError) {
      setError(compileError instanceof Error ? compileError.message : String(compileError));
    }
  };

  const execute = async () => {
    setRunning(true);
    setError(null);
    const observedIds = model.variables.filter((variable) => variable.role === "observed").map((variable) => variable.id);
    const requestPlan: InferencePlan = {
      ...plan,
      id: `${model.id}-${plan.method}-${Date.now()}`,
      predictive: { variableIds: observedIds, draws: plan.predictive?.draws ?? 40 }
    };
    const request = { model, data, plan: requestPlan };
    try {
      let result: InferenceResponse;
      try { result = await runInWorker(request); }
      catch (workerError) {
        console.warn("Inference worker unavailable; using same-thread fallback.", workerError);
        result = runInference(request);
      }
      setResponse(result);
      const stored = { id: result.run.id, modelTitle: model.title, response: result };
      await saveInferenceResult(stored);
      setHistory((previous) => [stored, ...previous.filter((entry) => entry.id !== stored.id)]);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : String(runError));
    } finally {
      setRunning(false);
    }
  };

  const activeDataset = model.defaultDatasetId ? data[model.defaultDatasetId] : undefined;
  const causal = model.causalAssertions?.filter((assertion) => assertion.status !== "rejected") ?? [];

  return (
    <main className="modeling-shell">
      <header className="modeling-header">
        <a href="/" className="modeling-back"><ArrowLeft size={16} /> DAG workbench</a>
        <div><span className="eyebrow">Nudagitty</span><h1>Models & inference</h1></div>
        <div className="modeling-header-note">Statistical dependencies, priors, inference runs, and causal claims stay separate.</div>
      </header>

      <section className="modeling-intro">
        <label>Acceptance model
          <select value={exampleId} onChange={(event) => loadExample(event.target.value)}>
            {PROBABILISTIC_EXAMPLES.map((example) => <option key={example.id} value={example.id}>{example.title}</option>)}
          </select>
        </label>
        <p>{PROBABILISTIC_EXAMPLES.find((example) => example.id === exampleId)?.summary}</p>
      </section>

      <div className="modeling-columns">
        <section className="modeling-column model-column">
          <div className="column-heading"><span>1</span><div><h2>Model</h2><p>What exists and how the joint density factorizes</p></div></div>
          <article className="model-card model-overview">
            <h3>{model.title}</h3>
            <p>{model.description}</p>
            <div className="model-stat-row">
              <span><strong>{model.variables.length}</strong> variables</span>
              <span><strong>{model.parameters.length}</strong> parameter blocks</span>
              <span><strong>{compiled.model?.unconstrainedDimension ?? "—"}</strong> free dimensions</span>
            </div>
          </article>

          <article className="model-card">
            <h3>Factor map</h3>
            <div className="factor-map">
              {model.variables.map((variable) => (
                <div className="factor-row" key={variable.id}>
                  <div className={`variable-chip role-${variable.role}`}><strong>{variable.label ?? variable.id}</strong><small>{variable.role}</small></div>
                  <div className="factor-equation">
                    {(variable.conditionalOn?.length ?? 0) > 0 && <span className="parents">given {variable.conditionalOn!.join(", ")} →</span>}
                    <code>{variable.distribution ? distributionText(variable.distribution) : "conditioned input"}</code>
                  </div>
                </div>
              ))}
            </div>
          </article>

          <article className="model-card causal-card">
            <h3>Causal assertions</h3>
            {causal.length === 0 ? <p><strong>None.</strong> The arrows above factorize a probability model; they do not enable <code>do(·)</code> queries.</p> : causal.map((assertion) => <p key={assertion.id}><strong>{assertion.cause} → {assertion.effect}</strong> <span>{assertion.status}</span><br />{assertion.justification}</p>)}
          </article>

          <article className="model-card parameter-card">
            <h3>Parameters and priors</h3>
            <table><thead><tr><th>Parameter</th><th>Domain</th><th>Prior</th></tr></thead><tbody>
              {model.parameters.map((parameterSpec) => <tr key={parameterSpec.id}>
                <td><strong>{parameterSpec.label ?? parameterSpec.id}</strong><code>{parameterSpec.id}{parameterSpec.size ? ` [${parameterSpec.size}]` : ""}</code></td>
                <td>{parameterSpec.domain.kind.replace("_", " ")}</td>
                <td>{parameterSpec.fixed !== undefined ? "fixed" : parameterSpec.prior ? `${parameterSpec.prior.application === "iid" ? "iid " : ""}${distributionText(parameterSpec.prior.distribution)}` : "flat / unspecified"}</td>
              </tr>)}
            </tbody></table>
          </article>

          <article className="model-card data-card">
            <div className="card-title-row"><h3>Data</h3><Database size={16} /></div>
            {activeDataset ? <><p><strong>{activeDataset.name}</strong> · {activeDataset.rows.length} rows × {activeDataset.columns.length} columns</p><code>{activeDataset.columns.join(" · ")}</code></> : <p>No default row plate.</p>}
            <input ref={fileRef} hidden type="file" accept=".csv,text/csv" onChange={(event) => { const file = event.target.files?.[0]; if (file) void replaceData(file); event.target.value = ""; }} />
            <button type="button" className="secondary-button" onClick={() => fileRef.current?.click()}>Replace this plate with CSV</button>
          </article>

          <details className="model-card json-editor">
            <summary>Model JSON — complete editor</summary>
            <p>The visual editor will grow over this contract. Today, the JSON surface exposes every supported expression, distribution, prior, and factor.</p>
            <textarea spellCheck={false} value={modelJson} onChange={(event) => setModelJson(event.target.value)} />
            <div className="editor-actions"><button type="button" className="secondary-button" onClick={() => { setModelJson(JSON.stringify(model, null, 2)); setEditorMessage(null); }}><RotateCcw size={14} /> Reset text</button><button type="button" onClick={applyModelJson}><Check size={14} /> Compile model</button></div>
            {editorMessage && <pre className="editor-message">{editorMessage}</pre>}
          </details>
        </section>

        <section className="modeling-column inference-column">
          <div className="column-heading"><span>2</span><div><h2>Inference</h2><p>A reusable plan; each execution creates a new run</p></div></div>
          <article className="model-card inference-methods">
            <div className="method-tabs" role="tablist" aria-label="Inference method">
              {(["mle", "map", "metropolis"] as const).map((method) => <button key={method} type="button" className={plan.method === method ? "active" : ""} onClick={() => setPlan((current) => ({ ...current, method }))}>{method === "metropolis" ? "Posterior" : method.toUpperCase()}</button>)}
            </div>
            <p className="method-description">{methodDescription(plan.method)}</p>
            <label className="number-setting"><span>Seed</span><input type="number" value={plan.seed} onChange={(event) => setPlan((current) => ({ ...current, seed: Number(event.target.value) }))} /></label>
            {plan.method === "metropolis" ? <div className="setting-grid">
              <label className="number-setting"><span>Chains</span><input type="number" min="1" max="8" value={plan.sampling?.chains ?? 4} onChange={(event) => setPlan((current) => ({ ...current, sampling: { ...current.sampling, chains: Number(event.target.value) } }))} /></label>
              <label className="number-setting"><span>Warmup / chain</span><input type="number" min="0" step="100" value={plan.sampling?.warmup ?? 500} onChange={(event) => setPlan((current) => ({ ...current, sampling: { ...current.sampling, warmup: Number(event.target.value) } }))} /></label>
              <label className="number-setting"><span>Draws / chain</span><input type="number" min="50" step="100" value={plan.sampling?.draws ?? 1_000} onChange={(event) => setPlan((current) => ({ ...current, sampling: { ...current.sampling, draws: Number(event.target.value) } }))} /></label>
              <label className="number-setting"><span>Proposal scale</span><input type="number" min="0.01" step="0.05" value={plan.sampling?.stepScale ?? 0.35} onChange={(event) => setPlan((current) => ({ ...current, sampling: { ...current.sampling, stepScale: Number(event.target.value) } }))} /></label>
            </div> : <div className="setting-grid">
              <label className="number-setting"><span>Multi-starts</span><input type="number" min="1" max="12" value={plan.optimization?.starts ?? 3} onChange={(event) => setPlan((current) => ({ ...current, optimization: { ...current.optimization, starts: Number(event.target.value) } }))} /></label>
              <label className="number-setting"><span>Iteration cap</span><input type="number" min="100" step="500" value={plan.optimization?.maxIterations ?? 2_000} onChange={(event) => setPlan((current) => ({ ...current, optimization: { ...current.optimization, maxIterations: Number(event.target.value) } }))} /></label>
            </div>}
            <label className="number-setting"><span>Predictive replications</span><input type="number" min="1" max="300" value={plan.predictive?.draws ?? 40} onChange={(event) => setPlan((current) => ({ ...current, predictive: { variableIds: current.predictive?.variableIds ?? [], draws: Number(event.target.value) } }))} /></label>
            <button type="button" className="run-button" disabled={running || Boolean(compiled.error)} onClick={() => void execute()}><Play size={17} /> {running ? "Running off the main thread…" : `Run ${plan.method === "metropolis" ? "posterior" : plan.method.toUpperCase()}`}</button>
            {compiled.error && <pre className="run-error"><TriangleAlert size={15} />{compiled.error}</pre>}
            {error && <pre className="run-error"><TriangleAlert size={15} />{error}</pre>}
          </article>

          <article className="model-card semantics-card">
            <h3>Run semantics</h3>
            <ol><li>The model and attached data are fingerprinted.</li><li>Free parameters are transformed to unconstrained coordinates.</li><li>The chosen backend evaluates the same compiled log density.</li><li>The result is stored as an immutable run; it never writes estimates into the model.</li></ol>
          </article>

          <article className="model-card history-card">
            <h3>Saved runs on this browser</h3>
            {history.length === 0 ? <p className="modeling-empty">No runs yet.</p> : <div className="run-list">{history.slice(0, 12).map((stored) => <button key={stored.id} type="button" onClick={() => setResponse(stored.response)} className={response?.run.id === stored.id ? "active" : ""}><strong>{stored.modelTitle}</strong><span>{stored.response.run.method} · {new Date(stored.response.run.createdAt).toLocaleString()}</span><code>{stored.id.slice(-10)}</code></button>)}</div>}
          </article>
        </section>

        <section className="modeling-column results-column">
          <div className="column-heading"><span>3</span><div><h2>Results</h2><p>Estimates, uncertainty, diagnostics, and model criticism</p></div></div>
          {!response ? <article className="model-card result-placeholder"><FlaskConical size={34} /><h3>No selected run</h3><p>Choose an inference method and run the compiled model. Existing runs will stay available in the middle column.</p></article> : <>
            <article className="model-card result-header">
              <div><span className={`status-dot ${response.run.diagnostics.converged ? "ok" : "warn"}`} /> <strong>{response.run.method === "metropolis" ? "Posterior" : response.run.method.toUpperCase()} run</strong></div>
              <button type="button" className="secondary-button" onClick={() => downloadResponse(response)}><Download size={14} /> JSON</button>
              <dl><div><dt>run</dt><dd>{response.run.id.slice(-12)}</dd></div><div><dt>model</dt><dd>{response.run.modelFingerprint}</dd></div><div><dt>data</dt><dd>{response.run.dataFingerprint}</dd></div><div><dt>iterations</dt><dd>{response.run.diagnostics.iterations.toLocaleString()}</dd></div></dl>
            </article>

            <article className="model-card estimates-card">
              <h3>Parameter summary</h3>
              <table><thead><tr><th>Parameter</th><th>Estimate</th><th>{response.run.method === "metropolis" ? "90% interval" : "Approx. SE"}</th>{response.run.method === "metropolis" && <><th>ESS</th><th>R̂</th></>}</tr></thead><tbody>
                {response.run.estimates.map((estimate) => <tr key={`${estimate.parameterId}:${estimate.index}`}><td>{estimate.label}</td><td>{estimate.value.toPrecision(5)}</td><td>{response.run.method === "metropolis" ? `${estimate.lower90?.toPrecision(4)} – ${estimate.upper90?.toPrecision(4)}` : estimate.standardDeviation?.toPrecision(4) ?? "—"}</td>{response.run.method === "metropolis" && <><td>{estimate.effectiveSampleSize?.toFixed(0) ?? "—"}</td><td>{estimate.rHat?.toFixed(3) ?? "—"}</td></>}</tr>)}
              </tbody></table>
              {response.run.draws.length > 0 && <p className="draw-count">{response.run.draws.length.toLocaleString()} constrained parameter draws stored with this run.</p>}
            </article>

            {response.run.diagnostics.warnings.length > 0 && <article className="model-card warning-card"><h3><TriangleAlert size={16} /> Diagnostics</h3><ul>{response.run.diagnostics.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></article>}

            {response.predictive && response.predictive.series.map((series) => <article className="model-card predictive-card" key={series.variableId}><h3>{response.predictive!.kind === "posterior_predictive" ? "Posterior-predictive" : "Plug-in predictive"} check · {series.variableId}</h3><p>The dark histogram is the data. Teal is what this fitted model generates on the same row plate.{response.predictive!.kind === "plug_in_predictive" ? " Parameter uncertainty is not propagated for this optimization run." : " Replications propagate posterior parameter draws."}</p><Histogram series={series} /><div className="predictive-means"><span>Observed mean <strong>{series.observedMean?.toFixed(3) ?? "—"}</strong></span><span>Replication mean range <strong>{Math.min(...series.replicatedMeans).toFixed(3)}–{Math.max(...series.replicatedMeans).toFixed(3)}</strong></span></div></article>)}
          </>}
        </section>
      </div>
    </main>
  );
}
