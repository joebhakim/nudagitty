import { DatasetAccess, datasetFingerprint, ResolvedDataset } from "../data/identity";
import { lookupDataset } from "../data/registry";
import type { LegacyGraphDocument } from "../types";

/**
 * Resolve datasets for one document. Carried datasets always win; the process registry is only a legacy
 * fallback for documents that do not carry their imported data. Results are frozen for the duration of one
 * reconciliation so every fixed-point iteration sees the same rows and fingerprint.
 */
export function documentDatasetAccess(document: LegacyGraphDocument): DatasetAccess {
  const cache = new Map<string, ResolvedDataset | null>();
  return {
    resolve(name) {
      if (!name) return null;
      const known = cache.get(name);
      if (known !== undefined || cache.has(name)) return known ?? null;
      const dataset = document.simulation.datasets?.[name] ?? lookupDataset(name);
      const resolved = dataset ? { dataset, fingerprint: datasetFingerprint(dataset) } : null;
      cache.set(name, resolved);
      return resolved;
    }
  };
}
