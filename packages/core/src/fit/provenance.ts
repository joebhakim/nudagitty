import { legacyObservedData, type DocumentObservedData } from "../compatibility/observedData";
import { normalizeEdgeMechanism } from "../graph/index";
import type { LegacyGraphDocument } from "../compatibility/types";
import { edgeKey, pinKeyElement } from "./keys";

export type Provenance = "data" | "not-learned" | "fitted" | "authored";

export interface DocumentProvenance {
  nodes: Map<string, Provenance>;
  edges: Map<string, Provenance>;
}

/** A node's OBSERVATION provenance: whether an observed data column is attached. Generation source is separate. */
export function nodeProvenance(document: LegacyGraphDocument, nodeId: string): Provenance {
  return legacyObservedData(document).column(nodeId) ? "data" : "authored";
}

/** An edge's DEPENDENCE provenance: fitted (in pins), authored (explicitly set), data (a lookup read),
 *  or "not-learned" — drawn into a data node but neither fitted nor authored (structural only, no number). */
export function edgeProvenance(document: LegacyGraphDocument, edgeId: string): Provenance {
  if (document.metadata.pins.includes(edgeKey(edgeId))) return "fitted";
  if (document.metadata.authored.includes(edgeKey(edgeId))) return "authored";
  if (normalizeEdgeMechanism(document.simulation.edges[edgeId]).kind === "table_lookup") return "data";
  const edge = document.graph.edges.find((e) => e.id === edgeId);
  if (edge && legacyObservedData(document).column(edge.target)) return "not-learned";
  return "authored";
}

/** Whether the node's current source is its equation rather than an empirical row block. */
export function nodeGenerates(document: LegacyGraphDocument, nodeId: string): boolean {
  const observed = legacyObservedData(document);
  return nodeGeneratesFromObserved(observed, nodeId);
}

export function nodeGeneratesFromObserved(observed: DocumentObservedData, nodeId: string): boolean {
  if (!observed.column(nodeId)) return true;
  return observed.empiricalBlock(nodeId) === null;
}

export type NodeDataMode = "read" | "fit" | "author";

/** A data node's mode: reads its column (replay), fitted (pinned), or authored (generates, you set it).
 *  null if the node isn't a data column at all. */
export function nodeDataMode(document: LegacyGraphDocument, nodeId: string): NodeDataMode | null {
  const observed = legacyObservedData(document);
  const col = observed.column(nodeId);
  if (!col) return null;
  if (observed.empiricalBlock(nodeId)) return "read";
  const pinnedHere = document.metadata.pins.some((key) => {
    const el = pinKeyElement(key);
    if (el?.kind === "node") return el.id === nodeId;
    if (el?.kind === "edge") return document.graph.edges.find((e) => e.id === el.id)?.target === nodeId;
    return false;
  });
  return pinnedHere ? "fit" : "author";
}

/** Build the canvas overlay from one attachment projection rather than re-hashing data per element. */
export function documentProvenance(document: LegacyGraphDocument): DocumentProvenance {
  const observed = legacyObservedData(document);
  const nodes = new Map<string, Provenance>();
  const edges = new Map<string, Provenance>();
  for (const node of document.graph.nodes) {
    nodes.set(node.id, observed.column(node.id) ? "data" : "authored");
  }
  for (const edge of document.graph.edges) {
    let provenance: Provenance = "authored";
    if (document.metadata.pins.includes(edgeKey(edge.id))) provenance = "fitted";
    else if (document.metadata.authored.includes(edgeKey(edge.id))) provenance = "authored";
    else if (normalizeEdgeMechanism(document.simulation.edges[edge.id]).kind === "table_lookup") provenance = "data";
    else if (observed.column(edge.target)) provenance = "not-learned";
    edges.set(edge.id, provenance);
  }
  return { nodes, edges };
}
