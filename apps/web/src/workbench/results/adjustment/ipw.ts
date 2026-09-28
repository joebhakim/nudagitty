import type { GraphNode, SimulationResult, StabilizedIpwRow } from "@nudagitty/core";
import { estimateStabilizedIpw, standardizedMeanDifference, weightedCovariateMoment } from "@nudagitty/core";
import type { SimulationDerivedCache } from "../../../shared/simulation/types";
import type { StabilizedIpwBalance, StabilizedIpwOutput } from "../types";
import type { ScatterPoint } from "../../../shared/charts/CategoryOutcomePlot";
import { coerceBinary } from "../../../shared/formatting";
import { binaryCells, binaryOutcomeContrastFromCells, empiricalWeightAt, padDomain } from "../../../shared/simulation/scatterStats";


export function computeStabilizedIpw(
  exposure: GraphNode,
  outcome: GraphNode | null,
  adjustedNodes: GraphNode[],
  simulation: SimulationResult,
  derived?: SimulationDerivedCache
): StabilizedIpwOutput | null {
  const exposureState = simulation.nodeStates[exposure.id];
  const outcomeState = outcome ? simulation.nodeStates[outcome.id] : undefined;
  const adjustedStates = adjustedNodes.map((node) => simulation.nodeStates[node.id]);
  if (!exposureState || adjustedStates.some((state) => !state)) return null;
  if (outcome && !outcomeState) return null;

  const exposureSamples = exposureState.empirical.samples;
  const outcomeSamples = outcomeState?.empirical.samples ?? [];
  const covariateSamples = adjustedStates.map((state) => state?.empirical.samples ?? []);
  const length = Math.min(
    exposureSamples.length,
    outcome ? outcomeSamples.length : exposureSamples.length,
    ...covariateSamples.map((samples) => samples.length)
  );
  const rows: Array<{ treatment: 0 | 1; outcome: number | null; covariates: number[]; baseWeight: number }> = [];
  for (let index = 0; index < length; index += 1) {
    const exposureValue = exposureSamples[index];
    const outcomeValue = outcome ? outcomeSamples[index] : null;
    if (exposureValue === undefined || !Number.isFinite(exposureValue)) continue;
    if (outcome && (outcomeValue === null || outcomeValue === undefined || !Number.isFinite(outcomeValue))) continue;
    const covariates: number[] = [];
    let valid = true;
    for (const samples of covariateSamples) {
      const value = samples[index];
      if (value === undefined || !Number.isFinite(value)) {
        valid = false;
        break;
      }
      covariates.push(value);
    }
    if (!valid) continue;
    rows.push({
      treatment: coerceBinary(exposureValue) as 0 | 1,
      outcome: typeof outcomeValue === "number" ? outcomeValue : null,
      covariates,
      baseWeight: empiricalWeightAt(index, exposureState, outcomeState, ...adjustedStates)
    });
  }
  const estimate = estimateStabilizedIpw(rows, adjustedNodes.length, Boolean(outcome));
  if (!estimate) return null;
  const { weightedRows, treatedShare, rawTreated, rawUntreated, weightedTreated, weightedUntreated, clippedCount, maxWeight } = estimate;
  const weightedPoints: ScatterPoint[] = outcome
    ? weightedRows
      .filter((row) => row.outcome !== null)
      .map((row, index) => ({
        x: row.treatment,
        y: row.outcome ?? 0,
        weight: row.weight,
        index
      }))
    : [];
  const weightedCells = binaryCells(weightedPoints);
  return {
    exposure,
    outcome,
    adjustedNodes,
    treatedShare,
    rawTreated,
    rawUntreated,
    rawDiff: rawTreated === null || rawUntreated === null ? null : rawTreated - rawUntreated,
    weightedTreated,
    weightedUntreated,
    weightedDiff: weightedTreated === null || weightedUntreated === null ? null : weightedTreated - weightedUntreated,
    effectiveSampleSize: estimate.effectiveSampleSize,
    maxWeight: Number.isFinite(maxWeight) ? maxWeight : null,
    clippedCount,
    sampleCount: rows.length,
    weightedPoints,
    weightedCells,
    weightedContrast: binaryOutcomeContrastFromCells(weightedCells),
    balances: computeIpwBalances(weightedRows, adjustedNodes)
  };
}

function computeIpwBalances(rows: StabilizedIpwRow[], adjustedNodes: GraphNode[]): StabilizedIpwBalance[] {
  return adjustedNodes.map((node, covariateIndex) => {
    const rawTreated = weightedCovariateMoment(rows, covariateIndex, 1, false);
    const rawUntreated = weightedCovariateMoment(rows, covariateIndex, 0, false);
    const weightedTreated = weightedCovariateMoment(rows, covariateIndex, 1, true);
    const weightedUntreated = weightedCovariateMoment(rows, covariateIndex, 0, true);
    const values = rows.map((row) => row.covariates[covariateIndex]).filter((value): value is number => value !== undefined && Number.isFinite(value));
    const meanValues = [
      rawTreated.mean,
      rawUntreated.mean,
      weightedTreated.mean,
      weightedUntreated.mean
    ].filter((value): value is number => value !== null && Number.isFinite(value));
    const min = Math.min(...values, ...meanValues);
    const max = Math.max(...values, ...meanValues);
    const padded = padDomain([min, max]);
    return {
      node,
      domain: padded,
      rawTreatedMean: rawTreated.mean,
      rawUntreatedMean: rawUntreated.mean,
      weightedTreatedMean: weightedTreated.mean,
      weightedUntreatedMean: weightedUntreated.mean,
      rawSmd: standardizedMeanDifference(rawTreated, rawUntreated),
      weightedSmd: standardizedMeanDifference(weightedTreated, weightedUntreated)
    };
  });
}
