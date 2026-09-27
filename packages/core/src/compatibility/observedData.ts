import { type DatasetAccess } from "../data/identity";
import { ObservedColumnBinding, ObservedDataAccess } from "../data/observedData";
import type { ColumnAttachment } from "../model/types";
import type { LegacyGraphDocument } from "../types";
import { projectLegacyData, type LegacyDataProjection } from "./dataProjection";
import { documentDatasetAccess } from "./datasetAccess";

export interface DocumentObservedData extends ObservedDataAccess {
  projection: LegacyDataProjection;
}


export function legacyObservedData(
  document: LegacyGraphDocument,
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
