import type { GraphDocument, GraphEdge } from "../types";
import { normalizeEdgeMechanism } from "../graph";

export interface NodeColumnBinding {
  dataset: string;
  dataColumn: number;
  lookupEdgeId: string;
  enabled: boolean;
}

// A fitted node retains a disabled lookup edge so it can re-fit against the source column and switch back
// to replay later. Binding discovery must therefore inspect enabled and disabled table lookups.
export function nodeColumn(document: GraphDocument, nodeId: string): NodeColumnBinding | null {
  for (const edge of document.graph.edges) {
    if (edge.target !== nodeId) continue;
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    if (mechanism.kind === "table_lookup" && mechanism.dataset) {
      return {
        dataset: mechanism.dataset,
        dataColumn: mechanism.dataColumn ?? 0,
        lookupEdgeId: edge.id,
        enabled: mechanism.enabled
      };
    }
  }
  return null;
}

/** Drawn causal parents backed by data columns—the predictors eligible for fitting. */
export function drawnDataParents(document: GraphDocument, nodeId: string): GraphEdge[] {
  return document.graph.edges.filter((edge) =>
    edge.kind === "directed" && edge.target === nodeId && nodeColumn(document, edge.source) &&
    normalizeEdgeMechanism(document.simulation.edges[edge.id]).kind !== "table_lookup");
}

/** Whether some data-reading endogenous node still has a model that can be fitted. */
export function fittableDgp(document: GraphDocument): boolean {
  return document.graph.nodes.some((node) => {
    const column = nodeColumn(document, node.id);
    return Boolean(column?.enabled) && drawnDataParents(document, node.id).length > 0;
  });
}
