import { useEffect, useMemo, useRef, useState } from "react";
import {
  acceptMarginalModel, compileGraphInference, createInferenceRunArtifact, createMarginalDraft,
  fixedOrInitialParameters, inspectMarginalModel, marginalParameterSummary, MARGINAL_FAMILY_LABELS,
  prepareMarginalDocument, validateMarginalData
} from "@nudagitty/core";
import type { EditableStatisticalFamily, MarginalModelDraft, ModelDocument } from "@nudagitty/core";
import { useWorkbenchStore } from "../../app/state/workbenchStore";
import { runInferenceTask } from "../inference/runInferenceTask";
import { saveInferenceResult, loadInferenceArtifacts } from "../inference/runStore";
import { StatisticalEquationEditor } from "./StatisticalModelEditor";
import "./marginal-model.css";

export function MarginalModelEditor({ document, nodeId, onUseEquation }: { document: ModelDocument; nodeId: string; onUseEquation: () => void }) {
  const info = useMemo(() => inspectMarginalModel(document, nodeId), [document, nodeId]);
  const [draft, setDraft] = useState<MarginalModelDraft | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storedPoint, setStoredPoint] = useState<Record<string, number[]> | null>(null);
  const request = useRef<AbortController | null>(null);
  const focus = useWorkbenchStore(state => state.focusProbabilityLaw);
  const editor = useRef<HTMLDivElement>(null);
  const current = info.currentModel;
  const currentForm = info.factor?.form;
  const currentFamily: EditableStatisticalFamily | undefined = currentForm?.kind === "normal_mixture" ? "normal_mixture" : currentForm?.family;
  const form = draft ? Object.values(draft.model.factors)[0]?.form : currentForm;
  const family = form?.kind === "normal_mixture" ? "normal_mixture" : form?.family;
  const stale = Boolean(draft && draft.baselineSignature !== info.signature);
  const parameterModel = draft?.model ?? (current ? createMarginalDraft(document, nodeId).model : null);
  const fixed = Boolean(parameterModel?.parameters.length && parameterModel.parameters.every(p => p.fixed !== undefined));
  const source = document.scenario.valueSources?.[nodeId];
  const specified = current?.parameters.every(p => p.fixed !== undefined) || source?.kind === "statistical_model";
  const point = info.binding?.point ?? (info.binding ? storedPoint : null) ?? (specified && current ? fixedOrInitialParameters(current.parameters) : null);
  const summary = info.factor && point ? marginalParameterSummary(info.factor.distribution, point) : [];
  const hasLegacyEquation = source?.kind === "equation" || !source && document.dgp.nodeSources[nodeId]?.kind === "equation";
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (focus?.id === nodeId) {
      editor.current?.scrollIntoView({ block: "start" });
      editor.current?.querySelector("select")?.focus({ preventScroll: true });
    }
  }, [focus?.id, focus?.nonce, nodeId]);
  useEffect(() => {
    setStoredPoint(null);
    if (!info.binding || info.binding.point) return;
    let cancelled = false;
    const binding = info.binding;
    void loadInferenceArtifacts([binding.artifactHash]).then(artifacts => {
      if (!cancelled) setStoredPoint(artifacts[binding.artifactHash]?.run.point ?? null);
    });
    return () => { cancelled = true; };
  }, [info.binding?.artifactHash]);

  const execute = async () => {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setRunning(true);
    setError(null);
    try {
      const start = useWorkbenchStore.getState().document;
      const candidate = draft ?? createMarginalDraft(start, nodeId);
      validateMarginalData(start, candidate, !fixed);
      if (fixed) {
        useWorkbenchStore.getState().commit(acceptMarginalModel(start, candidate));
      } else {
        const provisional = prepareMarginalDocument(start, candidate);
        const compilation = compileGraphInference(provisional, [nodeId]);
        const response = await runInferenceTask({ ...compilation, plan: {
          id: `${start.id}:${nodeId}:mle:${Date.now()}`, method: "mle", seed: start.scenario.seed || 1,
          optimization: { starts: 3, maxIterations: 3_000 }
        } }, controller.signal);
        controller.signal.throwIfAborted();
        const artifact = createInferenceRunArtifact(response.run);
        // Validate before persistence, then rebase again after the asynchronous write.
        acceptMarginalModel(useWorkbenchStore.getState().document, candidate, response.run, artifact.hash);
        await saveInferenceResult({ id: response.run.id, modelTitle: start.title, response, artifact });
        controller.signal.throwIfAborted();
        const latest = useWorkbenchStore.getState();
        latest.commit(acceptMarginalModel(latest.document, candidate, response.run, artifact.hash));
      }
      setDraft(null);
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  };
  return <div className="marginal-model-editor" ref={editor} aria-label="Distribution model">
    <div className="marginal-observations">{info.values.length.toLocaleString()} observations{info.excluded > 0 && ` · ${info.excluded} missing`}</div>
    <label className="field marginal-family"><span>Distribution</span><select aria-label={`${nodeId} distribution`} disabled={running} value={family ?? ""} onChange={event => {
      try {
        setDraft(createMarginalDraft(useWorkbenchStore.getState().document, nodeId, event.target.value as EditableStatisticalFamily));
        setError(null);
      } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    }}>
      <option value="" disabled>Choose…</option>
      {[...new Set<EditableStatisticalFamily>([...info.families, ...(currentFamily ? [currentFamily] : [])])].map(f => <option key={f} value={f}>{MARGINAL_FAMILY_LABELS[f]}</option>)}
    </select></label>
    {draft && <span className="marginal-draft-status">Unfitted changes{stale ? " · model changed" : ""}</span>}
    {current && <div className="marginal-current">
      <strong>{draft ? `Current: ${currentFamily ? MARGINAL_FAMILY_LABELS[currentFamily] : "custom law"} · ` : ""}{info.binding ? "Fitted" : specified ? "Specified" : "Unfitted"}</strong>
      {draft && summary.length > 0 && <dl className="marginal-estimates">{summary.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{Number.isFinite(value) ? Number(value.toPrecision(6)).toString() : "—"}</dd></div>)}</dl>}
      {info.binding && source?.kind !== "fitted_model" && <small>{source?.kind === "equation" ? "Equation active" : "Observed rows active"}</small>}
    </div>}
    {!current && hasLegacyEquation && <p className="muted">Current: equation model. Edit it under Scenario.</p>}
    {parameterModel && <fieldset className="marginal-equation" disabled={running || stale}>
      <StatisticalEquationEditor model={parameterModel} factor={Object.values(parameterModel.factors)[0]!}
        point={draft ? null : point} showPrior={false} onChange={model => {
          setDraft({ ...(draft ?? createMarginalDraft(useWorkbenchStore.getState().document, nodeId)), model });
          setError(null);
        }} />
    </fieldset>}
    <div className="marginal-fit-actions">
      <button type="button" className="generation-fit" disabled={running || !family || !info.values.length || stale} onClick={() => void execute()}>
        {running ? "Fitting…" : fixed ? "Apply parameters" : draft && (info.binding || specified || hasLegacyEquation) ? "Fit replacement" : info.binding ? "Refit" : "Fit to data"}
      </button>
      {draft && <button type="button" disabled={running} onClick={() => { setDraft(null); setError(null); }}>Discard changes</button>}
    </div>
    {!info.values.length && <p className="marginal-error">No finite observations are available.</p>}
    {error && <p role="alert" className="marginal-error">{error}</p>}
    <button type="button" className="sem-other-forms" disabled={running} onClick={onUseEquation}>Other SEM forms…</button>
  </div>;
}
