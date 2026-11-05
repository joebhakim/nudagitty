import { useEffect, useMemo, useRef, useState } from "react";
import {
  acceptMarginalModel, applyDgpCommand, createMarginalDraft,
  fixedOrInitialParameters, inspectMarginalModel, marginalParameterSummary, MARGINAL_FAMILY_LABELS,
  normalizeNodeMechanism, normalizeVariableModel, ownableResponseParameters, prepareMarginalDocument, validateMarginalData
} from "@nudagitty/core";
import type { DgpAuthoringCommand, EditableStatisticalFamily, MarginalModelDraft, ModelDocument, NodeMechanism, VariableModel } from "@nudagitty/core";
import { useWorkbenchStore } from "../../app/state/workbenchStore";
import { GraphInferencePanel } from "../inference/GraphInferencePanel";
import { loadInferenceArtifacts } from "../inference/runStore";
import { applyFit } from "../inference/fitResults";
import { StatisticalEquationEditor } from "./StatisticalModelEditor";
import { EquationBlock, ModelLawPicker } from "./EquationBlock";
import { RESPONSE_LAW_OPTIONS, responseLawId, STATISTICAL_FAMILY_BY_RESPONSE } from "./generationSemantics";
import { displayNodeName } from "../../shared/labels";
import "./marginal-model.css";

function command(document: ModelDocument, action: DgpAuthoringCommand): ModelDocument {
  const result = applyDgpCommand(document, action);
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}

function withKind(document: ModelDocument, nodeId: string, kind: VariableModel["valueType"] | null): ModelDocument {
  const node = document.graph.nodes.find(node => node.id === nodeId)!;
  if (!kind || node.variable.valueType === kind) return document;
  const variable = normalizeVariableModel({ ...node.variable, valueType: kind,
    categories: (kind === "ordinal" || kind === "categorical") && node.variable.categories.length < 2 ? ["level 1", "level 2", "level 3"] : node.variable.categories });
  return command(document, { kind: "replace_graph", graph: { ...document.graph, nodes: document.graph.nodes.map(n => n.id === nodeId ? { ...n, variable } : n) } });
}

export function MarginalModelEditor({ document, nodeId }: { document: ModelDocument; nodeId: string }) {
  const info = useMemo(() => inspectMarginalModel(document, nodeId), [document, nodeId]);
  const nodeLabel = displayNodeName(info.node?.label ?? nodeId);
  const [draft, setDraft] = useState<MarginalModelDraft | null>(null);
  const [draftKind, setDraftKind] = useState<VariableModel["valueType"] | null>(null);
  const [manualDraft, setManualDraft] = useState<{ mechanism: NodeMechanism; baselineSignature: string } | null>(null);
  const workingDocument = useMemo(() => withKind(document, nodeId, draftKind), [document, nodeId, draftKind]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storedPoint, setStoredPoint] = useState<Record<string, number[]> | null>(null);
  const [fitReview, setFitReview] = useState<{ candidate: MarginalModelDraft; document: ModelDocument } | null>(null);
  const focus = useWorkbenchStore(state => state.focusProbabilityLaw);
  const editor = useRef<HTMLDivElement>(null);
  const current = info.currentModel;
  const currentForm = info.factor?.form;
  const currentFamily: EditableStatisticalFamily | undefined = currentForm?.kind === "normal_mixture" ? "normal_mixture" : currentForm?.family;
  const form = draft ? Object.values(draft.model.factors)[0]?.form : currentForm;
  const source = document.scenario.valueSources?.[nodeId];
  const hasLegacyEquation = !current && (source?.kind === "equation" || document.dgp.nodeSources[nodeId]?.kind === "equation");
  const mechanism = manualDraft?.mechanism ?? normalizeNodeMechanism(document.dgp.nodeEquations[nodeId]?.template);
  const statisticalFamily = form?.kind === "normal_mixture" ? "normal_mixture" : form?.family;
  const family = manualDraft ? responseLawId(mechanism.response) : statisticalFamily
    ? Object.keys(STATISTICAL_FAMILY_BY_RESPONSE).find(id => STATISTICAL_FAMILY_BY_RESPONSE[id] === statisticalFamily)
    : hasLegacyEquation ? responseLawId(mechanism.response) : undefined;
  const fittingFamily = family ? STATISTICAL_FAMILY_BY_RESPONSE[family] : undefined;
  const manual = Boolean(family && !fittingFamily);
  const stale = Boolean(manualDraft && manualDraft.baselineSignature !== info.signature || draft && draft.baselineSignature !== inspectMarginalModel(workingDocument, nodeId).signature);
  const parameterModel = draft?.model ?? (fittingFamily ? createMarginalDraft(workingDocument, nodeId, fittingFamily).model : null);
  const fixed = Boolean(parameterModel?.parameters.length && parameterModel.parameters.every(p => p.fixed !== undefined));
  const specified = current?.parameters.every(p => p.fixed !== undefined) || source?.kind === "statistical_model";
  const point = info.binding?.point ?? (info.binding ? storedPoint : null) ?? (specified && current ? fixedOrInitialParameters(current.parameters) : null);
  const summary = info.factor && point ? marginalParameterSummary(info.factor.distribution, point) : [];
  const changed = Boolean(draft || manualDraft);
  const discard = () => { setDraft(null); setManualDraft(null); setDraftKind(null); setError(null); };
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
    setRunning(true);
    setError(null);
    try {
      const latestDocument = useWorkbenchStore.getState().document;
      const start = withKind(latestDocument, nodeId, draftKind);
      if (manual) {
        if (manualDraft && manualDraft.baselineSignature !== inspectMarginalModel(latestDocument, nodeId).signature) throw new Error("This variable or its data changed. Discard the draft and try again.");
        // Replace the isolated law and its binding only when the manual parameters are applied.
        let next = prepareMarginalDocument(start, { nodeId, baselineSignature: inspectMarginalModel(start, nodeId).signature,
          model: { schemaVersion: 2, factors: {}, parameters: [], plates: [], relations: {} } });
        next = command(next, { kind: "set_node_equation", nodeId, template: mechanism, authoredRefs: [
          { kind: "node_intercept", nodeId }, ...ownableResponseParameters(mechanism.response).map(parameter => ({ kind: "node_response" as const, nodeId, parameter }))
        ] });
        next = command(next, { kind: "use_equation", nodeId });
        next = command(next, { kind: "set_scenario_value_source", nodeId, source: { kind: "equation" } });
        useWorkbenchStore.getState().commit(next);
        discard();
        return;
      }
      const candidate = draft ?? createMarginalDraft(start, nodeId, fittingFamily);
      validateMarginalData(start, candidate, !fixed);
      if (fixed) {
        useWorkbenchStore.getState().commit(acceptMarginalModel(start, candidate));
      } else {
        setFitReview({ candidate, document: prepareMarginalDocument(start, candidate) });
        return;
      }
      discard();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRunning(false);
    }
  };
  const familyPicker = <ModelLawPicker compactLabels label={`${nodeId} distribution`} disabled={running} value={family ?? ""} includeMixture onChange={id => {
      try {
        const latest = useWorkbenchStore.getState().document;
        const option = RESPONSE_LAW_OPTIONS.find(option => option.id === id);
        const kind = option?.family ?? "continuous";
        const supported = STATISTICAL_FAMILY_BY_RESPONSE[id];
        const next = supported ? createMarginalDraft(withKind(latest, nodeId, kind), nodeId, supported) : null;
        setDraft(next);
        setDraftKind(kind);
        setManualDraft(supported ? null : { mechanism: normalizeNodeMechanism({ ...mechanism, response: option!.law }), baselineSignature: info.signature });
        setError(null);
      } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    }} />;
  return <div className="marginal-model-editor" ref={editor} aria-label="Distribution model">
    <div className="marginal-observations">{info.values.length.toLocaleString()} observations{info.excluded > 0 && ` · ${info.excluded} missing`}</div>
    {!parameterModel && <><div className="shared-model-heading"><strong>Model for {nodeLabel}</strong><small>No parents</small></div>
      <div className="shared-model-family"><span>{nodeLabel} ~</span>{familyPicker}</div></>}
    {changed && <span className="marginal-draft-status">{manual ? "Unapplied changes" : "Unfitted changes"}{stale ? " · model changed" : ""}</span>}
    {current && changed && <div className="marginal-current">
      <strong>{changed ? `Current: ${currentFamily ? MARGINAL_FAMILY_LABELS[currentFamily] : "custom law"} · ` : ""}{info.binding ? "Fitted" : specified ? "Specified" : "Unfitted"}</strong>
      {changed && summary.length > 0 && <dl className="marginal-estimates">{summary.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{Number.isFinite(value) ? Number(value.toPrecision(6)).toString() : "—"}</dd></div>)}</dl>}
      {info.binding && source?.kind !== "fitted_model" && <small>{source?.kind === "equation" ? "Equation active" : "Observed rows active"}</small>}
    </div>}
    {hasLegacyEquation && <p className="muted">Current: manually specified equation.</p>}
    {manual && <>
      <p className="muted">Fitting not implemented. Set parameters manually.</p>
      <fieldset className="marginal-equation" disabled={running || stale}>
        <EquationBlock node={info.node!} document={workingDocument} mechanism={mechanism} isData={false} parents={[]} hideLawPicker fittingAvailable={false}
          onMechanism={(_id, patch) => setManualDraft({ mechanism: normalizeNodeMechanism({ ...mechanism, ...patch }), baselineSignature: manualDraft?.baselineSignature ?? info.signature })}
          onCoefficient={() => {}} onPinNumber={() => {}} onUnpinKey={() => {}} onUnlearnNumber={() => {}} onResponseLaw={() => {}} />
      </fieldset>
    </>}
    {parameterModel && <fieldset className="marginal-equation" disabled={running || stale}>
      <StatisticalEquationEditor model={parameterModel} factor={Object.values(parameterModel.factors)[0]!}
        nodes={document.graph.nodes} viewKey={`${document.id}:${nodeId}`} familyControl={familyPicker}
        point={draft ? null : point} onChange={model => {
          setDraft({ ...(draft ?? createMarginalDraft(withKind(useWorkbenchStore.getState().document, nodeId, draftKind), nodeId, fittingFamily)), model });
          setError(null);
        }} />
    </fieldset>}
    <div className="marginal-fit-actions">
      <button type="button" className="generation-fit" disabled={running || !family || !info.values.length || stale} onClick={() => void execute()}>
        {running ? "Fitting…" : manual || fixed ? "Apply parameters" : `Fit ${nodeLabel}…`}
      </button>
      {changed && <button type="button" disabled={running} onClick={discard}>Discard changes</button>}
    </div>
    {!info.values.length && <p className="marginal-error">No finite observations are available.</p>}
    {error && <p role="alert" className="marginal-error">{error}</p>}
    {fitReview && <GraphInferencePanel document={fitReview.document} selectedNodeIds={[nodeId]}
      onClose={() => setFitReview(null)}
      onCommit={next => setFitReview(review => review ? { ...review, document: next } : null)}
      onComplete={result => {
        const selection = result.response.run.selection!;
        const model = fitReview.document.dgp.statisticalModel!;
        const candidate = { ...fitReview.candidate, model: { ...model,
          factors: Object.fromEntries(selection.factorIds.map(id => [id, model.factors[id]!])),
          parameters: model.parameters.filter(parameter => selection.parameterIds.includes(parameter.id)),
          relations: Object.fromEntries(Object.entries(model.relations ?? {}).filter(([, relation]) => selection.factorIds.includes(relation.factorId)))
        } };
        const latest = withKind(useWorkbenchStore.getState().document, nodeId, draftKind);
        const accepted = acceptMarginalModel(latest, candidate, result.response.run, result.artifact!.hash);
        useWorkbenchStore.getState().commit(result.response.run.draws.length ? applyFit(accepted, result) : accepted);
        setFitReview(null);
        discard();
      }} /> }
  </div>;
}
