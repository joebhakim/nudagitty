import { legacyObservedData } from "../compatibility/observedData";
import { cloneDocument, normalizeEdgeMechanism, normalizeVariableModel } from "../graph/index";
import { imposedEffectEdge } from "../imposedEffect/query";
import type { LegacyGraphDocument } from "../compatibility/types";
import { drawnDataParents, nodeColumn } from "./dataBinding";
import { edgeKey, interceptKey, noiseKey, pinKeyElement } from "./keys";

// Mark a node's whole equation (its drawn-parent coefficients + intercept + noise) as PINNED, and switch
// it from reading data to GENERATING by disabling its table_lookup edge. Values are filled by reconcilePins.
export function pinNodeEquation(input: LegacyGraphDocument, nodeId: string): LegacyGraphDocument {
  const document = cloneDocument(input);
  const col = nodeColumn(document, nodeId);
  if (!col) return input;
  const drawn = drawnDataParents(document, nodeId);
  if (drawn.length === 0) return input;
  document.simulation.edges[col.lookupEdgeId] = { ...normalizeEdgeMechanism(document.simulation.edges[col.lookupEdgeId]), enabled: false };
  const pins = new Set(document.metadata.pins);
  // NEVER pin the edge that carries an IMPOSED EFFECT. Pinning it means "learn the effect from the data",
  // and applyImposed deliberately stands down when it sees a pinned effect edge — so a bulk "Fit all from
  // data" run AFTER imposing silently converts the benchmark's known truth back into the confounded
  // association, with no warning at all. Measured: do() drops from $1,753 to $1,278 against an imposed
  // $1,794, and metadata.imposedEffect stays in the document looking authoritative while doing nothing.
  //
  // This is the fit-vs-author trap re-entered through a different door: the original was "fit the effect
  // edge by hand", this one is "fit everything, twice". The edge stays AUTHORED; everything else is pinned.
  const effect = imposedEffectEdge(document);
  for (const edge of drawn) {
    if (effect && edge.id === effect.edgeId) continue;
    pins.add(edgeKey(edge.id));
  }
  pins.add(interceptKey(nodeId));
  if (normalizeVariableModel(document.graph.nodes.find((n) => n.id === nodeId)!.variable).valueType !== "binary") pins.add(noiseKey(nodeId));
  document.metadata.pins = [...pins];
  document.metadata.authored = document.metadata.authored.filter((k) => !pins.has(k)); // fitted wins over authored
  return document;
}

// Remove one number's pin — it keeps its last-fit value but is now AUTHORED (your override).
export function unpinNumber(input: LegacyGraphDocument, key: string): LegacyGraphDocument {
  if (!input.metadata.pins.includes(key)) return input;
  return authorNumber(input, key);
}

/** Keep each data node's table_lookup ENABLED (reads) while all its numbers are not-learned, DISABLED (generates)
 *  once any is fitted/authored. Runs on every commit so the read/generate state can't drift from the provenance. */
export function syncGenerativeState(input: LegacyGraphDocument): LegacyGraphDocument {
  const document = cloneDocument(input);
  const observed = legacyObservedData(document);
  const learned = [...document.metadata.pins, ...document.metadata.authored];
  let changed = false;
  for (const node of document.graph.nodes) {
    const col = nodeColumn(document, node.id, observed);
    if (!col) continue;
    const shouldRead = !learned.some((key) => {
      const element = pinKeyElement(key);
      if (element?.kind === "node") return element.id === node.id;
      return element?.kind === "edge" && document.graph.edges.find((edge) => edge.id === element.id)?.target === node.id;
    });
    if (col.enabled !== shouldRead) {
      document.simulation.edges[col.lookupEdgeId] = { ...normalizeEdgeMechanism(document.simulation.edges[col.lookupEdgeId]), enabled: shouldRead };
      changed = true;
    }
  }
  return changed ? document : input;
}

/** Mark ONE number as AUTHORED (you set it) — removes any fit pin; the node then generates from it. */
export function authorNumber(input: LegacyGraphDocument, key: string): LegacyGraphDocument {
  const document = cloneDocument(input);
  document.metadata.pins = document.metadata.pins.filter((k) => k !== key);
  if (!document.metadata.authored.includes(key)) document.metadata.authored = [...document.metadata.authored, key];
  return document;
}

/** Return ONE number to NOT-LEARNED (structural only) — removes it from both pins and authored. */
export function unlearnNumber(input: LegacyGraphDocument, key: string): LegacyGraphDocument {
  if (!input.metadata.pins.includes(key) && !input.metadata.authored.includes(key)) return input;
  const document = cloneDocument(input);
  document.metadata.pins = document.metadata.pins.filter((k) => k !== key);
  document.metadata.authored = document.metadata.authored.filter((k) => k !== key);
  return document;
}

/** Drop every pin belonging to a node (its intercept/noise + its incoming edge coefficients). */
export function withoutNodePins(document: LegacyGraphDocument, nodeId: string): void {
  document.metadata.pins = document.metadata.pins.filter((key) => {
    const el = pinKeyElement(key);
    if (!el) return true;
    if (el.kind === "node") return el.id !== nodeId;
    const edge = document.graph.edges.find((e) => e.id === el.id);
    return !edge || edge.target !== nodeId;
  });
}

/** Unpin ONE number (→ authored; keeps its last value). */
export function unpinKey(input: LegacyGraphDocument, key: string): LegacyGraphDocument {
  if (!input.metadata.pins.includes(key)) return input;
  return authorNumber(input, key);
}

/** Editing a pinned number detaches it (→ authored, your override). Used by the editors' change handlers. */
export function unpinForNode(input: LegacyGraphDocument, nodeId: string): LegacyGraphDocument {
  const toAuthor = input.metadata.pins.filter((key) => { const el = pinKeyElement(key); return el?.kind === "node" && el.id === nodeId; });
  if (toAuthor.length === 0) return input;
  let document = input;
  for (const key of toAuthor) document = authorNumber(document, key);
  return document;
}
