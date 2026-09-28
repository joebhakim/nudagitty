import { legacyObservedData, type DocumentObservedData } from "../compatibility/observedData";
import { type ObservedColumnBinding } from "../data/observedData";
import { normalizeEdgeMechanism } from "../graph/index";
import type { GraphEdge } from "../graph/types";
import type { LegacyGraphDocument } from "../compatibility/types";

/** Legacy command compatibility. Data consumers use ObservedColumnBinding instead. */
export interface NodeColumnBinding extends ObservedColumnBinding {
  lookupEdgeId: string;
  enabled: boolean;
}

// A fitted node retains a disabled lookup edge so it can re-fit against the source column and switch back
// to replay later. Binding discovery must therefore inspect enabled and disabled table lookups.
export function nodeColumn(
  document: LegacyGraphDocument,
  nodeId: string,
  observed: DocumentObservedData = legacyObservedData(document)
): NodeColumnBinding | null {
  const binding = observed.column(nodeId);
  if (!binding) return null;
  const legacy = observed.projection.bindings.find((candidate) => candidate.attachment.id === binding.attachmentId);
  return legacy ? { ...binding, lookupEdgeId: legacy.edge.id, enabled: legacy.mechanism.enabled } : null;
}

/** Drawn causal parents backed by data columns—the predictors eligible for fitting. */
export function drawnDataParents(
  document: LegacyGraphDocument,
  nodeId: string,
  observed: DocumentObservedData = legacyObservedData(document)
): GraphEdge[] {
  return document.graph.edges.filter((edge) =>
    edge.kind === "directed" && edge.target === nodeId && observed.column(edge.source) &&
    normalizeEdgeMechanism(document.simulation.edges[edge.id]).kind !== "table_lookup");
}

/** Whether some data-reading endogenous node still has a model that can be fitted. */
export function fittableDgp(document: LegacyGraphDocument): boolean {
  const observed = legacyObservedData(document);
  return document.graph.nodes.some((node) => {
    const column = observed.column(node.id);
    return Boolean(column && observed.empiricalBlock(node.id)) && drawnDataParents(document, node.id, observed).length > 0;
  });
}
