import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { DgpAuthoringCommand, ModelDocument, ModelFacet, StatisticalModelIntent } from "@nudagitty/core";
import {
  addEdge, addReferenceDgp, applyModelFacetCommand, copyReferenceModelForm, documentObservedData, emptyStatisticalModel, mergeStatisticalModels,
  modelFacetDocument, modelFacetGraph, modelNodeFacets, referenceDgpSignature, regenerateReferenceObservations, setModelNodeMembership,
  statisticalModelFromEquationDgp, updateNode, useObservationDataset, measurementModelCandidate, referenceGenerationIssue
} from "@nudagitty/core";
import { GraphFactorEditor } from "../editing/StatisticalModelEditor";
import { ModelFacetControls } from "./ModelFacetControls";
import type { Selection } from "../canvas/types";

export type ModelPart = "contributions" | "joint" | "response" | "noise";
export type ModelFocus = { nodeId: string; part: ModelPart; nonce: number };

export function specifyFacetModel(document: ModelDocument, facet: ModelFacet, id: string): ModelDocument {
  const base = setModelNodeMembership(document, facet, id, true);
  const addition = statisticalModelFromEquationDgp(modelFacetDocument(base, facet), [id]);
  // Optimizer starts are not supplied generator values.
  const model = mergeStatisticalModels(modelFacetDocument(base, facet).dgp.statisticalModel ?? emptyStatisticalModel(), addition);
  const result = applyModelFacetCommand(base, facet, { kind: "set_statistical_model", model });
  if (!result.ok) throw new Error(result.conflict.message);
  if (facet === "analyst") return result.document;
  const source = applyModelFacetCommand(result.document, facet, { kind: "set_scenario_value_source", nodeId: id,
    source: { kind: "statistical_model", factorId: Object.values(model.factors).find(f => f.nodeId === id)!.id } });
  if (!source.ok) throw new Error(source.conflict.message);
  return source.document;
}

export function ModelComparisonEditor({ document, facet, onFacet, selection, onCommit, onFit, focus, extras }: {
  document: ModelDocument; facet: ModelFacet; onFacet: (facet: ModelFacet) => void; selection: Selection;
  onCommit: (document: ModelDocument) => void; onFit: (nodeId: string) => void; focus: ModelFocus | null; extras?: ReactNode;
}) {
  const view = modelFacetDocument(document, facet);
  const graph = modelFacetGraph(document);
  const editingGraph = { ...view.graph, nodes: graph.nodes.map(n => view.graph.nodes.find(member => member.id === n.id) ?? n) };
  const edge = selection?.kind === "edge" ? graph.edges.find(e => e.id === selection.id) : undefined;
  const nodeId = edge?.target ?? (selection?.kind === "node" ? selection.id : undefined);
  const node = view.graph.nodes.find(n => n.id === nodeId) ?? graph.nodes.find(n => n.id === nodeId);
  const membership = node ? modelNodeFacets(document)[node.id] : undefined;
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [seed, setSeed] = useState(document.referenceDgp?.sample?.seed ?? 1);
  const [rows, setRows] = useState(document.referenceDgp?.sample?.rows ?? 500);
  useEffect(() => { setError(null); }, [document, facet, nodeId]);
  useEffect(() => {
    if (focus?.nodeId !== nodeId) return;
    const target = root.current?.querySelector<HTMLElement>(`[data-model-part="${focus?.part}"]`);
    if (target instanceof HTMLDetailsElement) target.open = true;
    target?.scrollIntoView({ block: "nearest" });
  }, [focus, nodeId]);
  const safely = (action: () => ModelDocument) => {
    try { onCommit(action()); } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
  };
  const command = (commands: DgpAuthoringCommand[]) => safely(() => {
    let next = document;
    for (const command of commands) {
      const result = applyModelFacetCommand(next, facet, command);
      if (!result.ok) throw new Error(result.conflict.message);
      next = result.document;
    }
    return next;
  });
  const changeModel = (model: StatisticalModelIntent) => command([{ kind: "set_statistical_model", model }]);
  const addModel = (id: string) => safely(() => specifyFacetModel(document, facet, id));
  const generationIssue = useMemo(() => referenceGenerationIssue(document), [document.referenceDgp, document.data]);
  const toggleParent = (source: string, included: boolean) => {
    const existing = view.graph.edges.find(e => e.source === source && e.target === nodeId && e.kind === "directed");
    const shared = editingGraph;
    const next = included ? addEdge(shared, source, nodeId!, "directed") : { ...shared, edges: shared.edges.filter(e => e !== existing) };
    const added = next.edges.find(e => e.source === source && e.target === nodeId && e.kind === "directed");
    command([{ kind: "replace_graph", graph: next }, ...(included && added ? [{ kind: "set_relation_semantics" as const, edgeId: added.id, statistical: true, causal: true }] : [])]);
  };
  const observed = useMemo(() => documentObservedData(document), [document.data]);
  const binding = node ? observed.column(node.id) : null;
  const asset = binding ? observed.resolve(binding) : null;
  const measurement = measurementModelCandidate(document);
  const fitIds = measurement?.readings.map(n => n.id) ?? (nodeId ? [nodeId] : []);
  const hasFitRows = fitIds.some(id => { const b = observed.column(id); return b && (observed.resolve(b)?.dataset.rows.length ?? 0) > 0; });
  const descriptor = binding ? document.data.datasets[binding.datasetId] : undefined;
  const provenance = descriptor?.generatedFrom;
  const earlier = provenance && document.referenceDgp && provenance.signature !== referenceDgpSignature(document.referenceDgp);
  const currentFactor = Object.values(view.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === nodeId);
  const legacyEquation = node && !currentFactor && view.dgp.nodeSources[node.id]?.kind === "equation" &&
    (!view.scenario.valueSources?.[node.id] || view.scenario.valueSources[node.id]?.kind === "equation") && facet === "analyst";
  return <div ref={root} className={`model-comparison-editor facet-${facet}`}>
    <ModelFacetControls value={facet} onChange={onFacet} hasGenerator={Boolean(document.referenceDgp)} />
    {!node && <p>Select a variable, arrow, or input junction to edit its model.</p>}
    {node && <>
      <div className="observation-attachment">
        <strong>Observations</strong>{binding && asset ? <>
          <span>{asset.dataset.rows.length.toLocaleString()} rows · <code>{binding.column}</code></span>
          <label>Table<select aria-label="Observation table" value={binding.datasetId} onChange={event => safely(() => useObservationDataset(document, event.target.value))}>
            {[...new Set(document.data.attachments.filter(a => a.nodeId === node.id).map(a => a.datasetId))].map(id => <option key={id} value={id}>{document.data.datasets[id]?.name ?? id}</option>)}
          </select></label>
          {provenance && <small>Sampled · seed {provenance.seed} · generator {provenance.signature}{earlier ? " · earlier specification" : ""}</small>}
        </> : <span>{node.roles.latent ? "Unobserved · latent" : "No recorded observations"}</span>}
      </div>
      {legacyEquation ? <div className="legacy-equation-editor"><small>Authored equation · existing SEM</small>{extras}
        <button type="button" onClick={() => addModel(node.id)}>Specify a likelihood for fitting…</button></div> : <>
        <GraphFactorEditor document={view} node={node} selectedEdgeId={edge?.id} generator={facet === "dgp"}
          viewKey={`${document.id}:${facet}:${node.id}`} onChange={changeModel} onAdd={addModel}
          onFit={facet === "analyst" ? () => onFit(node.id) : undefined} fitDisabledReason={hasFitRows ? undefined : "Record observations before fitting."}
          onRelationSemantics={facet === "analyst" ? (edgeId, statistical, causal) => command([{ kind: "set_relation_semantics", edgeId, statistical, causal }]) : undefined}
          onDeleteEdge={edgeId => command([{ kind: "replace_graph", graph: { ...view.graph, edges: view.graph.edges.filter(e => e.id !== edgeId) } }])} />
        {facet === "analyst" && measurement && !currentFactor && <button type="button" disabled={!hasFitRows} onClick={() => onFit(node.id)}>Specify and fit measurement model…</button>}
      </>}
      <details className="model-variable-settings"><summary>Variable</summary>
        <label className="field"><span>Name</span><input aria-label="Variable display name" value={node.label || node.id}
          onChange={event => command([{ kind: "replace_graph", graph: updateNode(editingGraph, node.id, { label: event.target.value }) }])} /></label>
        <label className="field"><span>Unit</span><input value={node.variable.unit}
          onChange={event => command([{ kind: "replace_graph", graph: updateNode(editingGraph, node.id, { variable: { ...node.variable, unit: event.target.value } }) }])} /></label>
        <label><input type="checkbox" checked={node.roles.latent} onChange={event => command([{ kind: "replace_graph", graph: updateNode(editingGraph, node.id, { roles: { ...node.roles, latent: event.target.checked } }) }])} /> Latent variable</label>
        <div className="model-membership"><span>Belongs to</span>{(["analyst", ...(document.referenceDgp ? ["dgp"] : [])] as ModelFacet[]).map(member =>
          <label key={member} className={`facet-${member}`}><input type="checkbox" checked={membership?.[member] ?? false}
            onChange={event => safely(() => setModelNodeMembership(document, member, node.id, event.target.checked))} />{member === "dgp" ? "Generator" : "Analyst"}</label>)}</div>
      </details>
      <details className="model-topology"><summary>Parents · {view.graph.edges.filter(e => e.target === node.id && view.dgp.edgeRealizations[e.id]?.kind !== "source_relation").length}</summary>
        <div className="model-parent-grid">{graph.nodes.filter(n => n.id !== node.id && !Object.values(document.dgp.empiricalBlocks).some(b => b.sourceNodeId === n.id)).map(parent => {
          const included = view.graph.edges.some(e => e.kind === "directed" && e.source === parent.id && e.target === node.id);
          return <label key={parent.id}><input type="checkbox" checked={included} onChange={event => toggleParent(parent.id, event.target.checked)} /><code>{parent.label || parent.id}</code></label>;
        })}</div>
      </details>
      {facet === "analyst" && document.referenceDgp && <details><summary>Compare specifications</summary>
        <button type="button" onClick={() => safely(() => copyReferenceModelForm(document, node.id))}>Copy generator form</button>
        <small>Copies parents and functions; coefficients remain to be estimated.</small>
      </details>}
      {!legacyEquation && facet === "analyst" && extras}
    </>}
    {document.referenceDgp ? <details className="generator-sample-controls"><summary>Generate recorded observations</summary>
      <div className="sample-inputs"><label>Rows<input type="number" min={1} max={100000} value={rows} onChange={event => setRows(Number(event.target.value))} /></label>
        <label>Seed<input type="number" value={seed} onChange={event => setSeed(Number(event.target.value))} /></label></div>
      <button type="button" className="facet-dgp" disabled={Boolean(generationIssue)} title={generationIssue ?? undefined}
        onClick={() => safely(() => regenerateReferenceObservations(document, rows, seed))}>Generate observations</button>
      {generationIssue && <small>{generationIssue}</small>}
      <small>Creates and selects a new table. Earlier tables remain available; affected fits must be rerun.</small>
    </details> : <details className="generator-sample-controls"><summary>Supply a generator</summary>
      <p>An authored generator is a separate specification. It does not establish how imported observations were produced.</p>
      <button type="button" onClick={() => { safely(() => addReferenceDgp(document)); onFacet("dgp"); }}>Add generator</button>
    </details>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
