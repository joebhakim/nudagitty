import type { OutcomeLearnerId } from "@nudagitty/core";
import type { ScatterPair } from "../shared/pairs";

export type OutcomeModelByAnalysis = Record<string, OutcomeLearnerId>;

export function analysisOutcomeModelKey(documentId: string, pair: ScatterPair): string {
  return JSON.stringify([documentId, pair.x, pair.y]);
}

export function outcomeModelForAnalysis(models: OutcomeModelByAnalysis, documentId: string, pair: ScatterPair): OutcomeLearnerId {
  return models[analysisOutcomeModelKey(documentId, pair)] ?? "ols";
}

export function withOutcomeModelForAnalysis(
  models: OutcomeModelByAnalysis,
  documentId: string,
  pair: ScatterPair,
  model: OutcomeLearnerId
): OutcomeModelByAnalysis {
  const key = analysisOutcomeModelKey(documentId, pair);
  return models[key] === model ? models : { ...models, [key]: model };
}
