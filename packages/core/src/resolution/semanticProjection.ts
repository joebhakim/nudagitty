import type { GraphModel } from "../types";
import type { GraphDocumentV3 } from "./schemaV3";

/**
 * Project the shared relation canvas onto the assumptions graph used by causal analysis.
 *
 * Directed relations need an explicit causal assertion. Bidirected/undirected relations retain
 * their graph meaning; they are not probability-factor arrows and therefore have no directed
 * assertion record.
 */
export function causalGraphProjection(
  document: GraphDocumentV3,
  graph: GraphModel = document.graph
): GraphModel {
  const asserted = document.metadata.causal.edgeAssertions;
  return {
    ...graph,
    edges: graph.edges.filter((edge) => edge.kind !== "directed" || Boolean(asserted[edge.id]))
  };
}
