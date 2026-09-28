import { cloneDocument, normalizeEdgeMechanism } from "../graph/index";
import type { LegacyGraphDocument } from "../compatibility/types";
import { drawnDataParents, nodeColumn } from "./dataBinding";
import { pinKeyElement } from "./keys";
import type { NodeDataMode } from "./provenance";
import { reconcilePins } from "./reconcile";
import { pinNodeEquation, withoutNodePins } from "./stateTransitions";

/** Switch a data node between reading its column, generating from a fitted model, or generating from an
 *  authored equation you control. "author"/"fit" disable its table_lookup so the equation drives it. */
export function setNodeDataMode(input: LegacyGraphDocument, nodeId: string, mode: NodeDataMode): LegacyGraphDocument {
  const col = nodeColumn(input, nodeId);
  if (!col) return input;
  if (mode === "fit") return reconcilePins(pinNodeEquation(input, nodeId)).document;
  const document = cloneDocument(input);
  withoutNodePins(document, nodeId);
  document.simulation.edges[col.lookupEdgeId] = { ...normalizeEdgeMechanism(document.simulation.edges[col.lookupEdgeId]), enabled: mode === "read" };
  return document;
}

/** Pin ONE number to a data fit (the node switches to generate if it was reading). Reconciles. */
export function pinNumber(input: LegacyGraphDocument, key: string): LegacyGraphDocument {
  const el = pinKeyElement(key);
  if (!el) return input;
  const nodeId = el.kind === "node" ? el.id : input.graph.edges.find((e) => e.id === el.id)?.target;
  if (!nodeId) return input;
  const document = cloneDocument(input);
  const col = nodeColumn(document, nodeId);
  if (col?.enabled) document.simulation.edges[col.lookupEdgeId] = { ...normalizeEdgeMechanism(document.simulation.edges[col.lookupEdgeId]), enabled: false };
  document.metadata.authored = document.metadata.authored.filter((k) => k !== key);
  if (!document.metadata.pins.includes(key)) document.metadata.pins = [...document.metadata.pins, key];
  return reconcilePins(document).document;
}

// "Learn the whole DGP" — pin every endogenous node (a data column with drawn data-parents), then reconcile.
export function fitDgpFromData(input: LegacyGraphDocument): LegacyGraphDocument {
  let document = input;
  for (const node of input.graph.nodes) {
    const col = nodeColumn(document, node.id);
    if (col?.enabled && drawnDataParents(document, node.id).length > 0) document = pinNodeEquation(document, node.id);
  }
  return reconcilePins(document).document;
}
