import { applyDgpCommand } from "./commands";
import type { DgpAuthoringCommand, DgpCommandResult } from "./commands";
import type { ModelDocument, ModelFacet, ReferenceDgp } from "./types";
import { fingerprint } from "../probabilistic/math";
import type { GraphModel } from "../graph/types";

export function captureDgp(document: ModelDocument): ReferenceDgp {
  return structuredClone({ graph: document.graph, dgp: document.dgp, scenario: document.scenario, materialization: document.materialization });
}

/** A disposable view, never a second dataset or a recursive document. */
export function modelFacetDocument(document: ModelDocument, facet: ModelFacet): ModelDocument {
  if (facet === "analyst" || !document.referenceDgp) return document;
  const { referenceDgp: reference, ...shared } = document;
  return {
    ...shared, ...reference,
    graph: { ...reference.graph, nodes: document.graph.nodes },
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
  return { ...document.graph, edges: [...new Map([
    ...document.referenceDgp.graph.edges, ...document.graph.edges
  ].map(edge => [edge.id, edge])).values()] };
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

/** Same scientific transaction in either specification. Layout and variable identity are shared. */
export function applyModelFacetCommand(document: ModelDocument, facet: ModelFacet, command: DgpAuthoringCommand): DgpCommandResult {
  if (!document.referenceDgp) return applyDgpCommand(document, command);
  const view = modelFacetDocument(document, facet);
  if (command.kind === "replace_graph") {
    const added = command.graph.edges.find(edge => edge.kind === "directed" && !view.graph.edges.some(previous => previous.id === edge.id)
      && Object.values(view.dgp.statisticalModel?.factors ?? {}).some(factor => factor.nodeId === edge.target && factor.form?.kind !== "linear_response"));
    if (added) return { ok: false, document, conflict: { code: "invalid_command",
      message: `Choose an editable response family for ${added.target} before adding a parent. Its current distribution has no parent contribution editor.` } };
  }
  const result = applyDgpCommand(view, command);
  if (!result.ok || !result.changed) return { ...result, document };
  let next = facet === "analyst" ? result.document : {
    ...document, referenceDgp: { ...captureDgp(result.document), sample: document.referenceDgp.sample }, updatedAt: result.document.updatedAt
  };
  if (command.kind === "replace_graph") {
    const other: ModelFacet = facet === "dgp" ? "analyst" : "dgp";
    const otherView = modelFacetDocument(document, other);
    const ids = new Set(command.graph.nodes.map(n => n.id));
    const sync = applyDgpCommand(otherView, { kind: "replace_graph", graph: {
      ...otherView.graph, nodes: command.graph.nodes,
      edges: otherView.graph.edges.filter(e => ids.has(e.source) && ids.has(e.target))
    } });
    if (!sync.ok) return { ...sync, document };
    next = facet === "analyst" ? { ...next, referenceDgp: { ...captureDgp(sync.document), sample: document.referenceDgp.sample } }
      : { ...sync.document, referenceDgp: next.referenceDgp, updatedAt: result.document.updatedAt };
  }
  return { ...result, document: next };
}
