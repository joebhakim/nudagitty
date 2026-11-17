import { documentDatasetAssets } from "../data/assets";
import type { ModelDocument } from "../model/types";

/** Resolve legacy shared-row partners once, without rewriting the saved mechanism. */
export function effectiveValueSources(document: ModelDocument) {
  const sources = { ...document.scenario.valueSources };
  const blocks = new Set(Object.values(document.dgp.empiricalBlocks)
    .filter(b => b.members.some(m => sources[m.nodeId]?.kind === "preserve_rows")).map(b => b.id));
  for (const a of document.data.attachments) {
    const original = document.dgp.nodeSources[a.nodeId];
    const current = sources[a.nodeId];
    if ((!current || current.kind === "resample_rows" && current.legacySampling) && original?.kind === "empirical" && blocks.has(original.blockId))
      sources[a.nodeId] = { kind: "preserve_rows", attachmentId: a.id };
  }
  return sources;
}

/** Recorded-order inputs have a finite plate. Unrelated tables have no implicit join. */
export function currentRowPlan(document: ModelDocument): { rows?: number; datasetId?: string; issue?: string; description: string } {
  const ids = new Set<string>();
  for (const [id, source] of Object.entries(effectiveValueSources(document))) {
    if (Object.hasOwn(document.scenario.overrides, id) || source.kind !== "preserve_rows") continue;
    const a = document.data.attachments.find(a => a.id === source.attachmentId && a.nodeId === id);
    if (!a) return { issue: `${id}: recorded column missing.`, description: "Recorded rows unavailable" };
    ids.add(a.datasetId);
  }
  if (ids.size > 1) return { issue: "These inputs belong to different recorded tables. Join them explicitly or choose independent resampling; rows cannot be paired by position.", description: "Unrelated tables" };
  const datasetId = [...ids][0];
  if (!datasetId) return { description: "Live sample · source sampling policies apply" };
  const dataset = documentDatasetAssets(document).resolve(datasetId)?.dataset;
  if (!dataset?.rows.length) return { issue: "Recorded input table is unavailable or empty.", description: "Recorded rows unavailable" };
  return { rows: dataset.rows.length, datasetId, description: `${dataset.rows.length} paired input rows · ${dataset.name} · recorded order` };
}

/** Lossless source migration. Legacy replay retains its row RNG and authored source equation. */
export function explicitLegacySources(input: ModelDocument): ModelDocument {
  const document = structuredClone(input);
  document.scenario.valueSources ??= {};
  for (const node of document.graph.nodes) {
    if (document.scenario.valueSources[node.id]) continue;
    const source = document.dgp.nodeSources[node.id];
    if (source?.kind === "empirical") document.scenario.valueSources[node.id] = { kind: "resample_rows", blockId: source.blockId, legacySampling: true };
    else if (source) document.scenario.valueSources[node.id] = { kind: "equation" };
  }
  return document;
}
