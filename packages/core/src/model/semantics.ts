import type { GraphModel } from "../graph/types";
import type { ModelDocument } from "./types";

/**
 * Project the shared relation canvas onto the assumptions graph used by causal analysis.
 *
 * Directed relations need an explicit causal assertion. Bidirected/undirected relations retain
 * their graph meaning; they are not probability-factor arrows and therefore have no directed
 * assertion record.
 */
export function causalGraphProjection(
  document: ModelDocument,
  graph: GraphModel = document.graph
): GraphModel {
  const asserted = document.metadata.causal.edgeAssertions;
  return {
    ...graph,
    edges: graph.edges.filter((edge) => edge.kind !== "directed" || Boolean(asserted[edge.id]))
  };
}
