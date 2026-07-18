import { reconcileOutcomeModelSpec } from "@nudagitty/core";
import type { OutcomeModelSpec, OutcomeResponseId } from "@nudagitty/core";
import type { ScatterPair } from "../shared/pairs";

export function analysisOutcomeModelKey(documentId: string, pair: ScatterPair): string {
  return JSON.stringify([documentId, pair.x, pair.y]);
}

export type OutcomeModelSpecByAnalysis = Record<string, OutcomeModelSpec>;

export function outcomeModelSpecForAnalysis(
  models: OutcomeModelSpecByAnalysis,
  documentId: string,
  pair: ScatterPair,
  defaults: OutcomeModelSpec,
  allowedResponses?: OutcomeResponseId[]
): OutcomeModelSpec {
  return reconcileOutcomeModelSpec(models[analysisOutcomeModelKey(documentId, pair)], defaults, allowedResponses);
}

export function withOutcomeModelSpecForAnalysis(
  models: OutcomeModelSpecByAnalysis,
  documentId: string,
  pair: ScatterPair,
  spec: OutcomeModelSpec
): OutcomeModelSpecByAnalysis {
  return { ...models, [analysisOutcomeModelKey(documentId, pair)]: spec };
}
