import type { SimulationSelectionCondition } from "../types";

export function translateBinaryCondition(condition: SimulationSelectionCondition): "high" | "low" | "trivial" | "impossible" {
  const include0 = matchesBinaryValue(0, condition);
  const include1 = matchesBinaryValue(1, condition);
  if (include0 && include1) return "trivial";
  if (include1) return "high";
  if (include0) return "low";
  return "impossible";
}


function matchesBinaryValue(value: 0 | 1, condition: SimulationSelectionCondition): boolean {
  if (condition.operator === "one_of") return (condition.values ?? [condition.value]).some((candidate) => Math.abs(value - candidate) <= 1e-9);
  if (condition.operator === "at_least") return value >= condition.value;
  if (condition.operator === "at_most") return value <= condition.value;
  const upper = condition.upper ?? condition.value;
  return value >= condition.value && value <= upper;
}
