import { normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph";
import type { EdgeMechanism, NodeDistribution, NodeMechanism } from "../types";
import type { DgpIntent, NodeNoiseParameter, ParameterRef } from "./schemaV3";
import { parameterRefKey } from "./schemaV3";

const COEFFICIENT_FORMS = new Set<EdgeMechanism["kind"]>(["linear", "log_linear", "power_law"]);

/** The intentionally small v3 scalar surface currently addressable by fitting or constraints. */
export function enumerateOwnableParameterRefs(dgp: DgpIntent): ParameterRef[] {
  const refs: ParameterRef[] = [];
  for (const equation of Object.values(dgp.nodeEquations)) {
    const mechanism = normalizeNodeMechanism(equation.template);
    refs.push({ kind: "node_intercept", nodeId: equation.nodeId });
    for (const parameter of ownableNoiseParameters(mechanism.noise)) {
      refs.push({ kind: "node_noise", nodeId: equation.nodeId, parameter });
    }
    if (mechanism.gate) {
      refs.push({ kind: "gate_intercept", nodeId: equation.nodeId });
      for (const sourceId of Object.keys(mechanism.gate.coefficients)) {
        refs.push({ kind: "gate_coefficient", nodeId: equation.nodeId, sourceId });
      }
    }
    for (const interaction of mechanism.interactions) {
      refs.push({ kind: "interaction_coefficient", nodeId: equation.nodeId, interactionId: interaction.id });
    }
  }
  for (const realization of Object.values(dgp.edgeRealizations)) {
    if (realization.kind !== "equation") continue;
    const mechanism = normalizeEdgeMechanism(realization.template);
    if (COEFFICIENT_FORMS.has(mechanism.kind)) refs.push({ kind: "edge_coefficient", edgeId: realization.edgeId });
  }
  return dedupeParameterRefs(refs);
}

export function ownableNoiseParameters(noise: NodeDistribution): NodeNoiseParameter[] {
  if (noise.kind === "normal") return ["sd"];
  if (noise.kind === "gamma") return ["shape", "scale"];
  return [];
}

export function readTemplateParameter(dgp: DgpIntent, ref: ParameterRef): number | null {
  if (ref.kind === "edge_coefficient") {
    const realization = dgp.edgeRealizations[ref.edgeId];
    if (realization?.kind !== "equation") return null;
    const mechanism = normalizeEdgeMechanism(realization.template);
    return COEFFICIENT_FORMS.has(mechanism.kind) ? mechanism.coefficient : null;
  }
  const nodeId = ref.nodeId;
  const equation = dgp.nodeEquations[nodeId];
  if (!equation) return null;
  const mechanism = normalizeNodeMechanism(equation.template);
  switch (ref.kind) {
    case "node_intercept": return mechanism.intercept;
    case "node_noise": return numericDistributionParameter(mechanism.noise, ref.parameter);
    case "gate_intercept": return mechanism.gate?.intercept ?? null;
    case "gate_coefficient": return mechanism.gate?.coefficients[ref.sourceId] ?? null;
    case "interaction_coefficient":
      return mechanism.interactions.find((interaction) => interaction.id === ref.interactionId)?.coefficient ?? null;
  }
}

export interface ConcreteEquations {
  nodes: Record<string, NodeMechanism>;
  edges: Record<string, EdgeMechanism>;
}

/** Merge the parameter ledger exactly once. Embedded template values never outrank supplied slot values. */
export function materializeEquations(dgp: DgpIntent, values: ReadonlyMap<string, number>): ConcreteEquations {
  const nodes = Object.fromEntries(Object.values(dgp.nodeEquations).map((equation) => [
    equation.nodeId,
    normalizeNodeMechanism(equation.template)
  ]));
  const edges = Object.fromEntries(Object.values(dgp.edgeRealizations).flatMap((realization) =>
    realization.kind === "equation"
      ? [[realization.edgeId, normalizeEdgeMechanism(realization.template)] as const]
      : []));
  for (const ref of enumerateOwnableParameterRefs(dgp)) {
    const value = values.get(parameterRefKey(ref));
    if (value === undefined) continue;
    applyParameter(nodes, edges, ref, value);
  }
  return { nodes, edges };
}

export function parameterRefsEqual(left: readonly ParameterRef[], right: readonly ParameterRef[]): boolean {
  return keys(left).join("|") === keys(right).join("|");
}

export function dedupeParameterRefs(refs: readonly ParameterRef[]): ParameterRef[] {
  const seen = new Set<string>();
  const out: ParameterRef[] = [];
  for (const ref of refs) {
    const key = parameterRefKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

function keys(refs: readonly ParameterRef[]): string[] {
  return refs.map(parameterRefKey).sort();
}

function numericDistributionParameter(distribution: NodeDistribution, parameter: NodeNoiseParameter): number | null {
  const value = (distribution as unknown as Record<string, unknown>)[parameter];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function applyParameter(
  nodes: Record<string, NodeMechanism>,
  edges: Record<string, EdgeMechanism>,
  ref: ParameterRef,
  value: number
): void {
  if (ref.kind === "edge_coefficient") {
    const mechanism = edges[ref.edgeId];
    if (mechanism && COEFFICIENT_FORMS.has(mechanism.kind)) edges[ref.edgeId] = { ...mechanism, coefficient: value };
    return;
  }
  const mechanism = nodes[ref.nodeId];
  if (!mechanism) return;
  switch (ref.kind) {
    case "node_intercept":
      nodes[ref.nodeId] = { ...mechanism, intercept: value };
      return;
    case "node_noise":
      nodes[ref.nodeId] = {
        ...mechanism,
        noise: { ...mechanism.noise, [ref.parameter]: value } as NodeDistribution
      };
      return;
    case "gate_intercept":
      if (mechanism.gate) nodes[ref.nodeId] = { ...mechanism, gate: { ...mechanism.gate, intercept: value } };
      return;
    case "gate_coefficient":
      if (mechanism.gate) {
        nodes[ref.nodeId] = {
          ...mechanism,
          gate: { ...mechanism.gate, coefficients: { ...mechanism.gate.coefficients, [ref.sourceId]: value } }
        };
      }
      return;
    case "interaction_coefficient":
      nodes[ref.nodeId] = {
        ...mechanism,
        interactions: mechanism.interactions.map((interaction) =>
          interaction.id === ref.interactionId ? { ...interaction, coefficient: value } : interaction)
      };
  }
}
