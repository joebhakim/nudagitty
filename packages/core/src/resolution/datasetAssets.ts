import type { CovariateDataset } from "../data/dataset";
import { DATASETS, lookupDataset } from "../datasets";
import { datasetFingerprint } from "../fit/datasetAccess";
import type { DatasetDescriptor, GraphDocumentV3 } from "./schemaV3";

export interface ResolvedDatasetAsset {
  datasetId: string;
  dataset: CovariateDataset;
  fingerprint: string;
  rowOrderFingerprint: string;
  columnFingerprints: Record<string, string>;
}

/** V3 data boundary: callers resolve stable dataset IDs, never process-global display names. */
export interface DatasetAssetResolver {
  resolve(datasetId: string): ResolvedDatasetAsset | null;
}

export function describeDatasetAsset(datasetId: string, dataset: CovariateDataset): ResolvedDatasetAsset {
  return {
    datasetId,
    dataset,
    fingerprint: datasetFingerprint(dataset),
    rowOrderFingerprint: datasetRowOrderFingerprint(dataset),
    columnFingerprints: Object.fromEntries(dataset.columns.map((column, index) => [
      column,
      datasetColumnFingerprint(dataset, column, index)
    ]))
  };
}

export function datasetRowOrderFingerprint(dataset: CovariateDataset): string {
  return datasetFingerprint({
    name: "__row_order__",
    source: "schema-v3 identity",
    columns: dataset.columns,
    rows: dataset.rows,
    covariates: []
  });
}

export function datasetColumnFingerprint(dataset: CovariateDataset, column: string, index: number): string {
  return datasetFingerprint({
    name: "__column__",
    source: "schema-v3 identity",
    columns: [column],
    rows: dataset.rows.map((row) => [row[index] ?? Number.NaN]),
    covariates: []
  });
}

/** Resolve one immutable document view. Carried data wins; registry lookup is locator compatibility only. */
export function documentDatasetAssets(document: Pick<GraphDocumentV3, "data">): DatasetAssetResolver {
  const cache = new Map<string, ResolvedDatasetAsset | null>();
  return {
    resolve(datasetId) {
      if (cache.has(datasetId)) return cache.get(datasetId) ?? null;
      const descriptor = document.data.datasets[datasetId];
      if (!descriptor) {
        cache.set(datasetId, null);
        return null;
      }
      const located = locateDataset(descriptor);
      const resolved = located ? describeDatasetAsset(datasetId, located) : null;
      cache.set(datasetId, resolved);
      return resolved;
    }
  };
}

export function assetMatchesDescriptor(asset: ResolvedDatasetAsset, descriptor: DatasetDescriptor): boolean {
  return descriptor.fingerprint !== null && asset.fingerprint === descriptor.fingerprint;
}

function locateDataset(descriptor: DatasetDescriptor): CovariateDataset | undefined {
  if (descriptor.data) return descriptor.data;
  const locator = descriptor.legacyName ?? descriptor.name;
  return DATASETS[locator] ?? lookupDataset(locator);
}
