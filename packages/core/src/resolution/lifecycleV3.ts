import type { GraphDocument } from "../types";
import { documentDatasetAssets } from "./datasetAssets";
import { migrateGraphDocumentV2 } from "./migrateV2";
import { resolveDgp } from "./resolveDgp";
import type { ResolutionResult } from "./resolvedDgp";
import type { GraphDocumentV3 } from "./schemaV3";
import { normalizeAnalysisIntent, stripLegacyAnalysisRoles } from "../analysisPlan";

export interface HydratedGraphDocumentV3 {
  document: GraphDocumentV3;
  resolution: ResolutionResult;
  migrated: boolean;
}

/** Hydration migrates and validates persisted materialization. It never estimates or repairs fits. */
export function hydrateGraphDocumentV3(raw: unknown): HydratedGraphDocumentV3 | null {
  let document: GraphDocumentV3;
  let migrated = false;
  if (isGraphDocumentV3(raw)) {
    document = structuredClone(raw);
  } else if (isGraphDocumentV2(raw)) {
    document = migrateGraphDocumentV2(raw).document;
    migrated = true;
  } else return null;
  document.analysis = normalizeAnalysisIntent(document.analysis, document.graph);
  document.graph = stripLegacyAnalysisRoles(document.graph);
  const resolution = resolveDgp(document, documentDatasetAssets(document), document.materialization, { mode: "validate" });
  document.materialization = resolution.materialization;
  return { document, resolution, migrated };
}

export function isGraphDocumentV3(value: unknown): value is GraphDocumentV3 {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<GraphDocumentV3>;
  return item.schemaVersion === 3 && typeof item.id === "string" && typeof item.title === "string" &&
    Boolean(item.graph && item.data && item.dgp && item.scenario && item.materialization && item.metadata) &&
    typeof item.updatedAt === "string";
}

function isGraphDocumentV2(value: unknown): value is GraphDocument {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<GraphDocument>;
  return item.schemaVersion === 2 && Boolean(item.graph && item.simulation && item.metadata);
}
