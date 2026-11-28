import type { GraphModel } from "../graph/types";
import type { GraphDocumentMetadata } from "../model/metadata";
import type { SimulationSpec } from "../simulation/types";

export interface LegacyGraphDocument {
  schemaVersion: 2;
  id: string;
  title: string;
  graph: GraphModel;
  simulation: SimulationSpec;
  metadata: GraphDocumentMetadata;
  updatedAt: string;
}
