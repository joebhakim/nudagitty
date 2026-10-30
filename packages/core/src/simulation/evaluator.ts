import type { EdgeMechanism, NodeDistribution } from "./types";
import type { VariableModel } from "../graph/types";
import {
  clamp01,
  coerceVariableValue,
  gateProbabilityForGate,
  interactionContribution
} from "./interpreter";
import type { PreparedNode } from "./prepare";
import { realizePreparedResponse } from "./response";
import type { StructuralContribution } from "./response";

export type RealizationPolicy = "representative" | "stochastic";

export type EvaluatedValueSource =
  | "dynamic_intervention"
  | "hard_override"
  | "root_provider"
  | "empirical"
  | "equation";

export interface NodeProviderContext {
  nodeId: string;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  variable: VariableModel;
}

export type DynamicIntervention = (context: NodeProviderContext) => number | null | undefined;
export type RootValueProvider = (context: NodeProviderContext) => number | null | undefined;

export interface ProposedDraw {
  /** An innovation draw for a response law that has an additive innovation form. */
  value: number;
  logWeight: number;
  guided: boolean;
  possible: boolean;
}

export interface ProposalContext {
  stage: "response";
  node: PreparedNode;
  distribution: NodeDistribution;
  /** The response law's location/predictor. */
  shift: number;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  rng: () => number;
}

export type NodeProposal = (context: ProposalContext) => ProposedDraw | null;

export interface NodeEvaluationOptions {
  realization: RealizationPolicy;
  sampleIndex: number;
  rng: () => number;
  overrides: Readonly<Record<string, number>>;
  intervention?: DynamicIntervention;
  rootProvider?: RootValueProvider;
  proposal?: NodeProposal;
  traceContributions?: boolean;
}

export interface EvaluatedEdgeContribution extends StructuralContribution {
  edgeId: string;
  sourceId: string;
}

export interface NodeEvaluationResult {
  value: number;
  source: EvaluatedValueSource;
  predictor: number | null;
  noise: number | null;
  proposal: ProposedDraw | null;
  contributions?: EvaluatedEdgeContribution[];
}

export interface ExternalNodeValue {
  value: number;
  source: "dynamic_intervention" | "hard_override" | "root_provider";
}

type ValueSourceNode = Pick<PreparedNode, "id" | "variable">;

/** The one definition of value-source precedence used by scalar and optimized execution. */
export function resolveExternalNodeValue(
  node: ValueSourceNode,
  values: Readonly<Record<string, number>>,
  options: Pick<NodeEvaluationOptions, "sampleIndex" | "overrides" | "intervention" | "rootProvider">
): ExternalNodeValue | null {
  const context: NodeProviderContext = {
    nodeId: node.id,
    sampleIndex: options.sampleIndex,
    values,
    variable: node.variable
  };
  const intervened = options.intervention?.(context);
  if (intervened !== null && intervened !== undefined) {
    return { value: coerceVariableValue(intervened, node.variable), source: "dynamic_intervention" };
  }
  if (Object.hasOwn(options.overrides, node.id)) {
    return {
      value: coerceVariableValue(options.overrides[node.id] ?? 0, node.variable),
      source: "hard_override"
    };
  }
  const provided = options.rootProvider?.(context);
  if (provided !== null && provided !== undefined) {
    return { value: Number.isFinite(provided) ? coerceVariableValue(provided, node.variable) : Number.NaN, source: "root_provider" };
  }
  return null;
}

/**
 * Canonical scalar node evaluator.
 *
 * It owns source precedence, replay/equation evaluation, predictor construction,
 * response realization, and optional contribution tracing. Sampling policies may adapt
 * an eligible response draw, but do not get a second equation evaluator.
 */
export function evaluatePreparedNode(
  node: PreparedNode,
  values: Readonly<Record<string, number>>,
  options: NodeEvaluationOptions
): NodeEvaluationResult {
  const external = resolveExternalNodeValue(node, values, options);
  if (external) {
    return {
      value: external.value,
      source: external.source === "root_provider" && node.source === "empirical"
        ? "empirical"
        : external.source,
      predictor: null,
      noise: null,
      proposal: null
    };
  }

  if (node.source === "empirical") {
    throw new Error(`Prepared empirical node ${node.id} has no value from its empirical source block.`);
  }

  const forceDraw = options.realization === "stochastic";
  const regularContributions: number[] = [];
  let probabilityOfNoPriorEvent = 1;
  const tracedContributions = options.traceContributions ? [] as EvaluatedEdgeContribution[] : undefined;
  const parentMechanisms = Object.create(null) as Record<string, EdgeMechanism>;
  let predictor = node.response.intercept;
  for (const preparedEdge of node.activeIncoming) {
    const sourceId = preparedEdge.edge.source;
    const contribution = preparedEdge.contribute(values[sourceId] ?? 0);
    const absorbing = preparedEdge.mechanism.kind === "absorbing";
    parentMechanisms[sourceId] = preparedEdge.mechanism;
    tracedContributions?.push({ edgeId: preparedEdge.edge.id, sourceId, value: contribution, absorbing });
    if (absorbing) probabilityOfNoPriorEvent *= 1 - clamp01(contribution);
    else {
      regularContributions.push(contribution);
      predictor += contribution;
    }
  }

  const interaction = interactionContribution(values as Record<string, number>, node.mechanism);
  predictor += interaction;
  const innovationDistribution = responseInnovationDistribution(node.response.law);
  const proposal = innovationDistribution ? options.proposal?.({
    stage: "response",
    node,
    distribution: innovationDistribution,
    shift: predictor,
    sampleIndex: options.sampleIndex,
    values,
    rng: options.rng
  }) ?? null : null;
  const gateProb = node.response.law.kind === "two_part"
    ? gateProbabilityForGate(node.response.law.gate, values as Record<string, number>, parentMechanisms)
    : 1;
  const realized = realizePreparedResponse(
    node.response,
    predictor,
    regularContributions,
    probabilityOfNoPriorEvent,
    node.response.intercept + interaction,
    options.rng,
    forceDraw,
    gateProb,
    0
  );
  return {
    value: proposal ? coerceVariableValue(predictor + proposal.value, node.variable) : realized,
    source: "equation",
    predictor,
    noise: null,
    proposal,
    ...(tracedContributions ? { contributions: tracedContributions } : {})
  };
}

function responseInnovationDistribution(law: PreparedNode["response"]["law"]): NodeDistribution | null {
  if (law.kind === "deterministic") return { kind: "constant", value: 0 };
  if (law.kind === "normal") return { kind: "normal", mean: 0, sd: law.sd };
  return null;
}
