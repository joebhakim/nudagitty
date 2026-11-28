import type {
  SimulationInferenceMode
} from "@nudagitty/core";

export function inferenceModeLabel(mode: SimulationInferenceMode | "forward"): string {
  if (mode === "importance") return "importance sampling";
  if (mode === "rejection") return "rejection sampling";
  return mode;
}

export function analyticSummaryLabel(note: string): string {
  return note.replace(/^analytic\s+/i, "");
}
