import { useEffect, useState } from "react";
import type { CategoricalEffectComparison, ContinuousEffectComparison, ExampleModel, GraphModel, ModelDocument, OutcomeModelSpec, SimulationResult, SimulationSpec } from "@nudagitty/core";
import type { ScatterPair } from "../question/pairs";

type Result = { continuousEffect: ContinuousEffectComparison | null; categoricalEffect: CategoricalEffectComparison | null };
const empty: Result = { continuousEffect: null, categoricalEffect: null };

/** Fit the displayed finite study and evaluate the DGP in a cancellable worker. */
export function useContinuousEffect(
  activeExample: ExampleModel | null, graph: GraphModel, spec: SimulationSpec, simulation: SimulationResult,
  activeOutputPair: ScatterPair, outcomeModelSpec: OutcomeModelSpec, document: ModelDocument,
  benchmarkSource: "current" | "benchmark", draws: number
): Result {
  const suppress = activeExample?.outputModule?.startsWith("what-if-") || activeExample?.outputModule?.startsWith("literature-") || activeExample?.outputModule === "support-rhc";
  const [completed, setCompleted] = useState<{ inputs: unknown[]; result: Result } | null>(null);
  const inputs = [graph, spec, simulation, activeOutputPair, outcomeModelSpec, document, benchmarkSource, draws];
  useEffect(() => {
    if (suppress) return;
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      worker = new Worker(new URL("../../../app/workers/effect.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<Result>) => { setCompleted({ inputs, result: event.data }); worker?.terminate(); };
      worker.onerror = () => { setCompleted({ inputs, result: empty }); worker?.terminate(); };
      worker.postMessage({ graph, spec, sample: simulation, pair: activeOutputPair, model: outcomeModelSpec, document, benchmarkSource, draws });
    }, 120);
    return () => { clearTimeout(timer); worker?.terminate(); };
  }, [suppress, graph, spec, simulation, activeOutputPair, outcomeModelSpec, document, benchmarkSource, draws]);
  return !suppress && completed?.inputs.every((input, i) => input === inputs[i]) ? completed.result : empty;
}
