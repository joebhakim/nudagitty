import type { GraphDocumentV3 } from "@nudagitty/core";

export type NodeGenerationMode = "independent" | "conditional" | "copula" | "empirical";

/**
 * Classify the generator from canonical ownership, not visual graph degree.
 * A source-relation edge may be a parent for d-separation while contributing no equation term.
 */
export function nodeGenerationMode(document: GraphDocumentV3, nodeId: string): NodeGenerationMode {
  const source = document.dgp.nodeSources[nodeId];
  if (source?.kind === "empirical") return "empirical";
  if (source?.kind === "copula") return "copula";
  const hasEquationParent = document.graph.edges.some((edge) =>
    edge.kind === "directed" &&
    edge.target === nodeId &&
    document.dgp.edgeRealizations[edge.id]?.kind === "equation"
  );
  return hasEquationParent ? "conditional" : "independent";
}
