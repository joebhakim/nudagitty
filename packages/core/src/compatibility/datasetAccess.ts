import { createDatasetAccess, type DatasetAccess } from "../data/identity";
import { lookupDataset } from "../data/registry";
import type { LegacyGraphDocument } from "./types";

/**
 * Resolve datasets for one document. Carried datasets always win; the process registry is only a legacy
 * fallback for documents that do not carry their imported data. Results are frozen for the duration of one
 * reconciliation so every fixed-point iteration sees the same rows and fingerprint.
 */
export function documentDatasetAccess(document: LegacyGraphDocument): DatasetAccess {
  return createDatasetAccess(name => document.simulation.datasets?.[name] ?? lookupDataset(name));
}
