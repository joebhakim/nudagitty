import { analyzeCategoricalEffect, analyzeContinuousEffect, calculateEstimand, defaultEstimandQuery } from "@nudagitty/core";
import type { EstimandResult, GraphModel, ModelDocument, OutcomeModelSpec, SimulationResult, SimulationSpec } from "@nudagitty/core";
export interface EffectRequest {
  graph: GraphModel; spec: SimulationSpec; sample: SimulationResult; pair: { x: string; y: string };
  model: OutcomeModelSpec; document: ModelDocument; benchmarkSource: "current" | "benchmark"; draws: number;
}
self.onmessage = (event: MessageEvent<EffectRequest>) => {
  const r = event.data, results = new Map<number, EstimandResult>();
  const oracleAt = (dose: number) => {
    const result = results.get(dose) ?? calculateEstimand(r.document, r.pair.x, r.pair.y,
      { ...defaultEstimandQuery, kind: "mean", intervene: true, treated: dose, source: r.benchmarkSource, integrationDraws: r.draws });
    results.set(dose, result); return result.value ?? NaN;
  };
  const options = { outcomeModelSpec: r.model, oracleAt };
  const continuousEffect = analyzeContinuousEffect(r.graph, r.spec, r.sample, r.pair, options);
  const categoricalEffect = analyzeCategoricalEffect(r.graph, r.spec, r.sample, r.pair, options);
  const methods = [...new Set([...results.values()].map(v => `${v.method}${v.method === "Monte Carlo" ? ` · ${v.n}` : ""}`))];
  const label = `DGP benchmark · ${methods.join(" / ")}`;
  const oracle = continuousEffect?.methods.find(m => m.id === "oracle");
  if (oracle) { oracle.label = label; oracle.reason = [...new Set([...results.values()].flatMap(r => r.issue ? [r.issue] : []))].join(" "); }
  if (categoricalEffect) categoricalEffect.benchmarkLabel = label;
  self.postMessage({ continuousEffect, categoricalEffect });
};
