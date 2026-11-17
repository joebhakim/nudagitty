import type { PreparedCopulaBlock } from "../stats/copula/vine";
import { drawCopulaBlockSample } from "../stats/copula/vine";
import { createSeededRandomSource } from "../stats/distributions";
import { choleskyDecomposition } from "../stats/linalg";
import type { GraphModel, VariableModel } from "../graph/types";
import type { NodeDistribution, SimulatedEmpiricalDistribution, SimulationConditioningSummary, SimulationSelectionCondition, SimulationSpec } from "./types";
import type { LinearGaussianJoint } from "./analytic";
import { buildPreparedLinearGaussianJointResult } from "./analytic";
import type { CapabilityResult } from "./capabilities";
import { capabilityFailure, capabilityReason, capabilitySuccess } from "./capabilities";
import { compilePreparedModelResult, runPreparedCompiledForward } from "./compiled";
import {
  computeEffectiveSampleSize,
  formatSelectionCondition,
  matchesSelectionConditions,
  normalizedWeights,
  requestedInferenceMode,
  selectionBounds,
  selectionConditionUsesRef,
  shouldUseImportanceSampling
} from "./conditioning";
import { VARIANCE_EPSILON } from "./constants";
import { composeRootProviders, createEmpiricalValueProvider } from "./empiricalSources";
import type { NodeProposal, ProposedDraw, RootValueProvider } from "./evaluator";
import { evaluatePreparedNode } from "./evaluator";
import { clampProbability, inverseStandardNormalCdf, standardNormalCdf } from "./math";
import type { PreparedDgp } from "./prepare";
import { prepareLegacyDgp } from "./prepare";

export interface EmpiricalSimulation {
  byNode: Record<string, SimulatedEmpiricalDistribution>;
  conditioning: SimulationConditioningSummary;
}

// Coupled root-block draws are expensive (per-sample vine h-inverse) but dose-INDEPENDENT: the
// effect stack re-simulates the oracle do()-grid ~13× with the same seed, redrawing the identical
// confounder block each time. Cache the transformed samples by (seed, sampleCount, block spec,
// marginals). On a hit we still pull the SAME d×N uniforms from the shared rng so the forward pass
// stays byte-identical (results unchanged — the golden net's block examples guard this).
const blockDrawCache = new Map<string, Record<string, number[]>>();
function drawBlockSamplesCached(
  preparedBlocks: PreparedCopulaBlock[],
  sampleCount: number,
  spec: SimulationSpec,
  preparedDgp: PreparedDgp,
  rng: () => number
): Record<string, number[]> {
  const marginals = preparedBlocks.flatMap((pb) => pb.block.nodes.map((id) => preparedDgp.nodeById.get(id)!.mechanism.distribution));
  const key = `${spec.seed || 1}:${sampleCount}:${JSON.stringify(preparedBlocks.map((pb) => pb.block))}:${JSON.stringify(marginals)}`;
  const hit = blockDrawCache.get(key);
  if (hit) {
    // Replay the exact uniform consumption (d per block per sample) to keep the shared stream in lockstep.
    const uniforms = sampleCount * preparedBlocks.reduce((acc, pb) => acc + pb.block.nodes.length, 0);
    for (let i = 0; i < uniforms; i += 1) rng();
    return hit;
  }
  const blockSamples: Record<string, number[]> = {};
  for (const pb of preparedBlocks) for (const id of pb.block.nodes) blockSamples[id] = new Array<number>(sampleCount).fill(0);
  for (let s = 0; s < sampleCount; s += 1) {
    for (const pb of preparedBlocks) { const draw = drawCopulaBlockSample(pb, rng); for (const id in draw) blockSamples[id]![s] = draw[id]!; }
  }
  if (blockDrawCache.size > 64) blockDrawCache.clear();
  blockDrawCache.set(key, blockSamples);
  return blockSamples;
}

export function simulateEmpiricalDistributions(
  graph: GraphModel,
  spec: SimulationSpec,
  order: string[]
): EmpiricalSimulation {
  return simulatePreparedEmpiricalDistributions(prepareLegacyDgp(graph, spec, order, { retainDisabledParentShape: true }));
}

/** Internal prepared-plan entry point; deliberately omitted from the package barrel. */
export function simulatePreparedEmpiricalDistributions(
  prepared: PreparedDgp,
  externalProvider?: RootValueProvider,
  finiteInputRows = false
): EmpiricalSimulation {
  const { spec } = prepared;
  const sampleCount = prepared.sampleCount;
  const samples: Record<string, number[]> = Object.fromEntries(prepared.order.map((id) => [id, []]));
  const logWeights: number[] = [];
  const rng = createSeededRandomSource((spec.seed || 1) ^ 0x9E3779B9);
  const conditions = prepared.selectionConditions;
  // Copula blocks couple root-covariate marginals via a moderated mixture vine. Their dependent roots rule
  // out linear-Gaussian importance sampling; unconditioned compiled execution receives them through the
  // explicit root-provider seam, while conditioned execution supplies the same provider to the scalar loop.
  // The roots-only rule now lives in ONE place (copulaActivation.ts) — it used to be inline here and
  // ABSENT from runSimulation, which is how the analytic path came to be computed from independent roots.
  const blocks = prepared.activeCopulaBlocks;
  const preparedBlocks = prepared.preparedCopulaBlocks;
  const linearGaussianImportance = externalProvider
    ? null
    : simulatePreparedLinearGaussianImportanceResult(prepared, sampleCount, rng);
  if (linearGaussianImportance?.ok) return linearGaussianImportance.value;
  // Fast path: unconditioned forward sampling (no rejection/importance) via the compiled loop.
  // Copula blocks ride the same fast path — draw the coupled values up front and supply them independently
  // of dynamic interventions, instead of forcing the provider through an intervention callback.
  if (conditions.length === 0) {
    const compiled = compilePreparedModelResult(prepared);
    if (compiled.ok) {
      let blockProvider: ((context: { nodeId: string; sampleIndex: number }) => number | undefined) | undefined;
      if (blocks.length > 0) {
        const blockSamples = drawBlockSamplesCached(preparedBlocks, sampleCount, spec, prepared, rng);
        blockProvider = ({ nodeId, sampleIndex }) => Object.hasOwn(blockSamples, nodeId)
          ? (blockSamples[nodeId]?.[sampleIndex] ?? 0)
          : undefined;
      }
      const rootProvider = composeRootProviders(externalProvider, blockProvider);
      const { samples } = runPreparedCompiledForward(compiled.value, spec, rng, sampleCount, { rootProvider });
      const logWeights = new Array<number>(sampleCount).fill(0);
      const weights = normalizedWeights(logWeights);
      return {
        byNode: Object.fromEntries(prepared.order.map((id) => [id, empiricalDistribution(samples[id] ?? [], weights)])),
        conditioning: {
          totalSamples: sampleCount,
          acceptedSamples: sampleCount,
          activeConditions: [],
          analytic: null,
          empiricalMethod: "forward",
          requestedInference: requestedInferenceMode([]),
          primaryMethod: "forward",
          effectiveSampleSize: weights.length > 0 ? computeEffectiveSampleSize(weights) : null
        }
      };
    }
  }
  const finiteRows = finiteInputRows;
  const maxAttempts = conditions.length > 0 && !finiteRows ? sampleCount * 20 : sampleCount;
  const empiricalProvider = createEmpiricalValueProvider(prepared.empiricalBlocks, rng);
  let attempts = 0;
  let accepted = 0;
  let guidedSampleCount = 0;
  while (attempts < maxAttempts && accepted < sampleCount) {
    attempts += 1;
    const values: Record<string, number> = {};
    // Draw the coupled block values for this attempt up front; the canonical evaluator reads them from its
    // root provider after dynamic and hard interventions have had precedence.
    const blockDraw: Record<string, number> = {};
    for (const pb of preparedBlocks) Object.assign(blockDraw, drawCopulaBlockSample(pb, rng));
    const rootProvider = composeRootProviders(externalProvider, composeRootProviders(
      ({ nodeId }) => Object.hasOwn(blockDraw, nodeId) ? blockDraw[nodeId] : undefined,
      empiricalProvider
    ));
    let logWeight = 0;
    let possible = true;
    let guidedThisSample = false;
    for (const preparedNode of prepared.nodes) {
      if (!possible) break;
      const { id } = preparedNode;
      const condition = conditions.find(([conditionId]) => conditionId === id)?.[1] ?? null;
      const proposal = condition && shouldUseImportanceSampling(condition)
        ? importanceProposal(condition)
        : undefined;
      const evaluated = evaluatePreparedNode(preparedNode, values, {
        realization: "stochastic",
        sampleIndex: attempts - 1,
        rng,
        overrides: spec.overrides,
        rootProvider,
        proposal
      });
      values[id] = evaluated.value;
      if (evaluated.proposal) {
        if (!evaluated.proposal.possible) possible = false;
        logWeight += evaluated.proposal.logWeight;
        guidedThisSample = guidedThisSample || evaluated.proposal.guided;
      }
    }
    if (!possible) continue;
    if (!matchesSelectionConditions(values, conditions)) continue;
    accepted += 1;
    if (guidedThisSample) guidedSampleCount += 1;
    logWeights.push(logWeight);
    for (const id of prepared.order) samples[id]?.push(values[id] ?? 0);
  }
  const weights = normalizedWeights(logWeights);
  const method = conditions.length === 0 ? "forward" : guidedSampleCount > 0 ? "importance" : "rejection";
  const sampleEss = weights.length > 0 ? computeEffectiveSampleSize(weights) : null;
  return {
    byNode: Object.fromEntries(Object.entries(samples).map(([id, values]) => [id, empiricalDistribution(values, weights)])),
    conditioning: {
      totalSamples: attempts,
      acceptedSamples: accepted,
      activeConditions: conditions.map(([id, condition]) => formatSelectionCondition(id, condition)),
      analytic: null,
      empiricalMethod: method,
      requestedInference: requestedInferenceMode(conditions),
      primaryMethod: method,
      effectiveSampleSize: sampleEss
    }
  };
}

/** Internal specialized-backend result with an explicit decline reason. */
export function simulatePreparedLinearGaussianImportanceResult(
  prepared: PreparedDgp,
  sampleCount: number,
  rng: () => number
): CapabilityResult<EmpiricalSimulation> {
  if (!prepared.capabilities.linearGaussianImportance.available) {
    return capabilityFailure(prepared.capabilities.linearGaussianImportance.reasons);
  }
  const simulation = simulateLinearGaussianConditionedEmpiricalValue(
    prepared,
    prepared.selectionConditions,
    sampleCount,
    rng
  );
  return simulation
    ? capabilitySuccess(simulation)
    : capabilityFailure([
      capabilityReason(
        "linear_gaussian_importance",
        "numerical_proposal_failed",
        "The linear-Gaussian importance proposal was singular or had negligible conditioning mass."
      )
    ]);
}

function simulateLinearGaussianConditionedEmpiricalValue(
  prepared: PreparedDgp,
  conditions: Array<[string, SimulationSelectionCondition]>,
  sampleCount: number,
  rng: () => number
): EmpiricalSimulation | null {
  if (conditions.length !== 1) return null;
  const [conditionId, condition] = conditions[0] ?? [];
  if (!conditionId || !condition || condition.sampling === "rejection") return null;
  if (condition.operator === "one_of") return null;
  // Variable-bound conditions cannot use linear-Gaussian importance sampling;
  // the bound is not a fixed scalar so the truncation density is undefined.
  if (selectionConditionUsesRef(condition)) return null;
  const jointResult = buildPreparedLinearGaussianJointResult(prepared);
  if (!jointResult.ok) return null;
  const joint = jointResult.value;
  const conditionIndex = joint.ids.indexOf(conditionId);
  if (conditionIndex < 0) return null;
  const conditionMean = joint.mean[conditionIndex] ?? 0;
  const conditionVariance = joint.covariance[conditionIndex]?.[conditionIndex] ?? 0;
  if (conditionVariance <= VARIANCE_EPSILON) return null;
  const conditionSd = Math.sqrt(conditionVariance);
  const firstConditionSample = sampleNormalWithinBounds(conditionMean, conditionSd, ...selectionBounds(condition), rng);
  if (!firstConditionSample) return null;

  const slopes = joint.ids.map((_, index) => (joint.covariance[index]?.[conditionIndex] ?? 0) / conditionVariance);
  const residualCovariance = conditionalResidualCovariance(joint, conditionIndex, conditionVariance);
  const factor = choleskyDecomposition(residualCovariance);
  if (!factor) return null;

  const samples: Record<string, number[]> = Object.fromEntries(prepared.order.map((id) => [id, []]));
  const logWeights: number[] = [];
  const logWeight = Math.log(firstConditionSample.probability);
  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const conditionSample = sampleIndex === 0
      ? firstConditionSample
      : sampleNormalWithinBounds(conditionMean, conditionSd, ...selectionBounds(condition), rng);
    if (!conditionSample) return null;
    const residual = sampleResidual(factor, rng);
    for (let index = 0; index < joint.ids.length; index += 1) {
      const id = joint.ids[index];
      if (!id) continue;
      const mean = (joint.mean[index] ?? 0) + (slopes[index] ?? 0) * (conditionSample.value - conditionMean);
      const value = index === conditionIndex ? conditionSample.value : mean + (residual[index] ?? 0);
      samples[id]?.push(value);
    }
    logWeights.push(logWeight);
  }
  const weights = normalizedWeights(logWeights);
  return {
    byNode: Object.fromEntries(Object.entries(samples).map(([id, values]) => [id, empiricalDistribution(values, weights)])),
    conditioning: {
      totalSamples: sampleCount,
      acceptedSamples: sampleCount,
      activeConditions: conditions.map(([id, item]) => formatSelectionCondition(id, item)),
      analytic: null,
      empiricalMethod: "importance",
      requestedInference: requestedInferenceMode(conditions),
      primaryMethod: "importance",
      effectiveSampleSize: computeEffectiveSampleSize(weights)
    }
  };
}

function conditionalResidualCovariance(joint: LinearGaussianJoint, conditionIndex: number, conditionVariance: number): number[][] {
  return joint.covariance.map((row, rowIndex) => row.map((covariance, columnIndex) => {
    if (rowIndex === conditionIndex || columnIndex === conditionIndex) return 0;
    const rowCovariance = joint.covariance[rowIndex]?.[conditionIndex] ?? 0;
    const columnCovariance = joint.covariance[columnIndex]?.[conditionIndex] ?? 0;
    return covariance - (rowCovariance * columnCovariance / conditionVariance);
  }));
}

function sampleResidual(factor: number[][], rng: () => number): number[] {
  const z = factor.map(() => inverseStandardNormalCdf(rng()));
  return factor.map((row) => row.reduce((sum, coefficient, index) => sum + coefficient * (z[index] ?? 0), 0));
}

function importanceProposal(condition: SimulationSelectionCondition): NodeProposal {
  return ({ stage, node, distribution, shift, rng }) => {
    if (!isImportanceSamplingValueType(node.variable)) return null;
    if (stage !== "response") return null;
    return guidedDistributionSample(distribution, condition, shift, rng);
  };
}

function guidedDistributionSample(distribution: NodeDistribution, condition: SimulationSelectionCondition, shift: number, rng: () => number): ProposedDraw | null {
  const [lower, upper] = selectionBounds(condition);
  const shiftedLower = lower - shift;
  const shiftedUpper = upper - shift;
  if (distribution.kind === "normal") {
    const sampled = sampleNormalWithinBounds(distribution.mean, distribution.sd, shiftedLower, shiftedUpper, rng);
    if (!sampled) return { value: distribution.mean, logWeight: Number.NEGATIVE_INFINITY, guided: true, possible: false };
    return {
      value: sampled.value,
      logWeight: Math.log(sampled.probability),
      guided: true,
      possible: true
    };
  }
  if (distribution.kind === "constant") {
    const possible = distribution.value >= shiftedLower && distribution.value <= shiftedUpper;
    return {
      value: distribution.value,
      logWeight: 0,
      guided: false,
      possible
    };
  }
  return null;
}

function sampleNormalWithinBounds(mean: number, sd: number, lower: number, upper: number, rng: () => number): { value: number; probability: number } | null {
  const cleanSd = Math.max(sd, Number.EPSILON);
  const lowerZ = (lower - mean) / cleanSd;
  const upperZ = (upper - mean) / cleanSd;
  const lowerCdf = Number.isFinite(lowerZ) ? standardNormalCdf(lowerZ) : 0;
  const upperCdf = Number.isFinite(upperZ) ? standardNormalCdf(upperZ) : 1;
  const probability = Math.max(0, upperCdf - lowerCdf);
  if (probability <= VARIANCE_EPSILON) return null;
  const probabilityPoint = clampProbability(lowerCdf + rng() * probability);
  const rawValue = mean + cleanSd * inverseStandardNormalCdf(probabilityPoint);
  const value = Math.min(upper, Math.max(lower, rawValue));
  return { value, probability };
}

function isImportanceSamplingValueType(variable: VariableModel): boolean {
  return variable.valueType === "continuous" || variable.valueType === "distributional";
}

export function emptyEmpiricalDistribution(): SimulatedEmpiricalDistribution {
  return { samples: [], weights: [], mean: null, variance: null, min: null, max: null, effectiveSampleSize: null };
}

export function empiricalDistribution(samples: number[], weights: number[] = []): SimulatedEmpiricalDistribution {
  const entries = samples.flatMap((value, i) => Number.isFinite(value) ? [{ value, weight: weights[i] ?? 1 }] : []);
  const finite = entries.map(e => e.value), finiteWeights = entries.map(e => e.weight);
  if (finite.length === 0) return { ...emptyEmpiricalDistribution(), samples, weights: samples.map((_, i) => weights[i] ?? 1) };
  const weightSum = finiteWeights.reduce((sum, weight) => sum + weight, 0);
  const normalized = weightSum > 0 ? finiteWeights.map((weight) => weight / weightSum) : finite.map(() => 1 / finite.length);
  const mean = finite.reduce((sum, value, index) => sum + value * (normalized[index] ?? 0), 0);
  const variance = finite.reduce((sum, value, index) => sum + (normalized[index] ?? 0) * (value - mean) * (value - mean), 0);
  return {
    samples,
    weights: samples.map((_, i) => weights[i] ?? 1),
    mean,
    variance,
    min: Math.min(...finite),
    max: Math.max(...finite),
    effectiveSampleSize: computeEffectiveSampleSize(finiteWeights)
  };
}
