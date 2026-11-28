import type { ModelDocument } from "@nudagitty/core";
import { FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH } from "../canvas/constants";

/** Lay out newly imported columns, including room for their plots, for the current canvas. */
export function layoutImportedDocument(document: ModelDocument, viewport: { width: number; height: number }): ModelDocument {
  const observed = new Set(document.data.attachments.map(attachment => attachment.nodeId));
  const nodes = document.graph.nodes.filter(node => observed.has(node.id));
  if (!nodes.length) return document;
  const gapX = FLOW_NODE_WIDTH + 44;
  const gapY = FLOW_NODE_HEIGHT + 42;
  let columns = 1;
  let best = -Infinity;
  for (let candidate = 1; candidate <= nodes.length; candidate++) {
    const rows = Math.ceil(nodes.length / candidate);
    const zoom = Math.min(1.2,
      Math.max(1, viewport.width - 48) / (FLOW_NODE_WIDTH + (candidate - 1) * gapX),
      Math.max(1, viewport.height - 48) / (FLOW_NODE_HEIGHT + (rows - 1) * gapY));
    // Prefer complete rows and fewer rows when both choices are equally readable.
    const score = zoom - (candidate * rows - nodes.length) * 0.001 - rows * 0.0001;
    if (score > best) { best = score; columns = candidate; }
  }
  const positions = new Map(nodes.map((node, index) => [node.id, {
    x: (index % columns) * gapX,
    y: Math.floor(index / columns) * gapY
  }]));
  return { ...document, graph: { ...document.graph,
    nodes: document.graph.nodes.map(node => positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node)
  } };
}
