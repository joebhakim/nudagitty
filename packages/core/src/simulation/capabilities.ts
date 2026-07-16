import type { NodeDistribution, SimulationSelectionCondition } from "../types";
import type { PreparedNode } from "./prepare";

export type SimulationBackend =
  | "optimized_forward"
  | "linear_gaussian_joint"
  | "analytic_conditioning"
  | "linear_gaussian_importance";

export interface CapabilityDeclineReason {
  backend: SimulationBackend;
  code: string;
  message: string;
  nodeId?: string;
  conditionId?: string;
}

export type CapabilityDecision =
  | { available: true; reasons: [] }
  | { available: false; reasons: CapabilityDeclineReason[] };

export type CapabilityResult<T> =
  | { ok: true; value: T }
  | { ok: false; reasons: CapabilityDeclineReason[] };

export interface PreparedDgpCapabilities {
  optimizedForward: CapabilityDecision;
  linearGaussianJoint: CapabilityDecision;
  analyticConditioning: CapabilityDecision;
  linearGaussianImportance: CapabilityDecision;
}

interface CapabilityFacts {
  nodes: PreparedNode[];
  order: string[];
  activeCopulaBlockCount: number;
  conditions: Array<[string, SimulationSelectionCondition]>;
  overrides: Readonly<Record<string, number>>;
}

export function derivePreparedDgpCapabilities(facts: CapabilityFacts): PreparedDgpCapabilities {
  const optimizedForward = optimizedForwardDecision(facts.nodes);
  const linearGaussianJoint = linearGaussianJointDecision(facts);
  return {
    optimizedForward,
    linearGaussianJoint,
    analyticConditioning: analyticConditioningDecision(facts, linearGaussianJoint),
    linearGaussianImportance: linearGaussianImportanceDecision(facts, linearGaussianJoint)
  };
}

export function capabilitySuccess<T>(value: T): CapabilityResult<T> {
  return { ok: true, value };
}

export function capabilityFailure<T>(reasons: CapabilityDeclineReason[]): CapabilityResult<T> {
  return { ok: false, reasons };
}

export function capabilityReason(
  backend: SimulationBackend,
  code: string,
  message: string,
  context: { nodeId?: string; conditionId?: string } = {}
): CapabilityDeclineReason {
  return { backend, code, message, ...context };
}

export function firstCapabilityReason(decision: CapabilityDecision | CapabilityResult<unknown>): string | null {
  if ("available" in decision) return decision.available ? null : decision.reasons[0]?.message ?? null;
  return decision.ok ? null : decision.reasons[0]?.message ?? null;
}

function optimizedForwardDecision(nodes: PreparedNode[]): CapabilityDecision {
  const backend: SimulationBackend = "optimized_forward";
  const reasons: CapabilityDeclineReason[] = [];
  for (const node of nodes) {
    if (node.variable.valueType === "distributional") {
      reasons.push(capabilityReason(backend, "distributional_node", `Node ${node.id} has a distribution-valued response.`, { nodeId: node.id }));
    }
    if (node.variable.valueType === "semicontinuous") {
      reasons.push(capabilityReason(backend, "semicontinuous_node", `Node ${node.id} uses a two-part response and gate.`, { nodeId: node.id }));
    }
    if (node.mechanism.combiner === "noisy_or") {
      reasons.push(capabilityReason(backend, "noisy_or", `Node ${node.id} uses the noisy-or combiner.`, { nodeId: node.id }));
    }
    if (node.mechanism.combiner === "copula_marginal") {
      reasons.push(capabilityReason(backend, "copula_marginal", `Node ${node.id} uses a copula marginal transform.`, { nodeId: node.id }));
    }
  }
  return decision(reasons);
}

function linearGaussianJointDecision(facts: CapabilityFacts): CapabilityDecision {
  const backend: SimulationBackend = "linear_gaussian_joint";
  const reasons: CapabilityDeclineReason[] = [];
  if (facts.activeCopulaBlockCount > 0) {
    reasons.push(capabilityReason(backend, "dependent_roots", "Active copula blocks make the root joint dependent."));
  }
  if (facts.nodes.length !== facts.order.length) {
    reasons.push(capabilityReason(backend, "incomplete_order", "The requested execution order contains an unknown node."));
  }

  const indexById = new Map(facts.order.map((id, index) => [id, index]));
  const binaryLatents = new Set<string>();
  for (const node of facts.nodes) {
    const { id, variable, mechanism } = node;
    const isRoot = node.source === "root";
    if (mechanism.combiner === "copula_marginal") {
      reasons.push(capabilityReason(backend, "copula_marginal", `Node ${id} uses a nonlinear copula marginal transform.`, { nodeId: id }));
      continue;
    }

    const continuous = variable.valueType === "continuous" || variable.valueType === "distributional";
    const binaryLatent = continuous ? null : binaryLatentKind(node);
    if (!continuous && !binaryLatent) {
      reasons.push(capabilityReason(backend, "unsupported_response", `Node ${id} is not a linear-Gaussian or supported latent-binary response.`, { nodeId: id }));
      continue;
    }
    if (node.incoming.some((edge) => binaryLatents.has(edge.edge.source))) {
      reasons.push(capabilityReason(backend, "binary_parent", `Node ${id} has a latent-binary structural parent.`, { nodeId: id }));
      continue;
    }

    if (Object.hasOwn(facts.overrides, id)) continue;

    if (node.source === "empirical") {
      reasons.push(capabilityReason(backend, "empirical_source", `Node ${id} is supplied by an empirical source block.`, { nodeId: id }));
      continue;
    }

    if (isRoot) {
      if (!binaryLatent && !linearGaussianDistributionMoments(mechanism.distribution)) {
        reasons.push(capabilityReason(backend, "root_distribution", `Root ${id} is not constant or Gaussian.`, { nodeId: id }));
        continue;
      }
      if (binaryLatent) binaryLatents.add(id);
      continue;
    }

    if (mechanism.interactions.length > 0) {
      reasons.push(capabilityReason(backend, "interaction", `Node ${id} has a nonlinear interaction.`, { nodeId: id }));
      continue;
    }
    if (!binaryLatent && mechanism.combiner !== "additive") {
      reasons.push(capabilityReason(backend, "nonlinear_combiner", `Node ${id} does not use an additive response.`, { nodeId: id }));
      continue;
    }
    if (!linearGaussianDistributionMoments(mechanism.noise)) {
      reasons.push(capabilityReason(backend, "noise_distribution", `Node ${id} does not have constant or Gaussian noise.`, { nodeId: id }));
      continue;
    }

    let edgesSupported = true;
    for (const edge of node.activeIncoming) {
      const parentIndex = indexById.get(edge.edge.source);
      if (parentIndex === undefined || parentIndex >= node.index) {
        reasons.push(capabilityReason(backend, "parent_order", `Node ${id} has a parent outside its earlier execution prefix.`, { nodeId: id }));
        edgesSupported = false;
      } else if (edge.mechanism.kind !== "linear") {
        reasons.push(capabilityReason(backend, "nonlinear_edge", `Node ${id} has a non-linear edge from ${edge.edge.source}.`, { nodeId: id }));
        edgesSupported = false;
      }
    }
    if (edgesSupported && binaryLatent) binaryLatents.add(id);
  }
  return decision(reasons);
}

function analyticConditioningDecision(facts: CapabilityFacts, joint: CapabilityDecision): CapabilityDecision {
  const backend: SimulationBackend = "analytic_conditioning";
  if (!joint.available) return decision(joint.reasons.map((item) => ({ ...item, backend })));
  const reasons = conditionShapeReasons(backend, facts, false);
  return decision(reasons);
}

function linearGaussianImportanceDecision(facts: CapabilityFacts, joint: CapabilityDecision): CapabilityDecision {
  const backend: SimulationBackend = "linear_gaussian_importance";
  if (!joint.available) return decision(joint.reasons.map((item) => ({ ...item, backend })));
  return decision(conditionShapeReasons(backend, facts, true));
}

function conditionShapeReasons(
  backend: "analytic_conditioning" | "linear_gaussian_importance",
  facts: CapabilityFacts,
  importance: boolean
): CapabilityDeclineReason[] {
  const reasons: CapabilityDeclineReason[] = [];
  const conditions = facts.conditions;
  const maximum = importance ? 1 : 2;
  if (conditions.length === 0) {
    reasons.push(capabilityReason(backend, "no_conditions", "No active conditioning filter was supplied."));
    return reasons;
  }
  if (conditions.length > maximum) {
    reasons.push(capabilityReason(backend, "condition_count", `${importance ? "Linear-Gaussian importance" : "Analytic conditioning"} supports at most ${maximum} active condition${maximum === 1 ? "" : "s"}.`));
  }
  if (conditions.length === 2 && conditions[0]?.[0] === conditions[1]?.[0]) {
    reasons.push(capabilityReason(backend, "duplicate_condition", "The two analytic conditions target the same node."));
  }
  for (const [id, condition] of conditions) {
    if (!facts.nodes.some((node) => node.id === id)) {
      reasons.push(capabilityReason(backend, "unknown_condition_node", `Condition target ${id} is not in the prepared model.`, { conditionId: id }));
    }
    if (condition.operator === "one_of") {
      reasons.push(capabilityReason(backend, "discrete_set", `Condition ${id} uses a discrete one-of set.`, { conditionId: id }));
    }
    if (condition.valueRef || condition.upperRef) {
      reasons.push(capabilityReason(backend, "variable_bound", `Condition ${id} has a row-dependent bound.`, { conditionId: id }));
    }
    if (importance && condition.sampling === "rejection") {
      reasons.push(capabilityReason(backend, "rejection_requested", `Condition ${id} explicitly requests rejection sampling.`, { conditionId: id }));
    }
    const node = facts.nodes.find((candidate) => candidate.id === id);
    if (!importance && node?.variable.valueType === "binary") {
      const direction = translateBinaryCondition(condition);
      if (direction === "trivial") {
        reasons.push(capabilityReason(backend, "trivial_binary_condition", `Condition ${id} accepts both binary levels.`, { conditionId: id }));
      } else if (direction === "impossible") {
        reasons.push(capabilityReason(backend, "impossible_binary_condition", `Condition ${id} accepts neither binary level.`, { conditionId: id }));
      }
    }
  }
  return reasons;
}

function binaryLatentKind(node: PreparedNode): "probit" | "logit_approximation" | null {
  if (node.variable.valueType !== "binary" || node.mechanism.interactions.length > 0) return null;
  if (node.source === "root") return node.mechanism.distribution.kind === "bernoulli" ? "probit" : null;
  return node.mechanism.combiner === "bernoulli_logit" || node.mechanism.combiner === "bounded_logistic"
    ? "logit_approximation"
    : null;
}

function linearGaussianDistributionMoments(distribution: NodeDistribution): { mean: number; variance: number } | null {
  if (distribution.kind === "constant") return { mean: distribution.value, variance: 0 };
  if (distribution.kind === "normal") return { mean: distribution.mean, variance: distribution.sd * distribution.sd };
  return null;
}

function translateBinaryCondition(condition: SimulationSelectionCondition): "high" | "low" | "trivial" | "impossible" {
  const include0 = matchesBinaryValue(0, condition);
  const include1 = matchesBinaryValue(1, condition);
  if (include0 && include1) return "trivial";
  if (include1) return "high";
  if (include0) return "low";
  return "impossible";
}

function matchesBinaryValue(value: 0 | 1, condition: SimulationSelectionCondition): boolean {
  if (condition.operator === "one_of") return (condition.values ?? [condition.value]).some((candidate) => Math.abs(value - candidate) <= 1e-9);
  if (condition.operator === "at_least") return value >= condition.value;
  if (condition.operator === "at_most") return value <= condition.value;
  const upper = condition.upper ?? condition.value;
  return value >= condition.value && value <= upper;
}

function decision(reasons: CapabilityDeclineReason[]): CapabilityDecision {
  return reasons.length === 0 ? { available: true, reasons: [] } : { available: false, reasons };
}
