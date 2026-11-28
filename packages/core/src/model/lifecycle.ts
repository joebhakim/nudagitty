import { explicitLegacySources } from "../simulation/rowSources";
import { migrateGraphDocumentV2 } from "../compatibility/migrateV2";
import { migrateGraphDocumentV3ToV4, RESPONSE_LAW_MIGRATION_NOTICE } from "../compatibility/migrateV3";
import { migrateGraphDocumentV4ToV5, STATISTICAL_MODEL_MIGRATION_NOTICE } from "../compatibility/migrateV4";
import { documentDatasetAssets } from "../data/assets";
import type { ResolutionResult } from "../resolution/resolvedDgp";
import { resolveDgp } from "../resolution/resolveDgp";
import type { LegacyGraphDocument } from "../compatibility/types";
import { normalizeAnalysisIntent, stripLegacyAnalysisRoles } from "./analysisPlan";
import { repairImportedRowSources } from "./sources/empirical";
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
  const notices: string[] = [];
  if (isGraphDocumentV2(raw)) document = migrateGraphDocumentV2(raw).document;
  else if (isGraphDocumentV3(raw) || isGraphDocumentV4(raw) || isGraphDocumentV5(raw)) document = raw;
  else return null;
  const migrated = document.schemaVersion !== 5;
  if (document.schemaVersion === 3) {
    document = migrateGraphDocumentV3ToV4(document);
    notices.push(RESPONSE_LAW_MIGRATION_NOTICE);
  }
  if (document.schemaVersion === 4) notices.push(STATISTICAL_MODEL_MIGRATION_NOTICE);
  // This normalization also clones current-schema inputs before the validation below.
  document = migrateGraphDocumentV4ToV5(document);
  // JSON represents NaN dataset cells as null. Restore missingness before validating fingerprints;
  // treating null as a numeric zero would both change the observations and invalidate carried data.
  for (const descriptor of Object.values(document.data.datasets)) {
    if (descriptor.data?.rows.some(row => row.some(value => value === null))) {
      descriptor.data.rows = descriptor.data.rows.map(row => row.map(value => value === null ? Number.NaN : value));
    }
  }
  document = explicitLegacySources(document);
  document.analysis = normalizeAnalysisIntent(document.analysis, document.graph);
  document.graph = stripLegacyAnalysisRoles(document.graph);
  repairImportedRowSources(document);
  const resolution = resolveDgp(document, documentDatasetAssets(document), document.materialization, { mode: "validate" });
  document.materialization = resolution.materialization;
  return { document, resolution, migrated, notices };
}

export function isGraphDocumentV3(value: unknown): value is ModelDocument {
  return isVersionedModelDocument(value, 3);
}

export function isGraphDocumentV4(value: unknown): value is ModelDocument {
  return isVersionedModelDocument(value, 4);
}

export function isGraphDocumentV5(value: unknown): value is ModelDocument {
  return isVersionedModelDocument(value, 5);
}

function isVersionedModelDocument(value: unknown, version: ModelDocument["schemaVersion"]): value is ModelDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ModelDocument>;
  return item.schemaVersion === version && typeof item.id === "string" && typeof item.title === "string" &&
    Boolean(item.graph && item.data && item.dgp && item.scenario && item.materialization && item.metadata) &&
    typeof item.updatedAt === "string";
}

function isGraphDocumentV2(value: unknown): value is LegacyGraphDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<LegacyGraphDocument>;
  return item.schemaVersion === 2 && Boolean(item.graph && item.simulation && item.metadata);
}
