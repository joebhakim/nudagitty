import type { GraphDocument, GraphEdge } from "../types";
import { normalizeEdgeMechanism } from "../graph";
import { documentObservedData, type DocumentObservedData, type ObservedColumnBinding } from "../data/observedData";

/** Legacy command compatibility. Data consumers use ObservedColumnBinding instead. */
export interface NodeColumnBinding extends ObservedColumnBinding {
  lookupEdgeId: string;
  enabled: boolean;
}

// A fitted node retains a disabled lookup edge so it can re-fit against the source column and switch back
// to replay later. Binding discovery must therefore inspect enabled and disabled table lookups.
export function nodeColumn(
  document: GraphDocument,
  nodeId: string,
  observed: DocumentObservedData = documentObservedData(document)
): NodeColumnBinding | null {
  const binding = observed.column(nodeId);
  if (!binding) return null;
  const legacy = observed.projection.bindings.find((candidate) => candidate.attachment.id === binding.attachmentId);
  return legacy ? { ...binding, lookupEdgeId: legacy.edge.id, enabled: legacy.mechanism.enabled } : null;
}

/** Drawn causal parents backed by data columns—the predictors eligible for fitting. */
export function drawnDataParents(
  document: GraphDocument,
  nodeId: string,
  observed: DocumentObservedData = documentObservedData(document)
): GraphEdge[] {
  return document.graph.edges.filter((edge) =>
    edge.kind === "directed" && edge.target === nodeId && observed.column(edge.source) &&
    normalizeEdgeMechanism(document.simulation.edges[edge.id]).kind !== "table_lookup");
}

/** Whether some data-reading endogenous node still has a model that can be fitted. */
export function fittableDgp(document: GraphDocument): boolean {
  const observed = documentObservedData(document);
  return document.graph.nodes.some((node) => {
    const column = observed.column(node.id);
    return Boolean(column && observed.empiricalBlock(node.id)) && drawnDataParents(document, node.id, observed).length > 0;
  });
}
