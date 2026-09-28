import { normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import type { DgpIntent, NodeResponseParameter, ParameterRef } from "../model/types";
import { parameterRefKey } from "../model/types";
import type { EdgeMechanism, NodeMechanism, NodeResponseLaw } from "../simulation/types";

const COEFFICIENT_FORMS = new Set<EdgeMechanism["kind"]>(["linear", "log_linear", "power_law"]);

/** The intentionally small v3 scalar surface currently addressable by fitting or constraints. */
export function enumerateOwnableParameterRefs(dgp: DgpIntent): ParameterRef[] {
  const refs: ParameterRef[] = [];
  for (const equation of Object.values(dgp.nodeEquations)) {
    const mechanism = normalizeNodeMechanism(equation.template);
    refs.push({ kind: "node_intercept", nodeId: equation.nodeId });
    for (const parameter of mechanism.response
      ? ownableResponseParameters(mechanism.response)
      : legacyOwnableResponseParameters(mechanism)) {
      refs.push({ kind: "node_response", nodeId: equation.nodeId, parameter });
    }
    const gate = mechanism.response?.kind === "two_part" ? mechanism.response.gate : mechanism.gate ?? null;
    if (gate) {
      refs.push({ kind: "gate_intercept", nodeId: equation.nodeId });
      for (const sourceId of Object.keys(gate.coefficients)) {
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

export function ownableResponseParameters(law: NodeResponseLaw | undefined): NodeResponseParameter[] {
  if (!law) return [];
  if (law.kind === "normal") return ["sd"];
  if (law.kind === "student_t") return ["scale", "df"];
  if (law.kind === "laplace") return ["scale"];
  if (law.kind === "uniform") return ["halfWidth"];
  if (law.kind === "lognormal") return ["logSd"];
  if (law.kind === "gamma") return ["shape"];
  if (law.kind === "softplus_normal" || law.kind === "logistic_normal") return ["latentSd"];
  if (law.kind === "beta") return ["precision"];
  if (law.kind === "two_part") return law.amount.kind === "lognormal" ? ["logSd"] : ["shape", "multiplierScale"];
  return [];
}

function legacyOwnableResponseParameters(mechanism: NodeMechanism): NodeResponseParameter[] {
  if (mechanism.noise.kind === "normal") return ["sd"];
  if (mechanism.noise.kind === "gamma") return ["shape", "multiplierScale"];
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
    case "node_response": return mechanism.response
      ? numericResponseParameter(mechanism.response, ref.parameter)
      : numericLegacyResponseParameter(mechanism, ref.parameter);
    case "gate_intercept": return mechanism.response?.kind === "two_part" ? mechanism.response.gate.intercept : mechanism.gate?.intercept ?? null;
    case "gate_coefficient": return mechanism.response?.kind === "two_part" ? mechanism.response.gate.coefficients[ref.sourceId] ?? null : mechanism.gate?.coefficients[ref.sourceId] ?? null;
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

function numericResponseParameter(law: NodeResponseLaw | undefined, parameter: NodeResponseParameter): number | null {
  if (!law) return null;
  const source = law.kind === "two_part" ? law.amount : law;
  const value = (source as unknown as Record<string, unknown>)[parameter];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function numericLegacyResponseParameter(mechanism: NodeMechanism, parameter: NodeResponseParameter): number | null {
  if (mechanism.noise.kind === "normal" && parameter === "sd") return mechanism.noise.sd;
  if (mechanism.noise.kind === "gamma" && parameter === "shape") return mechanism.noise.shape;
  if (mechanism.noise.kind === "gamma" && parameter === "multiplierScale") return mechanism.noise.scale;
  return null;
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
    case "node_response": {
      const law = mechanism.response;
      if (!law) {
        if (mechanism.noise.kind === "normal" && ref.parameter === "sd") nodes[ref.nodeId] = { ...mechanism, noise: { ...mechanism.noise, sd: value } };
        else if (mechanism.noise.kind === "gamma" && ref.parameter === "shape") nodes[ref.nodeId] = { ...mechanism, noise: { ...mechanism.noise, shape: value } };
        else if (mechanism.noise.kind === "gamma" && ref.parameter === "multiplierScale") nodes[ref.nodeId] = { ...mechanism, noise: { ...mechanism.noise, scale: value } };
        return;
      }
      nodes[ref.nodeId] = { ...mechanism, response: law.kind === "two_part"
        ? { ...law, amount: { ...law.amount, [ref.parameter]: value } as typeof law.amount }
        : { ...law, [ref.parameter]: value } as NodeResponseLaw };
      return;
    }
    case "gate_intercept":
      if (mechanism.response?.kind === "two_part") nodes[ref.nodeId] = { ...mechanism, response: { ...mechanism.response, gate: { ...mechanism.response.gate, intercept: value } } };
      else if (mechanism.gate) nodes[ref.nodeId] = { ...mechanism, gate: { ...mechanism.gate, intercept: value } };
      return;
    case "gate_coefficient":
      if (mechanism.response?.kind === "two_part") {
        nodes[ref.nodeId] = {
          ...mechanism,
          response: { ...mechanism.response, gate: { ...mechanism.response.gate, coefficients: { ...mechanism.response.gate.coefficients, [ref.sourceId]: value } } }
        };
      } else if (mechanism.gate) nodes[ref.nodeId] = { ...mechanism, gate: { ...mechanism.gate, coefficients: { ...mechanism.gate.coefficients, [ref.sourceId]: value } } };
      return;
    case "interaction_coefficient":
      nodes[ref.nodeId] = {
        ...mechanism,
        interactions: mechanism.interactions.map((interaction) =>
          interaction.id === ref.interactionId ? { ...interaction, coefficient: value } : interaction)
      };
  }
}
