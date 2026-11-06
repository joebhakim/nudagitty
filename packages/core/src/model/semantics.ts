import type { GraphEdge, GraphModel } from "../graph/types";
import type { ModelDocument } from "./types";

/** Row-selector links encode paired sampling, not a latent common cause. */
function isEmpiricalRowLink(document: ModelDocument, edge: GraphEdge | undefined): boolean {
  if (!edge) return false;
  const realization = document.dgp.edgeRealizations[edge.id];
  if (realization?.kind !== "source_relation" || realization.blockKind !== "empirical") return false;
  const block = document.dgp.empiricalBlocks[realization.blockId];
  return block?.sourceNodeId === edge.source && block.members.some(member => member.nodeId === edge.target);
}

/** The two independent uses of a canvas arrow, shared by its label and editor. */
export function relationSemantics(document: ModelDocument, edgeId: string): { statistical: boolean; causal: boolean } {
  const realization = document.dgp.edgeRealizations[edgeId];
  const inFactor = Object.values(document.dgp.statisticalModel?.factors ?? {})
    .some((factor) => factor.relationIds.includes(edgeId));
  return {
    statistical: inFactor || Boolean(realization && realization.kind !== "structural_only" && realization.kind !== "legacy_noop"),
    causal: Boolean(document.metadata.causal.edgeAssertions[edgeId]) &&
      !isEmpiricalRowLink(document, document.graph.edges.find(edge => edge.id === edgeId))
  };
}

/**
 * Project the shared relation canvas onto the assumptions graph used by causal analysis.
 *
 * Directed relations need an explicit causal assertion. Bidirected/undirected relations retain
 * their graph meaning; they are not probability-factor arrows and therefore have no directed
 * assertion record. Empirical row-selector links are excluded even when an older import
 * recorded causal assertions for them; their execution and paired observations are unchanged.
 */
export function causalGraphProjection(
  document: ModelDocument,
  graph: GraphModel = document.graph
): GraphModel {
  const asserted = document.metadata.causal.edgeAssertions;
  return {
    ...graph,
    edges: graph.edges.filter((edge) => !isEmpiricalRowLink(document, edge) &&
      (edge.kind !== "directed" || Boolean(asserted[edge.id])))
  };
}
