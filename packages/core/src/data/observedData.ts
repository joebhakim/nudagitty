import type { GraphDocument } from "../types";
import { documentDatasetAccess, type DatasetAccess, type ResolvedDataset } from "../fit/datasetAccess";
import { projectLegacyData, type LegacyDataProjection } from "../resolution/legacyData";
import type { ColumnAttachment, EmpiricalSourceBlock } from "../resolution/schemaV3";

export interface ObservedColumnBinding {
  attachmentId: string;
  nodeId: string;
  datasetId: string;
  dataset: string;
  column: string;
  dataColumn: number;
  datasetFingerprint: string | null;
  columnFingerprint: string | null;
}

/**
 * Attachment-first observed-data access for one document operation.
 *
 * The v2 lookup encoding is interpreted once by projectLegacyData. All consumers below this boundary use
 * stable dataset ids and column names; numeric indices are resolved against the recovered asset here.
 */
export interface DocumentObservedData {
  projection: LegacyDataProjection;
  column(nodeId: string): ObservedColumnBinding | null;
  resolve(binding: ObservedColumnBinding): ResolvedDataset | null;
  empiricalBlock(nodeId: string): EmpiricalSourceBlock | null;
}

export function documentObservedData(
  document: GraphDocument,
  datasets: DatasetAccess = documentDatasetAccess(document)
): DocumentObservedData {
  const projection = projectLegacyData(document.graph, document.simulation, datasets);
  const firstAttachmentByNode = new Map<string, ColumnAttachment>();
  for (const attachment of projection.data.attachments) {
    if (!firstAttachmentByNode.has(attachment.nodeId)) firstAttachmentByNode.set(attachment.nodeId, attachment);
  }
  const bindingByNode = new Map<string, ObservedColumnBinding | null>();
  const column = (nodeId: string): ObservedColumnBinding | null => {
    if (bindingByNode.has(nodeId)) return bindingByNode.get(nodeId) ?? null;
    const attachment = firstAttachmentByNode.get(nodeId);
    const descriptor = attachment ? projection.data.datasets[attachment.datasetId] : undefined;
    if (!attachment || !descriptor) {
      bindingByNode.set(nodeId, null);
      return null;
    }
    const datasetName = descriptor.legacyName ?? descriptor.name;
    const resolved = datasets.resolve(datasetName);
    const binding: ObservedColumnBinding = {
      attachmentId: attachment.id,
      nodeId,
      datasetId: attachment.datasetId,
      dataset: datasetName,
      column: attachment.column,
      dataColumn: resolved?.dataset.columns.indexOf(attachment.column) ?? -1,
      datasetFingerprint: descriptor.fingerprint,
      columnFingerprint: descriptor.columnFingerprints[attachment.column] ?? null
    };
    bindingByNode.set(nodeId, binding);
    return binding;
  };
  return {
    projection,
    column,
    resolve(binding) {
      return datasets.resolve(binding.dataset);
    },
    empiricalBlock(nodeId) {
      const id = projection.empiricalSourceByNode[nodeId];
      return id ? projection.empiricalBlocks[id] ?? null : null;
    }
  };
}

export function selectedColumnSignature(binding: ObservedColumnBinding): string {
  return `${binding.datasetId}:${binding.column}:${binding.columnFingerprint ?? "missing"}`;
}
