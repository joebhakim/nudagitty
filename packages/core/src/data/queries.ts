import { lookupDataset } from "./registry";
import { documentDatasetAssets } from "./assets";
import type { ModelDocument } from "../model/types";
import type { LegacyGraphDocument } from "../compatibility/types";
import { legacyObservedData } from "../compatibility/observedData";

// Current queries read attachments and source blocks directly. Old callers adapt once at this boundary.
export function plasmodeSources(document: ModelDocument | LegacyGraphDocument): Array<{ sourceId: string; dataset: string; covariates: Array<{ nodeId: string; column: string }> }> {
  const { data, empiricalBlocks } = "data" in document
    ? { data: document.data, empiricalBlocks: document.dgp.empiricalBlocks }
    : legacyObservedData(document).projection;
  return Object.values(empiricalBlocks).flatMap(block => {
    const sourceId = block.sourceNodeId ?? block.id;
    const dataset = data.datasets[block.datasetId]?.legacyName ?? data.datasets[block.datasetId]?.name ?? block.datasetId;
    // Independent replay does not describe a shared joint, even if stored in one block.
    const groups = block.sampling === "independent_rows" ? block.members.map(member => [member]) : [block.members];
    return groups.map(members => ({
      sourceId,
      dataset,
      covariates: members.map(({ nodeId, column }) => ({ nodeId, column }))
    }));
  });
}


export function documentDatasets(document: ModelDocument | LegacyGraphDocument): Array<{ dataset: string; allColumns: string[]; wiredColumns: string[]; orphanColumns: string[] }> {
  const data = "data" in document ? document.data : legacyObservedData(document).projection.data;
  const assets = "data" in document ? documentDatasetAssets(document) : null;
  const wired = new Map<string, Set<string>>();
  for (const attachment of data.attachments) {
    const columns = wired.get(attachment.datasetId) ?? new Set<string>();
    columns.add(attachment.column);
    wired.set(attachment.datasetId, columns);
  }
  const out: Array<{ dataset: string; allColumns: string[]; wiredColumns: string[]; orphanColumns: string[] }> = [];
  for (const [datasetId, columns] of wired) {
    const descriptor = data.datasets[datasetId];
    if (!descriptor) continue;
    const dataset = descriptor.legacyName ?? descriptor.name;
    const allColumns = ("data" in document
      ? assets!.resolve(datasetId)?.dataset
      : document.simulation.datasets?.[dataset] ?? lookupDataset(dataset))?.columns ?? [];
    out.push({
      dataset,
      allColumns,
      wiredColumns: allColumns.filter((column) => columns.has(column)),
      orphanColumns: allColumns.filter((column) => !columns.has(column))
    });
  }
  return out;
}


/** Columns present in the document's source data but not represented by any node (across all datasets). */
export function orphanDataColumns(document: ModelDocument | LegacyGraphDocument): string[] {
  return documentDatasets(document).flatMap((entry) => entry.orphanColumns);
}
