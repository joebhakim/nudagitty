import type { GraphDocument, ImposedEffect } from "../types";
import { documentObservedData } from "../data/observedData";
import { normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph";
import { drawnDataParents } from "../fit/dataBinding";
import { documentDatasetAccess, type DatasetAccess } from "../fit/datasetAccess";
import {
  buildImposedEffectContext,
  type ImposedEffectContext,
  type ImposedEffectSolution
} from "./kernel";

export { sigmoid01 } from "./kernel";
export type { ImposedEffectContext, ImposedEffectSolution } from "./kernel";

/**
 * V2 compatibility adapter. All scientific math lives in the explicit-input kernel; this function only
 * interprets graph roles, observed attachments, and legacy dataset access.
 */
export function imposedEffectContextWithDatasets(
  document: GraphDocument,
  datasets: DatasetAccess,
  override?: ImposedEffect
): ImposedEffectContext | null {
  const imposed = override ?? document.metadata.imposedEffect;
  if (!imposed || !Number.isFinite(imposed.target)) return null;
  const exposure = imposed.exposure ?? document.graph.nodes.find((node) => node.roles?.exposure)?.id;
  const outcome = imposed.outcome ?? document.graph.nodes.find((node) => node.roles?.outcome)?.id;
  if (!exposure || !outcome) return null;
  const edge = document.graph.edges.find((candidate) =>
    candidate.kind === "directed" && candidate.source === exposure && candidate.target === outcome);
  const outcomeNode = document.graph.nodes.find((node) => node.id === outcome);
  if (!edge || !outcomeNode) return null;

  const valueType = normalizeVariableModel(outcomeNode.variable).valueType;
  const family: ImposedEffectContext["family"] = valueType === "semicontinuous"
    ? "two_part"
    : valueType === "positive"
      ? "log"
      : "additive";
  const mechanism = normalizeNodeMechanism(document.simulation.nodes[outcome]);
  const observed = documentObservedData(document, datasets);
  const own = observed.column(outcome);
  const resolved = own ? datasets.resolve(own.dataset) : null;
  const observations: Array<Record<string, number>> = [];
  if (own && resolved) {
    const columns = document.graph.nodes.flatMap((node) => {
      const binding = observed.column(node.id);
      return binding && binding.datasetId === own.datasetId && binding.dataColumn >= 0
        ? [{ nodeId: node.id, column: binding.dataColumn }]
        : [];
    });
    for (const row of resolved.dataset.rows) {
      observations.push(Object.fromEntries(columns.map((column) => [column.nodeId, row[column.column] ?? 0])));
    }
  }
  const result = buildImposedEffectContext({
    family,
    exposure,
    outcome,
    edgeId: edge.id,
    target: imposed.target,
    mechanism,
    parents: drawnDataParents(document, outcome, observed).map((parent) => ({
      sourceId: parent.source,
      mechanism: normalizeEdgeMechanism(document.simulation.edges[parent.id])
    })),
    observations
  });
  return result.ok ? result.context : null;
}

/** Public compatibility wrapper; pure callers pass an explicit resolved dataset boundary above. */
export function imposedEffectContext(document: GraphDocument, override?: ImposedEffect): ImposedEffectContext | null {
  return imposedEffectContextWithDatasets(document, documentDatasetAccess(document), override);
}
