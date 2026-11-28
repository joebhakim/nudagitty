import type {
  GraphNode,
  SimulatedNodeState
} from "@nudagitty/core";
import { normalizeVariableModel } from "@nudagitty/core";
import {
  formatPercent,
  formatPercentagePoints,
  formatSignedValue,
  formatValue
} from "../../shared/formatting";
import { isBinaryGraphNode } from "../../shared/simulation/scatterStats";

export function formatOutcomeDifference(node: GraphNode, value: number): string {
  return normalizeVariableModel(node.variable).valueType === "binary" ? formatPercentagePoints(value) : formatSignedValue(value);
}

export function formatOutcomeMean(node: GraphNode, state: SimulatedNodeState | undefined, value: number): string {
  return isBinaryGraphNode(node, state) ? formatPercent(value) : formatValue(value);
}

export function signForPunchline(value: number | null): -1 | 0 | 1 {
  if (value === null || Math.abs(value) < 0.005) return 0;
  return value < 0 ? -1 : 1;
}

export function metricTone(value: number | null): "negative" | "neutral" | "positive" {
  const sign = signForPunchline(value);
  if (sign < 0) return "negative";
  if (sign > 0) return "positive";
  return "neutral";
}
