import { migrateGraphDocumentV2 } from "../compatibility/migrateV2";
import { migrateGraphDocumentV3ToV4, RESPONSE_LAW_MIGRATION_NOTICE } from "../compatibility/migrateV3";
import { migrateGraphDocumentV4ToV5, STATISTICAL_MODEL_MIGRATION_NOTICE } from "../compatibility/migrateV4";
import { documentDatasetAssets } from "../data/assets";
import type { ResolutionResult } from "../resolution/resolvedDgp";
import { resolveDgp } from "../resolution/resolveDgp";
import type { LegacyGraphDocument } from "../compatibility/types";
import { normalizeAnalysisIntent, stripLegacyAnalysisRoles } from "./analysisPlan";
import type { ModelDocument } from "./types";

export interface HydratedModelDocument {
  document: ModelDocument;
  resolution: ResolutionResult;
  migrated: boolean;
  notices: string[];
}

/** Hydration migrates and validates persisted materialization. It never estimates or repairs fits. */
export function hydrateModelDocument(raw: unknown): HydratedModelDocument | null {
  let document: ModelDocument;
  let migrated = false;
  const notices: string[] = [];
  if (isGraphDocumentV5(raw)) {
    document = migrateGraphDocumentV4ToV5(raw);
  } else if (isGraphDocumentV4(raw)) {
    document = migrateGraphDocumentV4ToV5(raw);
    migrated = true;
    notices.push(STATISTICAL_MODEL_MIGRATION_NOTICE);
  } else if (isGraphDocumentV3(raw)) {
    document = migrateGraphDocumentV4ToV5(migrateGraphDocumentV3ToV4(raw));
    migrated = true;
    notices.push(RESPONSE_LAW_MIGRATION_NOTICE, STATISTICAL_MODEL_MIGRATION_NOTICE);
  } else if (isGraphDocumentV2(raw)) {
    document = migrateGraphDocumentV4ToV5(migrateGraphDocumentV3ToV4(migrateGraphDocumentV2(raw).document));
    migrated = true;
    notices.push(RESPONSE_LAW_MIGRATION_NOTICE, STATISTICAL_MODEL_MIGRATION_NOTICE);
  } else return null;
  document.analysis = normalizeAnalysisIntent(document.analysis, document.graph);
  document.graph = stripLegacyAnalysisRoles(document.graph);
  const resolution = resolveDgp(document, documentDatasetAssets(document), document.materialization, { mode: "validate" });
  document.materialization = resolution.materialization;
  return { document, resolution, migrated, notices };
}

export function isGraphDocumentV3(value: unknown): value is ModelDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ModelDocument>;
  return item.schemaVersion === 3 && typeof item.id === "string" && typeof item.title === "string" &&
    Boolean(item.graph && item.data && item.dgp && item.scenario && item.materialization && item.metadata) &&
    typeof item.updatedAt === "string";
}

export function isGraphDocumentV4(value: unknown): value is ModelDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ModelDocument>;
  return item.schemaVersion === 4 && typeof item.id === "string" && typeof item.title === "string" &&
    Boolean(item.graph && item.data && item.dgp && item.scenario && item.materialization && item.metadata) &&
    typeof item.updatedAt === "string";
}

export function isGraphDocumentV5(value: unknown): value is ModelDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ModelDocument>;
  return item.schemaVersion === 5 && typeof item.id === "string" && typeof item.title === "string" &&
    Boolean(item.graph && item.data && item.dgp && item.scenario && item.materialization && item.metadata) &&
    typeof item.updatedAt === "string";
}

function isGraphDocumentV2(value: unknown): value is LegacyGraphDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<LegacyGraphDocument>;
  return item.schemaVersion === 2 && Boolean(item.graph && item.simulation && item.metadata);
}
