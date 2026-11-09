import { useEffect, useRef, useState } from "react";
import type { DgpAuthoringCommand, ModelDocument, ModelFacet, StatisticalModelIntent } from "@nudagitty/core";
import {
  addEdge, applyModelFacetCommand, copyReferenceModelForm, mergeStatisticalModels,
  modelFacetDocument, modelFacetGraph, referenceDgpSignature, regenerateReferenceObservations, statisticalModelFromEquationDgp, updateNode
} from "@nudagitty/core";
import { GraphFactorEditor } from "../editing/StatisticalModelEditor";
import { ModelFacetControls } from "./ModelFacetControls";
import type { Selection } from "../canvas/types";

export type ModelPart = "contributions" | "joint" | "response" | "noise";
export type ModelFocus = { nodeId: string; part: ModelPart; nonce: number };

export function ModelComparisonEditor({ document, facet, onFacet, selection, onCommit, onFit, focus }: {
  document: ModelDocument; facet: ModelFacet; onFacet: (facet: ModelFacet) => void; selection: Selection;
  onCommit: (document: ModelDocument) => void; onFit: (nodeId: string) => void; focus: ModelFocus | null;
}) {
  const view = modelFacetDocument(document, facet);
  const graph = modelFacetGraph(document);
  const edge = selection?.kind === "edge" ? graph.edges.find(e => e.id === selection.id) : undefined;
  const nodeId = edge?.target ?? (selection?.kind === "node" ? selection.id : undefined);
  const node = graph.nodes.find(n => n.id === nodeId);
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
  const addModel = (id: string) => {
    try {
      const addition = statisticalModelFromEquationDgp(view, [id]);
      const model = mergeStatisticalModels(view.dgp.statisticalModel!, addition);
      command([{ kind: "set_statistical_model", model }, ...(facet === "dgp" ? [{ kind: "set_scenario_value_source" as const,
        nodeId: id, source: { kind: "statistical_model" as const, factorId: Object.values(model.factors).find(f => f.nodeId === id)!.id } }] : [])]);
    } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
  };
  const toggleParent = (source: string, included: boolean) => {
    const existing = view.graph.edges.find(e => e.source === source && e.target === nodeId && e.kind === "directed");
    const graph = included ? addEdge(view.graph, source, nodeId!, "directed")
      : { ...view.graph, edges: view.graph.edges.filter(e => e !== existing) };
    const added = graph.edges.find(e => e.source === source && e.target === nodeId && e.kind === "directed");
    command([{ kind: "replace_graph", graph }, ...(included && added ? [{ kind: "set_relation_semantics" as const, edgeId: added.id, statistical: true, causal: true }] : [])]);
  };
  const sample = document.referenceDgp?.sample;
  const staleSample = sample && sample.signature !== referenceDgpSignature(document.referenceDgp!);
  return <div ref={root} className={`model-comparison-editor facet-${facet}`}>
    <ModelFacetControls value={facet} onChange={onFacet} />
    <div className="facet-scope-label">{facet === "dgp" ? "Generates new observations" : "Specified and fitted by the analyst"}</div>
    {!node && <p>Select a variable, arrow, or input junction to edit its model.</p>}
    {node && <>
      <GraphFactorEditor document={view} node={node} selectedEdgeId={edge?.id}
        viewKey={`${document.id}:${facet}:${node.id}`} onChange={changeModel} onAdd={addModel}
        onFit={facet === "analyst" ? () => onFit(node.id) : undefined}
        onRelationSemantics={facet === "analyst" ? (edgeId, statistical, causal) => command([{ kind: "set_relation_semantics", edgeId, statistical, causal }]) : undefined}
        onDeleteEdge={edgeId => command([{ kind: "replace_graph", graph: { ...view.graph, edges: view.graph.edges.filter(e => e.id !== edgeId) } }])} />
      <details className="model-variable-settings"><summary>Variable · shared</summary>
        <label className="field"><span>Name</span><input aria-label="Variable display name" value={node.label || node.id}
          onChange={event => command([{ kind: "replace_graph", graph: updateNode(view.graph, node.id, { label: event.target.value }) }])} /></label>
        <label className="field"><span>Unit</span><input value={node.variable.unit}
          onChange={event => command([{ kind: "replace_graph", graph: updateNode(view.graph, node.id, { variable: { ...node.variable, unit: event.target.value } }) }])} /></label>
        <label><input type="checkbox" checked={node.roles.latent} onChange={event => command([{ kind: "replace_graph", graph: updateNode(view.graph, node.id, { roles: { ...node.roles, latent: event.target.checked } }) }])} /> Latent variable</label>
        <small>Shared by both specifications. Changing this does not delete recorded columns.</small>
      </details>
      <details className="model-topology"><summary>Parents in {facet === "dgp" ? "generator" : "analyst model"} · {view.graph.edges.filter(e => e.target === node.id).length}</summary>
        <div className="model-parent-grid">{graph.nodes.filter(n => n.id !== node.id).map(parent => {
          const included = view.graph.edges.some(e => e.kind === "directed" && e.source === parent.id && e.target === node.id);
          return <label key={parent.id}><input type="checkbox" checked={included} onChange={event => toggleParent(parent.id, event.target.checked)} /><code>{parent.label || parent.id}</code></label>;
        })}</div>
        <small>Changing a parent changes only this specification.</small>
      </details>
      {facet === "analyst" && document.referenceDgp && <details className="model-teaching-actions"><summary>Compare specifications</summary>
        <button type="button" onClick={() => safely(() => copyReferenceModelForm(document, node.id))}>Copy generator form</button>
        <small>Copies parents and functions; coefficients remain to be estimated.</small>
      </details>}
    </>}
    <details className="generator-sample-controls"><summary>Observed sample · {(sample?.rows ?? Object.values(document.data.datasets)[0]?.data?.rows.length ?? 0).toLocaleString()} rows{staleSample ? " · earlier generator" : ""}</summary>
      <p>{staleSample ? "These observations came from an earlier generator specification." : "Both specifications use the same recorded observations."}</p>
      <div className="sample-inputs"><label>Rows<input type="number" min={1} max={100000} value={rows} onChange={event => setRows(Number(event.target.value))} /></label>
        <label>Seed<input type="number" value={seed} onChange={event => setSeed(Number(event.target.value))} /></label></div>
      <button type="button" className="facet-dgp" onClick={() => safely(() => regenerateReferenceObservations(document, rows, seed))}>Generate observations</button>
      <small>Replaces this sample and clears its active fit. Undo restores both.</small>
    </details>
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
