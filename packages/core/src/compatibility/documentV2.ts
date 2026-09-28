import { cloneEdge, cloneNode } from "../graph/clone";
import { GRAPH_DOCUMENT_SCHEMA_VERSION } from "../graph/constants";
import { defaultGraphDocumentMetadata, nowIso } from "../graph/defaults";
import { defaultSimulationSpec } from "../graph/manipulate";
import type { GraphModel } from "../graph/types";
import type { LegacyGraphDocument } from "./types";

export function createLegacyGraphDocument(graph?: Partial<GraphModel>, title = "Untitled model"): LegacyGraphDocument {
  const model: GraphModel = {
    kind: graph?.kind ?? "dag",
    nodes: graph?.nodes ? graph.nodes.map(cloneNode) : [],
    edges: graph?.edges ? graph.edges.map(cloneEdge) : []
  };
  return {
    schemaVersion: GRAPH_DOCUMENT_SCHEMA_VERSION,
    id: `model-${Math.random().toString(36).slice(2, 10)}`,
    title,
    graph: model,
    simulation: defaultSimulationSpec(model),
    metadata: defaultGraphDocumentMetadata(),
    updatedAt: nowIso()
  };
}
