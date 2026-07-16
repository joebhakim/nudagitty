import type { GraphDocument, NodeDistribution, NodeMechanism } from "../types";
import { defaultEdgeMechanism, normalizeNodeMechanism } from "../graph";

/** Canonical zero-noise distribution for authored deterministic mechanisms. */
export const ZERO_NOISE: NodeDistribution = { kind: "constant", value: 0 };

/** Replace one node's simulation mechanism with its normalized authored form. */
export function setNode(document: GraphDocument, id: string, mechanism: Partial<NodeMechanism>): void {
  document.simulation.nodes[id] = normalizeNodeMechanism(mechanism);
}

/** Author a default linear mechanism on the first edge matching a source/target pair. */
export function setLinearCoefficient(document: GraphDocument, source: string, target: string, coefficient: number): void {
  const edge = document.graph.edges.find((candidate) => candidate.source === source && candidate.target === target);
  if (!edge) return;
  document.simulation.edges[edge.id] = { ...defaultEdgeMechanism("linear"), coefficient };
}
