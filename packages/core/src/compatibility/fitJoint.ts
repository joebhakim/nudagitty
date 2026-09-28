import { datasetColumnIndex, datasetRows, lookupDataset } from "../data/registry";
import { fitGaussianJoint, JointFit } from "../fit/copula";
import { setCopulaBlock } from "../model/sources/copulaCommands";
import type { CopulaBlock } from "../stats/copula/types";
import type { LegacyGraphDocument } from "./types";

/**
 * Fit the joint of a set of nodes from a hosted/imported dataset column-by-column, and install it as the
 * document's copula block. `mapping` says which dataset column each node reads.
 */
export function fitJointFromDataset(
  document: LegacyGraphDocument,
  dataset: string,
  mapping: Array<{ nodeId: string; column: string }>
): { document: LegacyGraphDocument; fit: JointFit } | null {
  if (mapping.length < 2 || !lookupDataset(dataset)) return null;
  const rows = datasetRows(dataset);
  if (rows.length < 8) return null;
  const columns: Record<string, number[]> = {};
  for (const { nodeId, column } of mapping) {
    const ci = datasetColumnIndex(dataset, column);
    columns[nodeId] = rows.map((r) => r[ci] ?? 0);
  }
  const existing = document.simulation.copulaBlocks?.[0];
  const fit = fitGaussianJoint(existing?.id ?? "cov", mapping.map((m) => m.nodeId), columns, existing?.source);
  // Stamp the provenance: this joint is LEARNED, not guessed. The cloud will say so.
  const block: CopulaBlock = { ...fit.block, provenance: { kind: "fitted", dataset } };
  return { document: setCopulaBlock(document, block), fit: { ...fit, block } };
}
