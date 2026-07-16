import type { GraphDocument } from "../types";
import { normalizeEdgeMechanism } from "../graph";
import { nodeColumn } from "./dataBinding";
import { edgeKey, pinKeyElement } from "./keys";

export type Provenance = "data" | "not-learned" | "fitted" | "authored";

/** A node's MARGINAL provenance — a data column's marginal is always empirical; a from-scratch node's is authored. */
export function nodeProvenance(document: GraphDocument, nodeId: string): Provenance {
  return nodeColumn(document, nodeId) ? "data" : "authored";
}

/** An edge's DEPENDENCE provenance: fitted (in pins), authored (explicitly set), data (a lookup read),
 *  or "not-learned" — drawn into a data node but neither fitted nor authored (structural only, no number). */
export function edgeProvenance(document: GraphDocument, edgeId: string): Provenance {
  if (document.metadata.pins.includes(edgeKey(edgeId))) return "fitted";
  if (document.metadata.authored.includes(edgeKey(edgeId))) return "authored";
  if (normalizeEdgeMechanism(document.simulation.edges[edgeId]).kind === "table_lookup") return "data";
  const edge = document.graph.edges.find((e) => e.id === edgeId);
  if (edge && nodeColumn(document, edge.target)) return "not-learned";
  return "authored";
}

/** True once a data node has ANY fitted/authored equation number (⇒ it GENERATES rather than reads its column). */
export function nodeGenerates(document: GraphDocument, nodeId: string): boolean {
  if (!nodeColumn(document, nodeId)) return true; // a from-scratch node always generates
  const learned = [...document.metadata.pins, ...document.metadata.authored];
  return learned.some((key) => {
    const el = pinKeyElement(key);
    if (!el) return false;
    if (el.kind === "node") return el.id === nodeId;
    return document.graph.edges.find((e) => e.id === el.id)?.target === nodeId;
  });
}

export type NodeDataMode = "read" | "fit" | "author";

/** A data node's mode: reads its column (replay), fitted (pinned), or authored (generates, you set it).
 *  null if the node isn't a data column at all. */
export function nodeDataMode(document: GraphDocument, nodeId: string): NodeDataMode | null {
  const col = nodeColumn(document, nodeId);
  if (!col) return null;
  if (col.enabled) return "read";
  const pinnedHere = document.metadata.pins.some((key) => {
    const el = pinKeyElement(key);
    if (el?.kind === "node") return el.id === nodeId;
    if (el?.kind === "edge") return document.graph.edges.find((e) => e.id === el.id)?.target === nodeId;
    return false;
  });
  return pinnedHere ? "fit" : "author";
}
