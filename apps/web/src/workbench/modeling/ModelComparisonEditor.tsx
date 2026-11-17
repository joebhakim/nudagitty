import { MixtureParameterEditor, mixtureForNode } from "./ManualEm";
import { specifyNormalMixtureGraph } from "@nudagitty/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { DgpAuthoringCommand, ModelDocument, ModelFacet, StatisticalModelIntent, EditableStatisticalFamily, StatisticalRelationIntent } from "@nudagitty/core";
import {
  addEdge, addReferenceDgp, applyModelFacetCommand, copyReferenceModelForm, documentObservedData, emptyStatisticalModel, mergeStatisticalModels,
  modelFacetDocument, modelFacetGraph, modelNodeFacets, regenerateReferenceObservations, setModelNodeMembership,
  statisticalModelFromEquationDgp, updateNode, useObservationDataset, referenceGenerationIssue, referenceGenerationScope, replaceStatisticalFactorFamily,
  addStatisticalRelation, removeStatisticalRelation, statisticalRelations, nodeValueChoice, setNodeValueChoice
} from "@nudagitty/core";
import { GraphFactorEditor } from "../editing/StatisticalModelEditor";
import { ModelFacetControls } from "./ModelFacetControls";
import { NodeSourceToggle } from "./NodeSourceToggle";
import { selectedFit, fitInUse, fitTitle } from "../inference/fitResults";
import type { StoredInferenceResult } from "../inference/runStore";
import type { Selection } from "../canvas/types";
import { useWorkbenchStore } from "../../app/state/workbenchStore";

export type ModelPart = "contributions" | "joint" | "response" | "noise";
export type ModelFocus = { nodeId: string; part: ModelPart; nonce: number };

export function specifyFacetModel(document: ModelDocument, facet: ModelFacet, id: string, family?: EditableStatisticalFamily): ModelDocument {
  const base = setModelNodeMembership(document, facet, id, true);
  let addition = statisticalModelFromEquationDgp(modelFacetDocument(base, facet), [id]);
  if (family) addition = replaceStatisticalFactorFamily(addition, id, family);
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

/** One undoable operation for a single quick-add, a batch, or a connection to a specific argument. */
export function connectModelParents(document: ModelDocument, facet: ModelFacet, targetId: string, sourceIds: string[], target: StatisticalRelationIntent["target"] = "linear_predictor"): ModelDocument {
  const view = modelFacetDocument(document, facet);
  const descendants = new Set([targetId]);
  for (let changed = true; changed;) { changed = false; for (const edge of view.graph.edges) if (edge.kind === "directed" && descendants.has(edge.source) && !descendants.has(edge.target)) { descendants.add(edge.target); changed = true; } }
  if (sourceIds.some(id => descendants.has(id))) throw new Error("This connection would create a directed cycle.");
  let graph = { ...view.graph, nodes: modelFacetGraph(document).nodes };
  for (const source of sourceIds) graph = addEdge(graph, source, targetId, "directed");
  const connected = applyModelFacetCommand(document, facet, { kind: "replace_graph", graph });
  if (!connected.ok) throw new Error(connected.conflict.message);
  let next = connected.document;
  if (!Object.values(modelFacetDocument(next, facet).dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === targetId)) next = specifyFacetModel(next, facet, targetId);
  let model = modelFacetDocument(next, facet).dgp.statisticalModel!;
  for (const source of sourceIds) {
    const edge = graph.edges.find(e => e.kind === "directed" && e.source === source && e.target === targetId)!;
    if (target === "scale_predictor" && !view.dgp.statisticalModel?.relations?.[edge.id]) model = removeStatisticalRelation(model, edge.id, "linear_predictor");
    model = addStatisticalRelation(model, edge, graph.nodes.find(n => n.id === source), target);
  }
  const result = applyModelFacetCommand(next, facet, { kind: "set_statistical_model", model });
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}

export function ModelComparisonEditor({ document, facet, onFacet, selection, selectedNodeIds, onCommit, focus, extras,
  fitControls, results = [], onUndo, onOpenData }: {
  document: ModelDocument; facet: ModelFacet; onFacet: (facet: ModelFacet) => void; selection: Selection;
  selectedNodeIds?: string[]; onCommit: (document: ModelDocument) => void; focus: ModelFocus | null; extras?: ReactNode;
  fitControls?: ReactNode; results?: StoredInferenceResult[]; onUndo?: () => void;
  onOpenData?: (datasetId: string, column: string) => void;
}) {
  const view = modelFacetDocument(document, facet);
  const graph = modelFacetGraph(document);
  const editingGraph = { ...view.graph, nodes: graph.nodes.map(n => view.graph.nodes.find(member => member.id === n.id) ?? n) };
  const edge = selection?.kind === "edge" ? view.graph.edges.find(e => e.id === selection.id) : undefined;
  const ids = edge ? [edge.target] : selectedNodeIds ?? (selection?.kind === "node" ? [selection.id] : []);
  const nodes = ids.flatMap(id => { const n = graph.nodes.find(n => n.id === id); return n ? [n] : []; });
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [seed, setSeed] = useState(document.referenceDgp?.sample?.seed ?? 1);
  const [rows, setRows] = useState(document.referenceDgp?.sample?.rows ?? 500);
  const selectionKey = ids.join("\0");
  useEffect(() => { setError(null); }, [document, facet, selectionKey]);
  useEffect(() => {
    if (!focus || !ids.includes(focus.nodeId)) return;
    const card = root.current?.querySelector<HTMLElement>(`[data-model-node="${CSS.escape(focus.nodeId)}"]`);
    if (card instanceof HTMLDetailsElement) card.open = true;
    const target = card?.querySelector<HTMLElement>(`[data-model-part="${focus.part}"]`);
    if (target instanceof HTMLDetailsElement) target.open = true;
    if (target instanceof HTMLButtonElement) target.click();
    target?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  const safely = (action: () => ModelDocument) => {
    try { onCommit(action()); setError(null); } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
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
  const addModel = (id: string, family?: EditableStatisticalFamily) => safely(() => specifyFacetModel(document, facet, id, family));
  const observed = useMemo(() => documentObservedData(document), [document.data]);
  const bindings = nodes.flatMap(node => { const b = observed.column(node.id); return b ? [b] : []; });
  const tables = [...new Set(bindings.map(b => b.datasetId))];
  const generationScope = useMemo(() => referenceGenerationScope(document, ids), [document.referenceDgp, selectionKey]);
  const generationIssue = useMemo(() => referenceGenerationIssue(document, ids), [document.referenceDgp, document.data, selectionKey]);
  const lastFits = [...new Map(nodes.flatMap(node => { const result = selectedFit(results, node.id, document); return result ? [[result.id, result] as const] : []; })).values()];
  const inactiveFits = lastFits.filter(result => !fitInUse(document, result.response.run));
  const activeJoint = (document.scenario.runBindings ?? []).find(binding => !binding.em && binding.factorIds.length > 1 &&
    binding.factorIds.some(id => ids.includes(view.dgp.statisticalModel?.factors[id]?.nodeId ?? "")));
  const names = (nodeIds: string[]) => nodeIds.map(id => graph.nodes.find(n => n.id === id)?.label ?? id).join(", ");
  const removeEdge = (edgeId: string) => command([{ kind: "replace_graph", graph: { ...view.graph, edges: view.graph.edges.filter(e => e.id !== edgeId) } }]);
  const renderNode = (node: typeof nodes[number]) => {
    const membership = modelNodeFacets(document)[node.id];
    const factor = Object.values(view.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === node.id);
    const legacyEquation = !factor && ["equation", "copula"].includes(view.dgp.nodeSources[node.id]?.kind ?? "") && facet === "analyst";
    const toggleParent = (source: string, included: boolean) => {
      const existing = view.graph.edges.find(e => e.source === source && e.target === node.id && e.kind === "directed");
      const next = included ? addEdge(editingGraph, source, node.id, "directed") : { ...editingGraph, edges: editingGraph.edges.filter(e => e.id !== existing?.id) };
      command([{ kind: "replace_graph", graph: next }]);
    };
    const unavailable = new Set([node.id]);
    for (let changed = true; changed;) { changed = false; for (const edge of view.graph.edges) if (edge.kind === "directed" && unavailable.has(edge.source) && !unavailable.has(edge.target)) { unavailable.add(edge.target); changed = true; } }
    for (const block of Object.values(document.dgp.empiricalBlocks)) if (block.sourceNodeId) unavailable.add(block.sourceNodeId);
    const removeContribution = (relation: StatisticalRelationIntent) => safely(() => {
      const model = removeStatisticalRelation(view.dgp.statisticalModel!, relation.edgeId, relation.target);
      let result = applyModelFacetCommand(document, facet, { kind: "set_statistical_model", model });
      if (!result.ok) throw new Error(result.conflict.message);
      const stillUsed = statisticalRelations(model).some(r => r.edgeId === relation.edgeId) || Object.values(model.factors).some(f => f.nodeId === relation.targetNodeId && f.jointTerms?.some(t => t.sourceNodeIds.includes(relation.sourceNodeId)));
      if (!stillUsed) result = applyModelFacetCommand(result.document, facet, { kind: "replace_graph", graph: { ...view.graph, edges: view.graph.edges.filter(e => e.id !== relation.edgeId) } });
      if (!result.ok) throw new Error(result.conflict.message);
      if (selection?.kind === "edge" && selection.id === relation.edgeId && !stillUsed) useWorkbenchStore.getState().setSelection({ kind: "node", id: node.id });
      return result.document;
    });
    const mixture = facet === "analyst" ? mixtureForNode(document, node.id) : null;
    const categoryParent = view.graph.edges.filter(e => e.target === node.id && e.kind === "directed").map(e => graph.nodes.find(n => n.id === e.source))
      .find(n => n?.variable.valueType === "categorical" && n.variable.categories.length === 2 && !document.data.attachments.some(a => a.nodeId === n.id));
    return <>
      {facet === "analyst" && <NodeSourceToggle state={nodeValueChoice(document, node.id)} label={node.label || node.id} showLabels inline
        onChange={choice => safely(() => setNodeValueChoice(document, node.id, choice))} />}
      {mixture ? <><MixtureParameterEditor document={document} spec={mixture} nodeId={node.id} onCommit={onCommit} />
        <details><summary>Distribution and parents</summary><GraphFactorEditor document={view} node={node} onChange={changeModel} onAdd={addModel}
          availableParents={graph.nodes.filter(n => !unavailable.has(n.id))} onAddParents={(ids, target) => safely(() => connectModelParents(document, facet, node.id, ids, target))}
          onRemoveContribution={removeContribution} onDeleteEdge={removeEdge} /></details></> : legacyEquation ? <div className="legacy-equation-editor">{nodes.length === 1 && extras}
        <button type="button" onClick={() => addModel(node.id)} title="Use this distribution and its parent contributions as a model to estimate from recorded rows.">Set up fit for {node.label || node.id}</button></div> :
        <GraphFactorEditor document={view} node={node} selectedEdgeId={edge?.target === node.id ? edge.id : undefined} generator={facet === "dgp"}
          viewKey={`${document.id}:${facet}:${node.id}`} onChange={changeModel} onAdd={addModel}
          availableParents={graph.nodes.filter(n => !unavailable.has(n.id))}
          onAddParents={(ids, target) => safely(() => connectModelParents(document, facet, node.id, ids, target))}
          onRemoveContribution={removeContribution}
          onRelationSemantics={facet === "analyst" ? (edgeId, statistical, causal) => command([{ kind: "set_relation_semantics", edgeId, statistical, causal }]) : undefined}
          onDeleteEdge={removeEdge} />}
      {!mixture && facet === "analyst" && categoryParent && factor?.distribution.family === "normal" && <button type="button" onClick={() => safely(() => specifyNormalMixtureGraph(document, node.id, categoryParent.id))}>Normal by category · μ[{categoryParent.label}], σ[{categoryParent.label}]</button>}
      {!mixture && facet === "analyst" && factor?.form?.kind === "normal_mixture" && <button type="button" onClick={() => safely(() => specifyNormalMixtureGraph(document, node.id))}>Show component variable · step EM</button>}
      <details className="model-variable-settings"><summary>Variable</summary>
        <label className="field"><span>Name</span><input aria-label={`${node.id} display name`} value={node.label || node.id}
          onChange={event => command([{ kind: "replace_graph", graph: updateNode(editingGraph, node.id, { label: event.target.value }) }])} /></label>
        <label className="field"><span>Unit</span><input value={node.variable.unit}
          onChange={event => command([{ kind: "replace_graph", graph: updateNode(editingGraph, node.id, { variable: { ...node.variable, unit: event.target.value } }) }])} /></label>
        <label><input type="checkbox" checked={node.roles.latent} onChange={event => command([{ kind: "replace_graph", graph: updateNode(editingGraph, node.id, { roles: { ...node.roles, latent: event.target.checked } }) }])} />Latent</label>
        <div className="model-membership">{(["analyst", ...(document.referenceDgp ? ["dgp"] : [])] as ModelFacet[]).map(member =>
          <label key={member} className={`facet-${member}`}><input type="checkbox" checked={membership?.[member] ?? false}
            onChange={event => safely(() => setModelNodeMembership(document, member, node.id, event.target.checked))} />{member === "dgp" ? "Reference" : "Model"}</label>)}</div>
      </details>
      {legacyEquation && <details className="model-topology"><summary>Parents</summary><div className="model-parent-grid">
        {graph.nodes.filter(n => n.id !== node.id && !Object.values(document.dgp.empiricalBlocks).some(b => b.sourceNodeId === n.id)).map(parent =>
          <label key={parent.id}><input type="checkbox" checked={view.graph.edges.some(e => e.kind === "directed" && e.source === parent.id && e.target === node.id)}
            onChange={event => toggleParent(parent.id, event.target.checked)} /><code>{parent.label || parent.id}</code></label>)}
      </div></details>}
      {facet === "analyst" && document.referenceDgp && <details><summary>Compare specifications</summary>
        <button type="button" onClick={() => safely(() => copyReferenceModelForm(document, node.id))}>Copy reference form</button>
        <small>Replaces parents and functions; parameters remain to estimate.</small>
      </details>}
      {!legacyEquation && facet === "analyst" && nodes.length === 1 && extras}
    </>;
  };
  return <div ref={root} className={`model-comparison-editor facet-${facet}`}>
    <ModelFacetControls value={facet} onChange={onFacet} hasGenerator={Boolean(document.referenceDgp)} />
    {!nodes.length ? <p className="muted">Select variables.</p> : <>
      <div className="model-selection" aria-label="Selected variables">{nodes.map(node => <code key={node.id}>{node.label || node.id}</code>)}</div>
      <details className="observation-attachment"><summary>Data · {bindings.length ? tables.length === 1 ? `${observed.resolve(bindings[0]!)?.dataset.rows.length ?? 0} rows` : `${tables.length} tables` : "unobserved"}</summary>
        {tables.map(datasetId => <div key={datasetId}>
          <span>{document.data.datasets[datasetId]?.name ?? datasetId}</span>
          <small>{names(bindings.filter(b => b.datasetId === datasetId).map(b => b.nodeId))}{bindings.filter(b => b.datasetId === datasetId).length > 1 ? " · paired by row" : ""}</small>
          {onOpenData && <button type="button" onClick={() => onOpenData(datasetId, bindings.find(b => b.datasetId === datasetId)!.column)}>Open</button>}

        </div>)}
        {nodes.map(node => {
          const choices = [...new Set(document.data.attachments.filter(a => a.nodeId === node.id).map(a => a.datasetId))];
          return choices.length > 1 && <label key={node.id}>{node.label}<select aria-label={`${node.id} observation table`} value={observed.column(node.id)?.datasetId}
            onChange={event => safely(() => useObservationDataset(document, event.target.value))}>{choices.map(id => <option key={id} value={id}>{document.data.datasets[id]?.name ?? id}</option>)}</select></label>;
        })}
      </details>
      {nodes.map(node => {
        const factor = Object.values(view.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === node.id);
        const binding = factor && document.scenario.runBindings?.find(binding => binding.factorIds.includes(factor.id));
        const active = binding && !binding.stale;
        const status = !factor ? nodeValueChoice(view, node.id).active === "dgp" ? "DGP specified" : "Unspecified" : facet === "dgp" ? "" : active ? binding?.em ? binding.em.iteration === 0 ? "Starting values" : `Estimates · iteration ${binding.em.iteration}` : "Fitted" : binding?.stale || selectedFit(results, node.id, document) ? "Needs refit" : "Unfitted";
        return nodes.length === 1 ? <div key={`${facet}:${node.id}`} data-model-node={node.id} className="model-node-card"><small className="model-status">{status}</small>{renderNode(node)}</div> :
          <details key={`${facet}:${node.id}`} data-model-node={node.id} className="model-node-card"><summary>
            <code>{node.label || node.id}{factor?.conditionalOn.length ? ` | ${names(factor.conditionalOn)}` : ""}</code><span>{factor?.distribution.family ?? ""} · {status}</span>
          </summary>{renderNode(node)}</details>;
      })}
      {facet === "analyst" && <>
        {inactiveFits.map(result => <p className="fit-impact" role="status" key={result.id}>Needs refit: {fitTitle(result.response.run, result.model)} {onUndo && <button type="button" onClick={onUndo}>Undo</button>}</p>)}
        {!inactiveFits.length && activeJoint && <small className="fit-impact">Joint fit: {names(activeJoint.factorIds.flatMap(id => view.dgp.statisticalModel?.factors[id] ? [view.dgp.statisticalModel.factors[id]!.nodeId] : []))} · edits require refitting</small>}
      </>}
    </>}
    <div hidden={facet !== "analyst" || nodes.length === 0}>{fitControls}</div>
    {facet === "dgp" && document.referenceDgp && <details className="generator-sample-controls"><summary>Generate</summary>
      <small>Record: {names(generationScope.recordIds) || "select observed variables"}</small>
      {generationScope.requiredIds.length > generationScope.recordIds.length && <small>Also simulate: {names(generationScope.requiredIds.filter(id => !generationScope.recordIds.includes(id)))}</small>}
      <div className="sample-inputs"><label>Rows<input type="number" min={1} max={100000} value={rows} onChange={event => setRows(Number(event.target.value))} /></label>
        <label>Seed<input type="number" value={seed} onChange={event => setSeed(Number(event.target.value))} /></label></div>
      <button type="button" className="facet-dgp" disabled={Boolean(generationIssue)} title={generationIssue ?? undefined} aria-description={generationIssue ?? undefined}
        onClick={() => safely(() => regenerateReferenceObservations(document, rows, seed, ids))}>Generate new table</button>
      {generationIssue && <small role="status">{generationIssue}</small>}
      <small>Selects the new table; affected fits need refitting.</small>
    </details>}
    {!document.referenceDgp && <details className="generator-sample-controls"><summary>Compare</summary>
      <button type="button" onClick={() => { safely(() => addReferenceDgp(document)); onFacet("dgp"); }}>Add reference model</button>
    </details>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
