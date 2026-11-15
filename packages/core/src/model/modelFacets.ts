import { applyDgpCommand } from "./commands";
import type { DgpAuthoringCommand, DgpCommandResult } from "./commands";
import type { ModelDocument, ModelFacet, ReferenceDgp } from "./types";
import { fingerprint } from "../probabilistic/math";
import type { GraphModel } from "../graph/types";
import { createModelDocument } from "./document";
import { statisticalModelFromEquationDgp } from "../probabilistic/graphDocument";
import { mergeStatisticalModels } from "./statisticalModel";

export function captureDgp(document: ModelDocument): ReferenceDgp {
  return structuredClone({ graph: document.graph, dgp: document.dgp, scenario: document.scenario, materialization: document.materialization });
}

export function analystNodes(document: ModelDocument): string[] {
  if (document.analystNodeIds) return document.analystNodeIds;
  const sources = new Set(Object.values(document.dgp.empiricalBlocks).map(b => b.sourceNodeId));
  return document.graph.nodes.filter(n => !sources.has(n.id) && (
    document.dgp.nodeSources[n.id]?.kind !== "empirical" ||
    Object.values(document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === n.id) ||
    document.graph.edges.some(e => (e.source === n.id || e.target === n.id) && document.dgp.edgeRealizations[e.id]?.kind !== "source_relation")
  )).map(n => n.id);
}

export function modelNodeFacets(document: ModelDocument): Record<string, { dgp: boolean; analyst: boolean; observed: boolean }> {
  const analyst = new Set(analystNodes(document));
  const generator = new Set(document.referenceDgp?.graph.nodes.map(n => n.id));
  const observed = new Set(document.data.attachments.map(a => a.nodeId));
  return Object.fromEntries(document.graph.nodes.map(n => [n.id, { dgp: generator.has(n.id), analyst: analyst.has(n.id), observed: observed.has(n.id) }]));
}

/** A disposable view. Identity/layout and observations are shared; membership and laws are not. */
export function modelFacetDocument(document: ModelDocument, facet: ModelFacet): ModelDocument {
  if (facet === "analyst" || !document.referenceDgp) return document;
  const { referenceDgp: reference, analystNodeIds: _, ...shared } = document;
  const nodes = new Map(document.graph.nodes.map(n => [n.id, n]));
  return {
    ...shared, ...reference,
    graph: { ...reference.graph, nodes: reference.graph.nodes.map(n => {
      const identity = nodes.get(n.id);
      return identity ? { ...n, label: identity.label, position: identity.position } : n;
    }) },
    metadata: { ...document.metadata, causal: {
      ...document.metadata.causal,
      edgeAssertions: Object.fromEntries(reference.graph.edges.filter(e => e.kind === "directed").map(e => [e.id, {
        origin: "user_authored" as const, support: "none" as const, certainty: "asserted" as const, sourceIds: [],
        note: "Structural arrow in the explicitly supplied generator."
      }]))
    } }
  };
}

export function modelFacetGraph(document: ModelDocument): GraphModel {
  if (!document.referenceDgp) return document.graph;
  return { ...document.graph, nodes: [...new Map([...document.referenceDgp.graph.nodes, ...document.graph.nodes].map(n => [n.id, n])).values()],
    edges: [...new Map([...document.referenceDgp.graph.edges, ...document.graph.edges].map(edge => [edge.id, edge])).values()] };
}

export function modelEdgeFacets(document: ModelDocument): Record<string, { dgp: boolean; analyst: boolean }> {
  const dgp = new Set(document.referenceDgp?.graph.edges.map(e => e.id));
  const analyst = new Set(document.graph.edges.map(e => e.id));
  return Object.fromEntries(modelFacetGraph(document).edges.map(e => [e.id, { dgp: dgp.has(e.id), analyst: analyst.has(e.id) }]));
}

export function referenceDgpSignature(reference: ReferenceDgp): string {
  return fingerprint({
    nodes: reference.graph.nodes.map(n => ({ id: n.id, variable: n.variable.valueType, latent: n.roles.latent })),
    edges: reference.graph.edges.map(e => ({ id: e.id, source: e.source, target: e.target, kind: e.kind })),
    dgp: reference.dgp
  });
}

/** Supplying a generator is explicit and does not assert that it produced any existing table. */
export function addReferenceDgp(document: ModelDocument): ModelDocument {
  return document.referenceDgp ? document : { ...document, referenceDgp: captureDgp(createModelDocument()), updatedAt: new Date().toISOString() };
}

/** Known-generator evaluations follow the selected observations, not an editable model claim. */
export function recordedGeneratorDocument(document: ModelDocument, nodeId: string): ModelDocument | null {
  const attachment = document.data.attachments.find(a => a.nodeId === nodeId);
  const recorded = attachment && document.data.datasets[attachment.datasetId]?.generatedFrom?.generator;
  const legacy = attachment && document.referenceDgp?.sample?.datasetId === attachment.datasetId &&
    document.referenceDgp.sample.signature === referenceDgpSignature(document.referenceDgp) ? document.referenceDgp : null;
  const generator = recorded ?? legacy;
  if (!generator) return null;
  const { referenceDgp: _, analystNodeIds: __, ...shared } = document;
  return { ...shared, ...generator };
}

export function setModelNodeMembership(document: ModelDocument, facet: ModelFacet, nodeId: string, included: boolean): ModelDocument {
  const node = document.graph.nodes.find(n => n.id === nodeId);
  if (!node) throw new Error(`Unknown variable ${nodeId}.`);
  if (facet === "analyst" && included) return { ...document, analystNodeIds: [...new Set([...analystNodes(document), nodeId])], updatedAt: new Date().toISOString() };
  const base = facet === "dgp" ? addReferenceDgp(document) : document;
  const view = modelFacetDocument(base, facet);
  const graph = { ...view.graph,
    nodes: included ? [...view.graph.nodes.filter(n => n.id !== nodeId), node] : view.graph.nodes.filter(n => n.id !== nodeId),
    edges: included ? view.graph.edges : view.graph.edges.filter(e => e.source !== nodeId && e.target !== nodeId) };
  if (facet === "dgp" && included) {
    const result = applyDgpCommand(view, { kind: "replace_graph", graph });
    if (!result.ok) throw new Error(result.conflict.message);
    const edited = structuredClone(result.document);
    edited.scenario.valueSources ??= {};
    if (!view.graph.nodes.some(n => n.id === nodeId)) edited.scenario.valueSources[nodeId] = { kind: "unassigned" };
    return { ...base, referenceDgp: { ...captureDgp(edited), sample: base.referenceDgp?.sample }, updatedAt: edited.updatedAt };
  }
  const result = applyModelFacetCommand(base, facet, { kind: "replace_graph", graph });
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}

/** Edits in one specification never enroll variables or erase observations in the other. */
export function applyModelFacetCommand(document: ModelDocument, facet: ModelFacet, command: DgpAuthoringCommand): DgpCommandResult {
  if (facet === "dgp" && !document.referenceDgp) return { ok: false, document, conflict: { code: "invalid_command", message: "Supply a generator first." } };
  const view = modelFacetDocument(document, facet);
  const originalIds = new Set(document.graph.nodes.map(n => n.id));
  const members = new Set(analystNodes(document));
  const requestedGraph = command.kind === "replace_graph" ? command.graph : undefined;
  const removed = requestedGraph ? view.graph.nodes.filter(n => !requestedGraph.nodes.some(next => next.id === n.id)).map(n => n.id) : [];
  if (command.kind === "replace_graph") {
    const added = command.graph.edges.find(edge => edge.kind === "directed" && !view.graph.edges.some(previous => previous.id === edge.id)
      && Object.values(view.dgp.statisticalModel?.factors ?? {}).some(factor => factor.nodeId === edge.target && factor.form?.kind !== "linear_response"));
    if (added) return { ok: false, document, conflict: { code: "invalid_command",
      message: `Choose an editable response family for ${added.target} before adding a parent. Its current distribution has no parent contribution editor.` } };
    if (facet === "dgp") {
      // Canvas identity/layout includes all variables, but only generator members and arrow endpoints enter this model.
      const ids = new Set([...view.graph.nodes.map(n => n.id), ...command.graph.edges.flatMap(e => [e.source, e.target])]);
      command = { ...command, graph: { ...command.graph, nodes: command.graph.nodes.filter(n => ids.has(n.id) || !originalIds.has(n.id)) } };
    }
  }
  let result = applyDgpCommand(view, command);
  if (!result.ok || !result.changed) return { ...result, document };
  // A new analyst arrow into recorded data chooses a visible default conditional law.
  // The parent (including a proposed latent) receives no invented distribution.
  if (facet === "analyst" && requestedGraph) {
    const targets = [...new Set(requestedGraph.edges.filter(e => e.kind === "directed" &&
      !view.graph.edges.some(old => old.id === e.id) && document.data.attachments.some(a => a.nodeId === e.target) &&
      !Object.values(result.document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === e.target)).map(e => e.target))];
    if (targets.length) {
      try {
        const addition = statisticalModelFromEquationDgp(result.document, targets);
        const base = result.document.dgp.statisticalModel ?? { schemaVersion: 2 as const, parameters: [], factors: {}, plates: [], relations: {} };
        const specified = applyDgpCommand(result.document, { kind: "set_statistical_model", model: mergeStatisticalModels(base, addition) });
        if (!specified.ok) return { ...specified, document };
        result = specified;
      } catch (error) {
        return { ok: false, document, conflict: { code: "invalid_command", message: error instanceof Error ? error.message : String(error) } };
      }
    }
  }
  if (facet === "dgp") {
    const reference = { ...captureDgp(result.document), sample: document.referenceDgp?.sample };
    const updated = new Map(result.document.graph.nodes.map(n => [n.id, n]));
    const graph = { ...document.graph, nodes: [...document.graph.nodes.map(n => updated.has(n.id) ? { ...n, label: updated.get(n.id)!.label, position: updated.get(n.id)!.position } : n), ...result.document.graph.nodes.filter(n => !originalIds.has(n.id))] };
    // Initialize only inert bookkeeping in the shared registry, never an analyst law.
    const registry = applyDgpCommand(document, { kind: "replace_graph", graph });
    if (!registry.ok) return registry;
    const next = registry.document;
    for (const n of graph.nodes) if (!originalIds.has(n.id)) {
      next.scenario.valueSources ??= {};
      next.scenario.valueSources[n.id] = { kind: "unassigned" };
    }
    return { ...result, document: { ...next, analystNodeIds: [...members], referenceDgp: reference, updatedAt: result.document.updatedAt } };
  }
  const next = result.document;
  for (const id of removed) members.delete(id);
  for (const n of next.graph.nodes) if (!originalIds.has(n.id)) {
    members.add(n.id);
    next.scenario.valueSources ??= {};
    next.scenario.valueSources[n.id] = { kind: "unassigned" };
  }
  if (command.kind === "set_statistical_model") for (const f of Object.values(command.model.factors)) members.add(f.nodeId);
  if (command.kind === "replace_graph") for (const e of command.graph.edges) {
    if (next.dgp.edgeRealizations[e.id]?.kind !== "source_relation") { members.add(e.source); members.add(e.target); }
  }
  // Keep the variable identity when it still has observations or belongs to the generator.
  const retained = document.graph.nodes.filter(n => removed.includes(n.id) &&
    (document.data.attachments.some(a => a.nodeId === n.id) || document.referenceDgp?.graph.nodes.some(g => g.id === n.id)));
  if (retained.length) {
    const restored = applyDgpCommand(next, { kind: "replace_graph", graph: { ...next.graph, nodes: [...next.graph.nodes, ...retained] } });
    if (!restored.ok) return restored;
    const ids = new Set(retained.map(n => n.id));
    restored.document.data = structuredClone(document.data);
    for (const id of ids) {
      const attachment = document.data.attachments.find(a => a.nodeId === id);
      restored.document.scenario.valueSources ??= {};
      restored.document.scenario.valueSources[id] = attachment ? { kind: "preserve_rows", attachmentId: attachment.id } : { kind: "unassigned" };
    }
    return { ...restored, document: { ...restored.document, analystNodeIds: [...members] } };
  }
  return { ...result, document: { ...next, analystNodeIds: [...members] } };
}
