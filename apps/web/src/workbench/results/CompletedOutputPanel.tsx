import { memo } from "react";
import { renderCompletedOutput } from "./modules";
import type { ComputedCompletedOutput } from "./modules";
import type { OutputMode } from "./OutputDocument";

// Memoized: its props (moduleId, computedOutput, mode) are stable while only node
// positions change, so dragging a node skips re-rendering the whole completed-output
// subtree (survival curves, methods table, metric tiles).
export const CompletedOutputPanel = memo(function CompletedOutputPanel(props: { moduleId: string | null; computedOutput: ComputedCompletedOutput | null; mode: OutputMode }) {
  if (!props.computedOutput || props.computedOutput.moduleId !== props.moduleId) return null;
  return renderCompletedOutput(props.computedOutput, { mode: props.mode });
});
