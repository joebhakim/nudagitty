import { defaultEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import type { LegacyGraphDocument } from "../compatibility/types";
import type { NodeDistribution, NodeMechanism } from "./types";

/** Canonical zero-noise distribution for authored deterministic mechanisms. */
export const ZERO_NOISE: NodeDistribution = { kind: "constant", value: 0 };

/** Replace one node's simulation mechanism with its normalized authored form. */
export function setNode(document: LegacyGraphDocument, id: string, mechanism: Partial<NodeMechanism>): void {
  document.simulation.nodes[id] = normalizeNodeMechanism(mechanism);
}

/** Author a default linear mechanism on the first edge matching a source/target pair. */
export function setLinearCoefficient(document: LegacyGraphDocument, source: string, target: string, coefficient: number): void {
  const edge = document.graph.edges.find((candidate) => candidate.source === source && candidate.target === target);
  if (!edge) return;
  document.simulation.edges[edge.id] = { ...defaultEdgeMechanism("linear"), coefficient };
}
