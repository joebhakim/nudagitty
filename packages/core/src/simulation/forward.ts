import { sampleDistribution } from "../distributions";
import { directedParents, normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph";
import type { EdgeMechanism, GraphModel, SimulationSpec, VariableModel } from "../types";
import type { StructuralContribution } from "./interpreter";
import {
  coerceVariableValue,
  edgeContribution,
  finalizeNodeValue,
  gateProbability,
  interactionContribution,
  plasmodePassthroughMechanism,
  sampleRootValue
} from "./interpreter";

export interface ForwardInterventionContext {
  nodeId: string;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  variable: VariableModel;
}

export type ForwardIntervention = (context: ForwardInterventionContext) => number | null | undefined;

export interface ForwardSamples {
  samples: Record<string, number[]>;
  lastValues: Record<string, number>;
}

/**
 * Reference forward sampler.
 *
 * This is the allocation-friendly-to-read implementation whose seeded rows define the semantics that the
 * optimized runner must match. It was extracted mechanically from runIntervenedEmpiricalSimulation so tests
 * can compare the two backends directly instead of comparing only their summarized distributions.
 */
export function runInterpretedForward(
  graph: GraphModel,
  spec: SimulationSpec,
  order: string[],
  rng: () => number,
  sampleCount: number,
  intervention?: ForwardIntervention
): ForwardSamples {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const samples: Record<string, number[]> = Object.fromEntries(order.map((id) => [id, []]));
  let lastValues: Record<string, number> = {};

  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const values: Record<string, number> = {};
    for (const id of order) {
      const mechanism = normalizeNodeMechanism(spec.nodes[id]);
      const variable = normalizeVariableModel(nodesById.get(id)?.variable);
      const intervened = intervention?.({ nodeId: id, sampleIndex, values, variable });
      if (intervened !== null && intervened !== undefined) {
        values[id] = coerceVariableValue(intervened, variable);
        continue;
      }
      if (Object.hasOwn(spec.overrides, id)) {
        values[id] = coerceVariableValue(spec.overrides[id] ?? 0, variable);
        continue;
      }
      const parents = directedParents(graph, id);
      if (parents.length === 0) {
        values[id] = sampleRootValue(mechanism.distribution, variable, rng, true);
        continue;
      }
      const nodeContributions: StructuralContribution[] = [];
      let value = mechanism.intercept;
      let lookupContribution: number | null = null;
      const parentMechanisms: Record<string, EdgeMechanism> = {};
      for (const parent of parents) {
        const edge = graph.edges.find((candidate) => candidate.kind === "directed" && candidate.source === parent && candidate.target === id);
        if (!edge) continue;
        const edgeMechanism = normalizeEdgeMechanism(spec.edges[edge.id]);
        if (!edgeMechanism.enabled) continue;
        parentMechanisms[parent] = edgeMechanism;
        const contribution = edgeContribution(values[parent] ?? 0, edgeMechanism);
        const absorbing = edgeMechanism.kind === "absorbing";
        nodeContributions.push({ value: contribution, absorbing });
        if (edgeMechanism.kind === "table_lookup") lookupContribution = contribution;
        if (!absorbing) value += contribution;
      }
      const rawLookup = lookupContribution !== null && mechanism.interactions.length === 0;
      const effectiveMechanism = rawLookup ? plasmodePassthroughMechanism(mechanism) : mechanism;
      if (rawLookup) value = lookupContribution!;
      const interaction = interactionContribution(values, effectiveMechanism);
      const noise = sampleDistribution(effectiveMechanism.noise, rng);
      value += interaction + noise;
      const gateProb = variable.valueType === "semicontinuous"
        ? gateProbability(effectiveMechanism, values, parentMechanisms)
        : 1;
      values[id] = finalizeNodeValue(
        value,
        effectiveMechanism,
        variable,
        nodeContributions,
        effectiveMechanism.intercept + interaction + noise,
        rng,
        true,
        gateProb,
        noise,
        rawLookup
      );
    }
    lastValues = values;
    for (const id of order) samples[id]?.push(values[id] ?? 0);
  }

  return { samples, lastValues };
}
