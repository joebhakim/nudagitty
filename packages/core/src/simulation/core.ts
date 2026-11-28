import { currentRowPlan } from "./rowSources";
import { copulaInertReason, labelOf } from "../model/sources/copulaPolicy";
import type { ModelDocument, ScenarioSpec } from "../model/types";
import type { InferenceRunArtifact } from "../probabilistic/types";
import type { ResolutionExecution } from "../resolution/resolvedDgp";
import { resolveDgp } from "../resolution/resolveDgp";
import { drawCopulaBlockSample } from "../stats/copula/vine";
import { createSeededRandomSource } from "../stats/distributions";
import type { GraphModel, VariableModel } from "../graph/types";
import type { NodeDistribution, SimulatedAnalyticDistribution, SimulatedNodeState, SimulationConditioningSummary, SimulationResult, SimulationSpec } from "./types";
import { buildPreparedLinearGaussianJointResult, conditionPreparedLinearGaussianJointResult } from "./analytic";
import { firstCapabilityReason } from "./capabilities";
import { compilePreparedModelResult, runCompiledForward } from "./compiled";
import {
  computeEffectiveSampleSize,
  emptyConditioningSummary,
  primaryConditioningMethod,
  requestedInferenceMode,
  shouldApplyAnalyticInference
} from "./conditioning";
import { empiricalDistribution, emptyEmpiricalDistribution, simulatePreparedEmpiricalDistributions } from "./empirical";
import { composeRootProviders, createEmpiricalValueProvider } from "./empiricalSources";
import type { RootValueProvider } from "./evaluator";
import { evaluatePreparedNode } from "./evaluator";
import { runPreparedInterpretedForward } from "./forward";
import type { PreparedDgp, PreparedNode } from "./prepare";
import { bindExecutionScenario, prepareDgp, prepareLegacyDgp } from "./prepare";
import { createScenarioValueProvider } from "./scenarioSources";

export interface SimulationInterventionContext {
  nodeId: string;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  variable: VariableModel;
}

export type SimulationIntervention = (context: SimulationInterventionContext) => number | null | undefined;

export function runSimulation(graph: GraphModel, spec: SimulationSpec, previous?: SimulationResult): SimulationResult {
  return runPreparedSimulation(prepareLegacyDgp(graph, spec), spec, previous);
}

/** Resolved execution entry point. Resolution errors are surfaced without blocking graph-only analysis. */
export function runResolvedSimulation(
  resolution: ResolutionExecution,
  scenario: ScenarioSpec,
  previous?: SimulationResult,
  externalProvider?: RootValueProvider,
  finiteInputRows = false,
  sampleCount?: number
): SimulationResult {
  if (!resolution.ok) {
    return unavailableSimulationResult(scenario.seed, [
      "Simulation disabled because the DGP is unresolved.",
      ...resolution.diagnostics.map((item) => item.message)
    ]);
  }
  const prepared = bindExecutionScenario(prepareDgp(resolution.dgp), scenario);
  if (sampleCount !== undefined) prepared.sampleCount = sampleCount;
  return runPreparedSimulation(prepared, prepared.spec, previous, externalProvider, finiteInputRows);
}

/** Canonical document entry point, including graph-native factor sources and fitted-run bindings. */
export function runGraphDocumentSimulation(
  document: ModelDocument,
  artifacts: Readonly<Record<string, InferenceRunArtifact>> = {},
  previous?: SimulationResult
): SimulationResult {
  const rowPlan = currentRowPlan(document);
  if (rowPlan.issue) return unavailableSimulationResult(document.scenario.seed, [rowPlan.issue]);
  const rows = rowPlan.rows ?? document.scenario.generatedRows;
  const executable = rows && rows > 0
    ? {
        ...document,
        scenario: {
          ...document.scenario,
          nodeViews: Object.fromEntries(document.graph.nodes.map(node => [
            node.id,
            { ...node.variable.simulation, ...document.scenario.nodeViews[node.id], sampleSize: Math.max(1, Math.trunc(rows)) }
          ]))
        }
      }
    : document;
  const scenarioProvider = createScenarioValueProvider(executable, artifacts);
  if (scenarioProvider.blocked) {
    return unavailableSimulationResult(document.scenario.seed, [
      "Simulation disabled because an active scenario value source is unavailable.",
      ...scenarioProvider.diagnostics
    ]);
  }
  const result = runResolvedSimulation(resolveDgp(executable).execution, executable.scenario, previous, scenarioProvider.provider, Boolean(rowPlan.rows), rows);
  result.diagnostics.push(...scenarioProvider.diagnostics);
  return result;
}

function runPreparedSimulation(
  prepared: PreparedDgp,
  spec: SimulationSpec,
  previous?: SimulationResult,
  externalProvider?: RootValueProvider,
  finiteInputRows = false
): SimulationResult {
  const { activeGraph, order } = prepared;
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
  const rootProvider = composeRootProviders(externalProvider, composeRootProviders(
    ({ nodeId }) => Object.hasOwn(blockDraw, nodeId) ? blockDraw[nodeId] : undefined,
    createEmpiricalValueProvider(prepared.empiricalBlocks, rng, "representative")
  ));

  for (const preparedNode of prepared.nodes) {
    const { id, mechanism, variable } = preparedNode;
    const evaluated = evaluatePreparedNode(preparedNode, values, {
      realization: "representative",
      sampleIndex: 0,
      rng,
      overrides: spec.overrides,
      rootProvider,
      traceContributions: true
    });
    for (const contribution of evaluated.contributions ?? []) contributions[contribution.edgeId] = contribution.value;

    const analytic = evaluated.source === "hard_override"
      ? analyticConstant(evaluated.value, "hard do intervention")
      : evaluated.source === "root_provider" || evaluated.source === "empirical"
        ? null
        : analyticForEquationNode(preparedNode, analyticByNode);
    const authored = evaluated.source === "equation";
    values[id] = authored && variable.valueType === "distributional"
      ? distributionProjection(analytic, evaluated.value)
      : evaluated.value;
    analyticByNode.set(id, analytic);
  }
  const selectionConditions = prepared.selectionConditions;
  const requestedInference = requestedInferenceMode(selectionConditions);
  const jointResult = buildPreparedLinearGaussianJointResult(prepared);
  const analyticResult = jointResult.ok
    ? conditionPreparedLinearGaussianJointResult(prepared, jointResult.value)
    : jointResult;
  const candidateAnalyticConditioning = !externalProvider && analyticResult.ok ? analyticResult.value : null;
  // …and a block that is authored but INERT (a member gained a parent) must say so. It used to be dropped in
  // silence while the canvas kept drawing the cloud and the τ sliders kept moving.
  for (const status of prepared.inertCopulaBlocks) diagnostics.push(copulaInertReason(status, labelOf(activeGraph)));
  const analyticConditioning = shouldApplyAnalyticInference(requestedInference) ? candidateAnalyticConditioning : null;
  const empirical = simulatePreparedEmpiricalDistributions(prepared, externalProvider, finiteInputRows);
  if (empirical.conditioning.activeConditions.length > 0 && empirical.conditioning.acceptedSamples === 0) {
    diagnostics.push("No empirical samples matched the active conditioning filters.");
  }
  if (selectionConditions.some(([, condition]) => condition.sampling === "importance") && empirical.conditioning.empiricalMethod === "rejection") {
    const reason = firstCapabilityReason(prepared.capabilities.linearGaussianImportance);
    diagnostics.push(`Importance sampling is not available for the active conditioning filters${reason ? `: ${reason.replace(/\.$/, "")}` : ""}; using rejection sampling.`);
  }
  if (selectionConditions.some(([, condition]) => condition.sampling === "analytic") && !candidateAnalyticConditioning) {
    const reason = analyticResult.ok ? null : analyticResult.reasons[0]?.message ?? null;
    diagnostics.push(`Analytic inference is not available for the active conditioning filters${reason ? `: ${reason.replace(/\.$/, "")}` : ""}; using empirical inference.`);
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

function unavailableSimulationResult(seed: number, diagnostics: string[], previous?: SimulationResult): SimulationResult {
  return {
    seed,
    values: previous?.values ?? {},
    nodeStates: previous?.nodeStates ?? {},
    contributions: {},
    changedNodes: [],
    diagnostics,
    conditioning: previous?.conditioning ?? emptyConditioningSummary()
  };
}

export function runIntervenedEmpiricalSimulation(graph: GraphModel, spec: SimulationSpec, intervention: SimulationIntervention): SimulationResult {
  const prepared = prepareLegacyDgp(graph, spec);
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

  const compiled = compilePreparedModelResult(prepared);
  if (compiled.ok) {
    const result = runCompiledForward(compiled.value, spec, rng, sampleCount, intervention);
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

function analyticForEquationNode(
  preparedNode: PreparedNode,
  analyticByNode: Map<string, SimulatedAnalyticDistribution | null>
): SimulatedAnalyticDistribution | null {
  const { mechanism, response } = preparedNode;
  if (mechanism.interactions.length > 0) return null;
  if (response.law.kind !== "deterministic" && response.law.kind !== "normal") return null;
  let mean = response.intercept;
  let variance = response.law.kind === "normal" ? response.law.sd * response.law.sd : 0;
  let exactNormal = true;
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
