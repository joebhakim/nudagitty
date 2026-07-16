import type { GraphDocument } from "../types";
import { documentDatasetAccess, type DatasetAccess, type ResolvedDataset } from "../fit/datasetAccess";
import { assetMatchesDescriptor, documentDatasetAssets } from "../resolution/datasetAssets";
import { projectLegacyData, type LegacyDataProjection } from "../resolution/legacyData";
import type { ColumnAttachment, EmpiricalSourceBlock, GraphDocumentV3 } from "../resolution/schemaV3";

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
export interface ObservedDataAccess {
  column(nodeId: string): ObservedColumnBinding | null;
  resolve(binding: ObservedColumnBinding): ResolvedDataset | null;
  empiricalBlock(nodeId: string): EmpiricalSourceBlock | null;
}

export interface DocumentObservedData extends ObservedDataAccess {
  projection: LegacyDataProjection;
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

/** Native schema-v3 observed-data access. Attachments answer observation; nodeSources answer generation. */
export function documentObservedDataV3(document: GraphDocumentV3): ObservedDataAccess {
  const assets = documentDatasetAssets(document);
  const firstAttachmentByNode = new Map<string, ColumnAttachment>();
  for (const attachment of document.data.attachments) {
    if (!firstAttachmentByNode.has(attachment.nodeId)) firstAttachmentByNode.set(attachment.nodeId, attachment);
  }
  const bindingByNode = new Map<string, ObservedColumnBinding | null>();
  const column = (nodeId: string): ObservedColumnBinding | null => {
    if (bindingByNode.has(nodeId)) return bindingByNode.get(nodeId) ?? null;
    const attachment = firstAttachmentByNode.get(nodeId);
    const descriptor = attachment ? document.data.datasets[attachment.datasetId] : undefined;
    const asset = attachment && descriptor ? assets.resolve(attachment.datasetId) : null;
    if (!attachment || !descriptor || !asset || !assetMatchesDescriptor(asset, descriptor)) {
      bindingByNode.set(nodeId, null);
      return null;
    }
    const binding: ObservedColumnBinding = {
      attachmentId: attachment.id,
      nodeId,
      datasetId: attachment.datasetId,
      dataset: descriptor.name,
      column: attachment.column,
      dataColumn: asset.dataset.columns.indexOf(attachment.column),
      datasetFingerprint: descriptor.fingerprint,
      columnFingerprint: descriptor.columnFingerprints[attachment.column] ?? null
    };
    const valid = binding.dataColumn >= 0 ? binding : null;
    bindingByNode.set(nodeId, valid);
    return valid;
  };
  return {
    column,
    resolve(binding) {
      const descriptor = document.data.datasets[binding.datasetId];
      const asset = descriptor ? assets.resolve(binding.datasetId) : null;
      return descriptor && asset && assetMatchesDescriptor(asset, descriptor)
        ? { dataset: asset.dataset, fingerprint: asset.fingerprint }
        : null;
    },
    empiricalBlock(nodeId) {
      const source = document.dgp.nodeSources[nodeId];
      return source?.kind === "empirical" ? document.dgp.empiricalBlocks[source.blockId] ?? null : null;
    }
  };
}

export function selectedColumnSignature(binding: ObservedColumnBinding): string {
  return `${binding.datasetId}:${binding.column}:${binding.columnFingerprint ?? "missing"}`;
}
