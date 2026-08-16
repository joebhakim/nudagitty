import type { GraphDocumentV3, StatisticalModelIntent } from "./schemaV3";
import { migrateStatisticalModelToV2 } from "./statisticalModel";

export const STATISTICAL_MODEL_MIGRATION_NOTICE =
  "Upgraded to schema 5: observation, probability factors, and scenario value sources are independent.";

export function emptyStatisticalModel(): StatisticalModelIntent {
  return { schemaVersion: 2, parameters: [], factors: {}, plates: [], relations: {} };
}

/** Schema-5 normalization is structural: hydration never estimates or activates a fit. */
export function migrateGraphDocumentV4ToV5(input: GraphDocumentV3): GraphDocumentV3 {
  const document = structuredClone(input);
  const hadStatisticalModel = Boolean(document.dgp.statisticalModel);
  document.schemaVersion = 5;
  document.dgp.statisticalModel ??= emptyStatisticalModel();
  document.dgp.statisticalModel = migrateStatisticalModelToV2(document.dgp.statisticalModel, document.graph);
  document.scenario.valueSources ??= {};
  document.scenario.runBindings ??= [];
  // Before schema 5, every directed canvas arrow was consumed by causal analysis. Preserve that
  // behavior explicitly at the migration boundary; new schema-5 probability relations do not gain
  // a causal interpretation merely by existing.
  if (!hadStatisticalModel) {
    for (const edge of document.graph.edges) {
      if (edge.kind !== "directed" || document.metadata.causal.edgeAssertions[edge.id]) continue;
      document.metadata.causal.edgeAssertions[edge.id] = {
        origin: "legacy_unspecified",
        support: "none",
        certainty: "asserted",
        sourceIds: [],
        note: "Migrated from a document in which every directed graph relation was analyzed causally."
      };
    }
  }
  return document;
}
