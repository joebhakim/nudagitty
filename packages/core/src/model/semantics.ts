import type { GraphModel } from "../graph/types";
import type { ModelDocument } from "./types";

/** The two independent uses of a canvas arrow, shared by its label and editor. */
export function relationSemantics(document: ModelDocument, edgeId: string): { statistical: boolean; causal: boolean } {
  const realization = document.dgp.edgeRealizations[edgeId];
  const inFactor = Object.values(document.dgp.statisticalModel?.factors ?? {})
    .some((factor) => factor.relationIds.includes(edgeId));
  return {
    statistical: inFactor || Boolean(realization && realization.kind !== "structural_only" && realization.kind !== "legacy_noop"),
    causal: Boolean(document.metadata.causal.edgeAssertions[edgeId])
  };
}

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
