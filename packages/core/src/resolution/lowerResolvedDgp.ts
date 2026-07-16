import { defaultEdgeMechanism, normalizeVariableModel } from "../graph";
import type { GraphModel, SimulationSpec } from "../types";
import type { ResolvedDgp } from "./resolvedDgp";
import type { ScenarioSpec } from "./schemaV3";

export interface LoweredResolvedExecution {
  graph: GraphModel;
  spec: SimulationSpec;
}

/**
 * Internal B2c execution proof. It lowers concrete v3 facts into the still-public v2 engine input without
 * reintroducing authority, fit, or registry inference. B2d will make preparation consume `ResolvedDgp`
 * directly and delete this compatibility encoding.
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
    if (!realization || realization.kind === "legacy_noop") {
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
      nodes: Object.fromEntries(Object.entries(resolved.nodeMechanisms).map(([id, mechanism]) => [id, structuredClone(mechanism)])),
      edges,
      overrides: { ...scenario.overrides },
      selections: structuredClone(scenario.selections),
      ...(resolved.copulaBlocks.length ? { copulaBlocks: structuredClone(resolved.copulaBlocks) } : {}),
      ...(Object.keys(datasets).length ? { datasets } : {})
    }
  };
}
