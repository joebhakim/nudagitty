import { defaultEdgeMechanism, normalizeVariableModel } from "../graph/index";
import type { ScenarioSpec } from "../model/types";
import type { GraphModel } from "../graph/types";
import type { NodeMechanism, SimulationSpec } from "../simulation/types";
import type { ResolvedDgp } from "./resolvedDgp";

export interface LoweredResolvedExecution {
  graph: GraphModel;
  spec: SimulationSpec;
}

/**
 * Compatibility read projection. Canonical simulation preparation consumes `ResolvedDgp` directly; this
 * lowers current resolved facts for UI/query modules that still consume the legacy shape.
 */
export function lowerResolvedDgp(resolved: ResolvedDgp, scenario: ScenarioSpec): LoweredResolvedExecution {
  const graph: GraphModel = {
    ...resolved.graph,
    nodes: resolved.graph.nodes.map((node) => ({
      ...node,
      position: { ...node.position },
      roles: { ...node.roles },
      variable: normalizeVariableModel({
        ...node.variable,
        simulation: scenario.nodeViews[node.id] ?? node.variable.simulation
      })
    })),
    edges: resolved.graph.edges.map((edge) => ({ ...edge }))
  };
  const aliases = Object.fromEntries(Object.keys(resolved.datasets).map((datasetId) => [datasetId, `resolved:${datasetId}`]));
  const edges = Object.fromEntries(graph.edges.map((edge) => {
    const realization = resolved.edgeRealizations[edge.id];
    if (!realization || realization.kind === "structural_only" || realization.kind === "legacy_noop") {
      return [edge.id, { ...defaultEdgeMechanism("linear"), enabled: false }];
    }
    if (realization.kind === "equation") return [edge.id, { ...realization.mechanism, enabled: true }];
    if (realization.kind === "legacy_observed_term") {
      return [edge.id, {
        ...defaultEdgeMechanism("table_lookup"),
        dataset: aliases[realization.datasetId],
        dataColumn: realization.dataColumn
      }];
    }
    if (realization.blockKind === "copula") return [edge.id, defaultEdgeMechanism("copula_draw")];
    const block = resolved.empiricalBlocks[realization.blockId];
    const member = block?.members.find((candidate) => candidate.nodeId === edge.target);
    return [edge.id, {
      ...defaultEdgeMechanism("table_lookup"),
      dataset: block ? aliases[block.datasetId] : undefined,
      dataColumn: member?.dataColumn ?? 0
    }];
  }));
  const datasets = Object.fromEntries(Object.entries(resolved.datasets).map(([datasetId, dataset]) => [
    aliases[datasetId]!,
    { ...dataset, name: aliases[datasetId]!, columns: [...dataset.columns], rows: dataset.rows.map((row) => [...row]) }
  ]));
  return {
    graph,
    spec: {
      seed: scenario.seed,
      nodes: Object.fromEntries(Object.entries(resolved.nodeMechanisms).map(([id, mechanism]) => [id, legacyResponseAliases(mechanism)])),
      edges,
      overrides: { ...scenario.overrides },
      selections: structuredClone(scenario.selections),
      ...(resolved.copulaBlocks.length ? { copulaBlocks: structuredClone(resolved.copulaBlocks) } : {}),
      ...(Object.keys(datasets).length ? { datasets } : {})
    }
  };
}

/** Keep deprecated v2 readers coherent without making these fields executable again. */
function legacyResponseAliases(input: NodeMechanism): NodeMechanism {
  const mechanism = structuredClone(input);
  const law = mechanism.response;
  if (!law) return mechanism;
  if (law.kind === "two_part") {
    mechanism.gate = structuredClone(law.gate);
    if (law.amount.kind === "gamma_softplus") {
      mechanism.combiner = "positive_softplus";
      mechanism.noise = { kind: "gamma", shape: law.amount.shape, scale: law.amount.multiplierScale };
    } else {
      mechanism.combiner = "gamma_log";
      mechanism.noise = { kind: "normal", mean: 0, sd: law.amount.logSd };
    }
    return mechanism;
  }
  delete mechanism.gate;
  if (law.kind === "bernoulli") mechanism.combiner = law.probability === "noisy_or" ? "noisy_or" : "bernoulli_logit";
  else if (law.kind === "poisson") mechanism.combiner = "poisson_log";
  else if (law.kind === "lognormal" || law.kind === "gamma" || law.kind === "exponential") mechanism.combiner = "gamma_log";
  else if (law.kind === "softplus_normal") mechanism.combiner = "positive_softplus";
  else if (law.kind === "beta" || law.kind === "logistic_normal") mechanism.combiner = "bounded_logistic";
  else mechanism.combiner = "additive";
  if (law.kind === "normal") mechanism.noise = { kind: "normal", mean: 0, sd: law.sd };
  else if (law.kind === "student_t") mechanism.noise = { kind: "student_t", mean: 0, scale: law.scale, df: law.df };
  else if (law.kind === "laplace") mechanism.noise = { kind: "laplace", mean: 0, scale: law.scale };
  else if (law.kind === "uniform") mechanism.noise = { kind: "uniform", min: -law.halfWidth, max: law.halfWidth };
  else if (law.kind === "lognormal") mechanism.noise = { kind: "normal", mean: 0, sd: law.logSd };
  else if (law.kind === "softplus_normal" || law.kind === "logistic_normal") mechanism.noise = { kind: "normal", mean: 0, sd: law.latentSd };
  else mechanism.noise = { kind: "constant", value: 0 };
  return mechanism;
}
