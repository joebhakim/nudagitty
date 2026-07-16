import { sampleDistribution } from "../distributions";
import type { EdgeMechanism, NodeDistribution, VariableModel } from "../types";
import {
  clamp01,
  coerceVariableValue,
  edgeContribution,
  gateProbability,
  interactionContribution,
  sampleRootValue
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
  | "root"
  | "structural";

export interface NodeProviderContext {
  nodeId: string;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  variable: VariableModel;
}

export type DynamicIntervention = (context: NodeProviderContext) => number | null | undefined;
export type RootValueProvider = (context: NodeProviderContext) => number | null | undefined;

export interface ProposedDraw {
  /** A root value, or a raw noise value when `stage === "noise"`. */
  value: number;
  logWeight: number;
  guided: boolean;
  possible: boolean;
}

export interface ProposalContext {
  stage: "root" | "noise";
  node: PreparedNode;
  distribution: NodeDistribution;
  /** Structural predictor before noise; zero for a root proposal. */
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
    return { value: coerceVariableValue(provided, node.variable), source: "root_provider" };
  }
  return null;
}

/**
 * Canonical scalar node evaluator.
 *
 * It owns source precedence, root/replay/structural evaluation, predictor construction,
 * response realization, and optional contribution tracing. Sampling policies may adapt
 * the root/noise draw, but do not get a second structural evaluator.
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
  if (node.source === "root") {
    const proposal = options.proposal?.({
      stage: "root",
      node,
      distribution: node.mechanism.distribution,
      shift: 0,
      sampleIndex: options.sampleIndex,
      values,
      rng: options.rng
    }) ?? null;
    const value = proposal
      ? proposal.value
      : sampleRootValue(node.mechanism.distribution, node.variable, options.rng, forceDraw);
    return {
      value,
      source: "root",
      predictor: null,
      noise: null,
      proposal
    };
  }

  const regularContributions: number[] = [];
  let probabilityOfNoPriorEvent = 1;
  const tracedContributions = options.traceContributions ? [] as EvaluatedEdgeContribution[] : undefined;
  const parentMechanisms = Object.create(null) as Record<string, EdgeMechanism>;
  let predictor = node.mechanism.intercept;
  for (const preparedEdge of node.activeIncoming) {
    const sourceId = preparedEdge.edge.source;
    const contribution = edgeContribution(values[sourceId] ?? 0, preparedEdge.mechanism);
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
  const shift = predictor + interaction;
  const proposal = options.proposal?.({
    stage: "noise",
    node,
    distribution: node.mechanism.noise,
    shift,
    sampleIndex: options.sampleIndex,
    values,
    rng: options.rng
  }) ?? null;
  const noise = proposal?.value ?? sampleDistribution(node.mechanism.noise, options.rng);
  // Preserve both legacy arithmetic groupings exactly: ordinary execution used
  // `predictor + (interaction + noise)`, while a guided-noise proposal returned
  // `(predictor + interaction) + noise`.
  predictor = proposal ? shift + noise : predictor + (interaction + noise);
  const gateProb = node.variable.valueType === "semicontinuous"
    ? gateProbability(node.mechanism, values as Record<string, number>, parentMechanisms)
    : 1;
  const realized = realizePreparedResponse(
    node.response,
    predictor,
    regularContributions,
    probabilityOfNoPriorEvent,
    node.mechanism.intercept + interaction + noise,
    options.rng,
    forceDraw,
    gateProb,
    noise
  );
  return {
    value: realized,
    source: "structural",
    predictor,
    noise,
    proposal,
    ...(tracedContributions ? { contributions: tracedContributions } : {})
  };
}
