import { createSeededRandomSource, sampleDistribution } from "../distributions";
import { copulaInertReason, labelOf } from "../copulaActivation";
import { drawCopulaBlockSample } from "../copulaVine";
import type {
  EdgeMechanism,
  GraphModel,
  NodeDistribution,
  NodeMechanism,
  SimulatedAnalyticDistribution,
  SimulatedNodeState,
  SimulationConditioningSummary,
  SimulationResult,
  SimulationSpec,
  VariableModel
} from "../types";
import { buildPreparedLinearGaussianJoint, conditionLinearGaussianJoint } from "./analytic";
import { compilePreparedModel, runCompiledForward } from "./compiled";
import {
  computeEffectiveSampleSize,
  emptyConditioningSummary,
  primaryConditioningMethod,
  requestedInferenceMode,
  shouldApplyAnalyticInference
} from "./conditioning";
import { empiricalDistribution, emptyEmpiricalDistribution, simulatePreparedEmpiricalDistributions } from "./empirical";
import { runPreparedInterpretedForward } from "./forward";
import type { StructuralContribution } from "./interpreter";
import { coerceVariableValue, edgeContribution, finalizeNodeValue, gateProbability, interactionContribution, plasmodePassthroughMechanism, sampleRootValue } from "./interpreter";
import { prepareDgp } from "./prepare";
import type { PreparedNode } from "./prepare";

export interface SimulationInterventionContext {
  nodeId: string;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  variable: VariableModel;
}

export type SimulationIntervention = (context: SimulationInterventionContext) => number | null | undefined;

export function runSimulation(graph: GraphModel, spec: SimulationSpec, previous?: SimulationResult): SimulationResult {
  const prepared = prepareDgp(graph, spec);
  const { activeGraph, order } = prepared;
  const diagnostics = [...prepared.diagnostics];
  if (!prepared.valid) {
    return {
      seed: spec.seed,
      values: previous?.values ?? {},
      nodeStates: previous?.nodeStates ?? {},
      contributions: {},
      changedNodes: [],
      diagnostics,
      conditioning: previous?.conditioning ?? emptyConditioningSummary()
    };
  }
  const rng = createSeededRandomSource(spec.seed || 1);
  const values: Record<string, number> = {};
  const analyticByNode = new Map<string, SimulatedAnalyticDistribution | null>();
  const contributions: Record<string, number> = {};

  // THE SINGLE DRAW IS NOW COUPLED. It never was: runSimulation contained no reference to copulaBlocks, so
  // the scalar on each node chip was drawn INDEPENDENTLY from its marginal while the histogram beside it —
  // from simulateEmpiricalDistributions — was coupled. The chip and its own plot disagreed about the joint.
  // (This costs no golden churn: the empirical distributions run on their own rng stream.)
  const blockDraw: Record<string, number> = {};
  if (prepared.preparedCopulaBlocks.length > 0) {
    for (const preparedBlock of prepared.preparedCopulaBlocks) Object.assign(blockDraw, drawCopulaBlockSample(preparedBlock, rng));
  }

  for (const preparedNode of prepared.nodes) {
    const { id, mechanism, variable } = preparedNode;
    if (Object.hasOwn(spec.overrides, id)) {
      const value = coerceVariableValue(spec.overrides[id] ?? 0, variable);
      values[id] = value;
      analyticByNode.set(id, analyticConstant(value, "hard do intervention"));
      continue;
    }
    // A COUPLED MEMBER takes its value from the block, not from its parents. Its only parent is the joint
    // source, and that edge is STRUCTURE (so d-separation sees the latent common cause) — it generates
    // nothing. Exactly the shape of a plasmode node, which IS its data cell.
    if (Object.hasOwn(blockDraw, id)) {
      const value = coerceVariableValue(blockDraw[id] ?? 0, variable);
      values[id] = value;
      analyticByNode.set(id, null);   // NORTA through a vine is not a linear-Gaussian marginal
      continue;
    }
    if (preparedNode.source === "root") {
      const analytic = analyticDistribution(mechanism.distribution, "root distribution");
      const value = sampleRootValue(mechanism.distribution, variable, rng);
      values[id] = variable.valueType === "distributional" ? distributionProjection(analytic, value) : value;
      analyticByNode.set(id, analytic);
      continue;
    }
    let value = mechanism.intercept;
    const nodeContributions: StructuralContribution[] = [];
    let lookupContribution: number | null = null;
    const parentMechanisms: Record<string, EdgeMechanism> = {};   // the gate needs each parent's basis
    for (const preparedEdge of preparedNode.activeIncoming) {
      const parent = preparedEdge.edge.source;
      const edgeMechanism = preparedEdge.mechanism;
      parentMechanisms[parent] = edgeMechanism;
      const contribution = edgeContribution(values[parent] ?? 0, edgeMechanism);
      contributions[preparedEdge.edge.id] = contribution;
      const absorbing = edgeMechanism.kind === "absorbing";
      nodeContributions.push({ value: contribution, absorbing });
      if (edgeMechanism.kind === "table_lookup") lookupContribution = contribution;
      if (!absorbing) value += contribution;
    }
    // Plasmode: a node read from data (a table_lookup edge, no interactions) IS the cell value — ignore the
    // other structural edges (the causal DAG for adjustment, not a regenerating model) AND the node's own
    // intercept/noise/combiner (a stale fitted marginal must not be added on top). Matches compiled.
    const rawLookup = preparedNode.rawLookup;
    const mech = rawLookup ? plasmodePassthroughMechanism(mechanism) : mechanism;
    if (rawLookup) value = lookupContribution!;
    const interaction = interactionContribution(values, mech);
    const noise = sampleDistribution(mech.noise, rng);
    value += interaction + noise;
    const analytic = analyticForStructuralNode(preparedNode, mech, analyticByNode);
    const gateProb = variable.valueType === "semicontinuous" ? gateProbability(mech, values, parentMechanisms) : 1;
    const finalized = finalizeNodeValue(value, mech, variable, nodeContributions, mech.intercept + interaction + noise, rng, false, gateProb, noise, rawLookup);
    values[id] = variable.valueType === "distributional" ? distributionProjection(analytic, finalized) : finalized;
    analyticByNode.set(id, analytic);
  }
  const selectionConditions = prepared.selectionConditions;
  const requestedInference = requestedInferenceMode(selectionConditions);
  // A COPULA BLOCK MAKES THE LINEAR-GAUSSIAN JOINT A LIE. buildLinearGaussianJoint assumes independent roots
  // — that is what makes it closed-form — and it does not know copulaBlocks exist. For an all-Gaussian,
  // all-linear model with a block it therefore SUCCEEDS, and produces a joint in which the coupled roots are
  // independent. With a selection condition active, primaryConditioningMethod would then pick "analytic" and
  // report a conditioning computed from a joint the engine is not simulating. Confidently wrong, via a path
  // that did not know the copula was there. `simulateEmpiricalDistributions` guarded its own importance path
  // on exactly this and runSimulation never did.
  const coupled = prepared.activeCopulaBlocks.length > 0;
  const joint = coupled ? null : buildPreparedLinearGaussianJoint(prepared);
  const candidateAnalyticConditioning = joint ? conditionLinearGaussianJoint(joint, selectionConditions) : null;
  // …and a block that is authored but INERT (a member gained a parent) must say so. It used to be dropped in
  // silence while the canvas kept drawing the cloud and the τ sliders kept moving.
  for (const status of prepared.inertCopulaBlocks) diagnostics.push(copulaInertReason(status, labelOf(activeGraph)));
  const analyticConditioning = shouldApplyAnalyticInference(requestedInference) ? candidateAnalyticConditioning : null;
  const empirical = simulatePreparedEmpiricalDistributions(prepared);
  if (empirical.conditioning.activeConditions.length > 0 && empirical.conditioning.acceptedSamples === 0) {
    diagnostics.push("No empirical samples matched the active conditioning filters.");
  }
  if (selectionConditions.some(([, condition]) => condition.sampling === "importance") && empirical.conditioning.empiricalMethod === "rejection") {
    diagnostics.push("Importance sampling is not available for the active conditioning filters; using rejection sampling.");
  }
  if (selectionConditions.some(([, condition]) => condition.sampling === "analytic") && !candidateAnalyticConditioning) {
    diagnostics.push("Analytic inference is not available for the active conditioning filters; using empirical inference.");
  }
  const primaryMethod = primaryConditioningMethod(requestedInference, candidateAnalyticConditioning, empirical.conditioning.empiricalMethod, selectionConditions.length > 0);
  const conditioning: SimulationConditioningSummary = {
    ...empirical.conditioning,
    analytic: candidateAnalyticConditioning?.note ?? null,
    requestedInference,
    primaryMethod
  };
  const nodeStates: Record<string, SimulatedNodeState> = {};
  for (const preparedNode of prepared.nodes) {
    const { id, variable } = preparedNode;
    const value = values[id] ?? 0;
    const analytic = selectionConditions.length > 0
      ? analyticConditioning?.nodeAnalytics.get(id) ?? null
      : analyticByNode.get(id) ?? null;
    nodeStates[id] = {
      kind: variable.valueType === "distributional" ? "distribution" : "scalar",
      value,
      observed: value,
      analytic,
      empirical: empirical.byNode[id] ?? emptyEmpiricalDistribution()
    };
  }
  const changedNodes = Object.keys(values).filter((id) => previous ? Math.abs((previous.values[id] ?? Number.NaN) - (values[id] ?? Number.NaN)) > 1e-9 : true);
  return { seed: spec.seed, values, nodeStates, contributions, changedNodes, diagnostics, conditioning };
}

export function runIntervenedEmpiricalSimulation(graph: GraphModel, spec: SimulationSpec, intervention: SimulationIntervention): SimulationResult {
  const prepared = prepareDgp(graph, spec);
  const { order } = prepared;
  const diagnostics = [...prepared.diagnostics];
  if (!prepared.valid) {
    return {
      seed: spec.seed,
      values: {},
      nodeStates: {},
      contributions: {},
      changedNodes: [],
      diagnostics,
      conditioning: emptyConditioningSummary()
    };
  }

  const sampleCount = prepared.sampleCount;
  const rng = createSeededRandomSource((spec.seed || 1) ^ 0x45d9f3b);
  let samples: Record<string, number[]>;
  let lastValues: Record<string, number>;

  const compiled = compilePreparedModel(prepared);
  if (compiled) {
    const result = runCompiledForward(compiled, spec, rng, sampleCount, intervention);
    samples = result.samples;
    lastValues = result.lastValues;
  } else {
    const result = runPreparedInterpretedForward(prepared, rng, sampleCount, intervention);
    samples = result.samples;
    lastValues = result.lastValues;
  }

  const weights = Array.from({ length: sampleCount }, () => 1);
  const nodeStates: Record<string, SimulatedNodeState> = {};
  for (const preparedNode of prepared.nodes) {
    const { id, variable } = preparedNode;
    const empirical = empiricalDistribution(samples[id] ?? [], weights);
    const value = empirical.mean ?? lastValues[id] ?? 0;
    nodeStates[id] = {
      kind: variable.valueType === "distributional" ? "distribution" : "scalar",
      value,
      observed: value,
      analytic: null,
      empirical
    };
  }

  return {
    seed: spec.seed,
    values: lastValues,
    nodeStates,
    contributions: {},
    changedNodes: order,
    diagnostics,
    conditioning: {
      totalSamples: sampleCount,
      acceptedSamples: sampleCount,
      activeConditions: [],
      analytic: null,
      empiricalMethod: "forward",
      requestedInference: "auto",
      primaryMethod: "forward",
      effectiveSampleSize: computeEffectiveSampleSize(weights)
    }
  };
}

function analyticForStructuralNode(
  preparedNode: PreparedNode,
  mechanism: NodeMechanism,
  analyticByNode: Map<string, SimulatedAnalyticDistribution | null>
): SimulatedAnalyticDistribution | null {
  if (mechanism.combiner !== "additive" || mechanism.interactions.length > 0) return null;
  const noiseMoments = distributionMoments(mechanism.noise);
  if (!noiseMoments) return null;
  if (!Number.isFinite(noiseMoments.mean) || !Number.isFinite(noiseMoments.variance)) return null;
  let mean = mechanism.intercept + noiseMoments.mean;
  let variance = noiseMoments.variance;
  let exactNormal = isNormalLike(mechanism.noise);
  for (const preparedEdge of preparedNode.activeIncoming) {
    const parent = preparedEdge.edge.source;
    const edgeMechanism = preparedEdge.mechanism;
    if (edgeMechanism.kind !== "linear") return null;
    const parentAnalytic = analyticByNode.get(parent);
    if (!parentAnalytic || parentAnalytic.mean === null || parentAnalytic.variance === null) return null;
    if (!Number.isFinite(parentAnalytic.mean) || !Number.isFinite(parentAnalytic.variance)) return null;
    mean += edgeMechanism.coefficient * parentAnalytic.mean;
    variance += edgeMechanism.coefficient * edgeMechanism.coefficient * parentAnalytic.variance;
    exactNormal = exactNormal && isNormalLike(parentAnalytic.distribution);
  }
  if (!Number.isFinite(mean) || !Number.isFinite(variance)) return null;
  const cleanVariance = Math.max(0, variance);
  const distribution: NodeDistribution = cleanVariance <= 1e-12 ? { kind: "constant", value: mean } : { kind: "normal", mean, sd: Math.sqrt(cleanVariance) };
  return {
    distribution,
    mean,
    variance: cleanVariance,
    note: exactNormal ? "linear Gaussian SEM" : "moment-matched normal approximation"
  };
}

function analyticDistribution(distribution: NodeDistribution, note: string): SimulatedAnalyticDistribution {
  const moments = distributionMoments(distribution);
  return {
    distribution,
    mean: moments?.mean ?? null,
    variance: moments?.variance ?? null,
    note
  };
}

function analyticConstant(value: number, note: string): SimulatedAnalyticDistribution {
  return {
    distribution: { kind: "constant", value },
    mean: value,
    variance: 0,
    note
  };
}

function distributionProjection(analytic: SimulatedAnalyticDistribution | null, fallback: number): number {
  if (analytic?.mean !== null && analytic?.mean !== undefined && Number.isFinite(analytic.mean)) return analytic.mean;
  return Number.isFinite(fallback) ? fallback : 0;
}

function distributionMoments(distribution: NodeDistribution): { mean: number; variance: number } | null {
  if (distribution.kind === "constant") return { mean: distribution.value, variance: 0 };
  if (distribution.kind === "normal") return { mean: distribution.mean, variance: distribution.sd * distribution.sd };
  if (distribution.kind === "lognormal") {
    const variance = (Math.exp(distribution.sdLog * distribution.sdLog) - 1) * Math.exp((2 * distribution.meanLog) + (distribution.sdLog * distribution.sdLog));
    return { mean: Math.exp(distribution.meanLog + (distribution.sdLog * distribution.sdLog / 2)), variance };
  }
  if (distribution.kind === "uniform") {
    const span = distribution.max - distribution.min;
    return { mean: (distribution.min + distribution.max) / 2, variance: (span * span) / 12 };
  }
  if (distribution.kind === "bernoulli") return { mean: distribution.p, variance: distribution.p * (1 - distribution.p) };
  if (distribution.kind === "poisson") return { mean: distribution.lambda, variance: distribution.lambda };
  if (distribution.kind === "beta") {
    const total = distribution.alpha + distribution.beta;
    return {
      mean: distribution.alpha / total,
      variance: (distribution.alpha * distribution.beta) / (total * total * (total + 1))
    };
  }
  if (distribution.kind === "laplace") return { mean: distribution.mean, variance: 2 * distribution.scale * distribution.scale };
  if (distribution.kind === "student_t") {
    if (distribution.df <= 1) return null;
    return {
      mean: distribution.mean,
      variance: distribution.df > 2 ? (distribution.scale * distribution.scale * distribution.df) / (distribution.df - 2) : Number.POSITIVE_INFINITY
    };
  }
  if (distribution.kind === "gamma") return { mean: distribution.shape * distribution.scale, variance: distribution.shape * distribution.scale * distribution.scale };
  if (distribution.kind === "exponential") return { mean: 1 / distribution.rate, variance: 1 / (distribution.rate * distribution.rate) };
  return null;
}

function isNormalLike(distribution: NodeDistribution): boolean {
  return distribution.kind === "normal" || distribution.kind === "constant";
}

export function downstreamNodes(graph: GraphModel, nodeIds: string[]): string[] {
  const seen = new Set<string>();
  const stack = [...nodeIds];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id) continue;
    for (const edge of graph.edges) {
      if (edge.kind !== "directed" || edge.source !== id || seen.has(edge.target)) continue;
      seen.add(edge.target);
      stack.push(edge.target);
    }
  }
  return [...seen];
}
