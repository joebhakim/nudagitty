import { lookupDataset } from "../data/registry";
import type { LegacyGraphDocument } from "../types";
import { legacyObservedData } from "./observedData";

// Attachment-backed data queries. Schema-v2 lookup edges are interpreted only by the legacy projection;
// these UI-facing helpers consume its explicit attachments and empirical source blocks.
export function plasmodeSources(document: LegacyGraphDocument): Array<{ sourceId: string; dataset: string; covariates: Array<{ nodeId: string; column: string }> }> {
  const observed = legacyObservedData(document);
  return Object.values(observed.projection.empiricalBlocks).map((block) => ({
    sourceId: block.sourceNodeId ?? block.id,
    dataset: observed.projection.data.datasets[block.datasetId]?.legacyName ?? block.datasetId,
    covariates: block.members.map((member) => ({ nodeId: member.nodeId, column: member.column }))
  }));
}


export function documentDatasets(document: LegacyGraphDocument): Array<{ dataset: string; allColumns: string[]; wiredColumns: string[]; orphanColumns: string[] }> {
  const observed = legacyObservedData(document);
  const wired = new Map<string, Set<string>>();
  for (const attachment of observed.projection.data.attachments) {
    const columns = wired.get(attachment.datasetId) ?? new Set<string>();
    columns.add(attachment.column);
    wired.set(attachment.datasetId, columns);
  }
  const out: Array<{ dataset: string; allColumns: string[]; wiredColumns: string[]; orphanColumns: string[] }> = [];
  for (const [datasetId, columns] of wired) {
    const descriptor = observed.projection.data.datasets[datasetId];
    if (!descriptor) continue;
    const dataset = descriptor.legacyName ?? descriptor.name;
    const allColumns = (document.simulation.datasets?.[dataset] ?? lookupDataset(dataset))?.columns ?? [];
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
export function orphanDataColumns(document: LegacyGraphDocument): string[] {
  return documentDatasets(document).flatMap((entry) => entry.orphanColumns);
}
