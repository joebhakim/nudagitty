import { documentObservedData } from "../data/observedData";
import { normalizeSelectionCondition } from "../graph/index";
import type { ModelDocument } from "../model/types";
import { emptyConditioningSummary, matchesSelectionConditions } from "../simulation/conditioning";
import { empiricalDistribution } from "../simulation/empirical";
import type { SimulationResult, SimulationSelectionCondition } from "../simulation/types";

/**
 * Original, aligned observations for analysis. The result shape adapts to existing statistics/plot
 * consumers; it is never used as a generator. Null means the question needs generated variables.
 */
export function observedAnalysisSample(document: ModelDocument, requiredNodeIds: string[]): SimulationResult | null {
  const required = [...new Set(requiredNodeIds.filter(Boolean))];
  if (!required.length) return null;
  const observed = documentObservedData(document);
  if (required.some(id => !document.data.attachments.some(attachment => attachment.nodeId === id))) return null;
  const result: SimulationResult = {
    seed: 0, values: {}, nodeStates: {}, contributions: {}, changedNodes: [], diagnostics: [],
    conditioning: emptyConditioningSummary()
  };
  const bindings = required.map(id => observed.column(id));
  const first = bindings[0];
  if (!first || bindings.some(binding => !binding || binding.datasetId !== first.datasetId)) {
    result.diagnostics.push("Observed comparison requires available columns from the same table; rows from separate tables are not paired.");
    return result;
  }
  const asset = observed.resolve(first);
  if (!asset) return result;
  const columns = document.graph.nodes.flatMap(node => {
    const binding = observed.column(node.id);
    return binding?.datasetId === first.datasetId ? [binding] : [];
  });
  const conditions: Array<[string, SimulationSelectionCondition]> = Object.entries(document.scenario.selections)
    .filter(([id]) => document.graph.nodes.some(node => node.id === id))
    .map(([id, condition]) => [id, normalizeSelectionCondition(condition)]);
  const selectionIds = conditions.flatMap(([id, condition]) => [id, condition.valueRef, condition.upperRef].filter((value): value is string => Boolean(value)));
  if (selectionIds.some(id => !columns.some(column => column.nodeId === id))) {
    result.diagnostics.push("Observed selection requires columns from the same table.");
    return result;
  }
  const rows = asset.dataset.rows.map(row => Object.fromEntries(columns.map(column =>
    [column.nodeId, row[column.dataColumn] ?? Number.NaN])));
  const selected = conditions.length ? rows.filter(row => matchesSelectionConditions(row, conditions)) : rows;
  for (const column of columns) {
    const samples = selected.map(row => row[column.nodeId]!);
    const empirical = empiricalDistribution(samples);
    // Missing cells must retain their row positions; dropping them column-by-column breaks pairing.
    empirical.samples = samples;
    empirical.weights = samples.map(() => 1);
    result.nodeStates[column.nodeId] = {
      kind: "distribution", value: empirical.mean ?? 0, observed: null, analytic: null, empirical
    };
  }
  result.conditioning = {
    ...emptyConditioningSummary(), totalSamples: rows.length, acceptedSamples: selected.length,
    activeConditions: conditions.map(([id]) => id), effectiveSampleSize: selected.length
  };
  return result;
}
