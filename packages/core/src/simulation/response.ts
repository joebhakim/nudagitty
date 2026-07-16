import { sampleDistribution } from "../distributions";
import { marginalQuantile } from "../marginalQuantile";
import type {
  NodeCombinerKind,
  NodeDistribution,
  NodeMechanism,
  VariableModel
} from "../types";
import { sigmoid } from "../stats/links";
import { clamp01, coerceBinary } from "../stats/util";
import { standardNormalCdf } from "./math";

export interface StructuralContribution {
  value: number;
  absorbing: boolean;
}

export type ResponseOperatorKind =
  | "scalar"
  | "binary"
  | "count"
  | "ordinal"
  | "categorical"
  | "semicontinuous";

/**
 * Backend-neutral response semantics prepared once per node.
 *
 * This deliberately contains data, not JavaScript closures or storage choices. The
 * scalar evaluator and optimized lowering consume the same descriptor.
 */
export interface PreparedResponseOperator {
  kind: ResponseOperatorKind;
  combiner: NodeCombinerKind;
  distribution: NodeDistribution;
  simulationMode: VariableModel["simulation"]["mode"];
  thresholds: number[];
  levels: number;
  intercept: number;
  passthrough: boolean;
}

export function prepareResponseOperator(
  variable: VariableModel,
  mechanism: NodeMechanism,
  passthrough: boolean
): PreparedResponseOperator {
  const kind: ResponseOperatorKind = variable.valueType === "binary"
    ? "binary"
    : variable.valueType === "count"
      ? "count"
      : variable.valueType === "ordinal"
        ? "ordinal"
        : variable.valueType === "categorical"
          ? "categorical"
          : variable.valueType === "semicontinuous"
            ? "semicontinuous"
            : "scalar";
  const levels = variable.valueType === "ordinal" || variable.valueType === "categorical"
    ? Math.max(2, Math.floor(variable.responseFamily.levels) || 2)
    : 0;
  return {
    kind,
    combiner: mechanism.combiner,
    distribution: mechanism.distribution,
    simulationMode: variable.simulation.mode,
    thresholds: variable.valueType === "ordinal"
      ? ordinalThresholds(variable.responseFamily.levels, variable.responseFamily.thresholds)
      : [],
    levels,
    intercept: mechanism.intercept,
    passthrough
  };
}

/** The single response-family realization switch used by every forward backend. */
export function realizePreparedResponse(
  operator: PreparedResponseOperator,
  value: number,
  regularContributions: readonly number[],
  probabilityOfNoPriorEvent: number,
  leakTerm: number,
  rng: () => number,
  forceDraw: boolean,
  gateProbability: number,
  noise: number
): number {
  if (operator.combiner === "copula_marginal") {
    return marginalQuantile(operator.distribution)(standardNormalCdf(value));
  }
  // Binary replay remains on its historical Bernoulli branch so it consumes the
  // same uniform draw. Other replay families are already realized data cells.
  if (operator.passthrough && operator.kind !== "binary") return value;

  if (operator.kind === "count") {
    const lambda = Math.max(0, applyResponseCombiner(value, operator.combiner, regularContributions, leakTerm));
    if (!forceDraw && operator.simulationMode === "expected_value") return lambda;
    return sampleDistribution({ kind: "poisson", lambda }, rng);
  }

  if (operator.kind === "ordinal") {
    const thresholds = operator.thresholds;
    if (!forceDraw && operator.simulationMode === "expected_value") {
      let previous = 0;
      let expected = 0;
      for (let level = 0; level <= thresholds.length; level += 1) {
        const cdf = level < thresholds.length ? sigmoid((thresholds[level] ?? 0) - value) : 1;
        expected += level * (cdf - previous);
        previous = cdf;
      }
      return expected;
    }
    const u = rng();
    for (let level = 0; level < thresholds.length; level += 1) {
      if (u <= sigmoid((thresholds[level] ?? 0) - value)) return level;
    }
    return thresholds.length;
  }

  if (operator.kind === "categorical") {
    const levels = operator.levels;
    const center = (levels - 1) / 2;
    const scale = Math.max(1, center);
    const exponents: number[] = [];
    let maximum = -Infinity;
    for (let level = 0; level < levels; level += 1) {
      const utility = value * ((level - center) / scale);
      if (utility > maximum) maximum = utility;
      exponents.push(utility);
    }
    let total = 0;
    for (let level = 0; level < levels; level += 1) {
      exponents[level] = Math.exp(exponents[level]! - maximum);
      total += exponents[level]!;
    }
    if (!forceDraw && operator.simulationMode === "expected_value") {
      let best = 0;
      for (let level = 1; level < levels; level += 1) {
        if (exponents[level]! > exponents[best]!) best = level;
      }
      return best;
    }
    const u = rng();
    let cumulative = 0;
    for (let level = 0; level < levels; level += 1) {
      cumulative += exponents[level]! / total;
      if (u <= cumulative) return level;
    }
    return levels - 1;
  }

  if (operator.kind === "semicontinuous") {
    if (operator.passthrough) return value;
    if (operator.combiner !== "positive_softplus") {
      const amount = safeExp(value);
      if (!forceDraw && operator.simulationMode === "expected_value") return gateProbability * amount;
      return rng() < gateProbability ? amount : 0;
    }
    const eta = value - noise;
    const mean = softplusMean(eta, operator.intercept);
    if (!forceDraw && operator.simulationMode === "expected_value") return gateProbability * mean;
    return rng() < gateProbability ? mean * (noise > 0 ? noise : 1) : 0;
  }

  if (operator.kind === "binary") {
    const laterRisk = rawBinaryProbability(value, operator.combiner, regularContributions, leakTerm);
    const probability = (1 - probabilityOfNoPriorEvent) + probabilityOfNoPriorEvent * laterRisk;
    if (!forceDraw && operator.simulationMode === "expected_value") return probability;
    return sampleDistribution({ kind: "bernoulli", p: probability }, rng);
  }

  return applyResponseCombiner(value, operator.combiner, regularContributions, leakTerm);
}

export function applyResponseCombiner(
  value: number,
  combiner: NodeCombinerKind,
  contributions: readonly number[] = [],
  leakTerm = 0
): number {
  if (combiner === "bounded_logistic" || combiner === "bernoulli_logit") return sigmoid(value);
  if (combiner === "positive_softplus") return softplus(value);
  if (combiner === "poisson_log" || combiner === "gamma_log") return safeExp(value);
  if (combiner === "noisy_or") return noisyOr(contributions, leakTerm);
  return value;
}

function rawBinaryProbability(
  value: number,
  combiner: NodeCombinerKind,
  contributions: readonly number[],
  leakTerm: number
): number {
  if (combiner === "bernoulli_logit" || combiner === "bounded_logistic") return sigmoid(value);
  if (combiner === "noisy_or") return noisyOr(contributions, leakTerm);
  return clamp01(applyResponseCombiner(value, combiner, contributions, leakTerm));
}

function noisyOr(contributions: readonly number[], leakTerm: number): number {
  let probabilityOfNoActivation = 1 - clamp01(leakTerm);
  for (const contribution of contributions) probabilityOfNoActivation *= 1 - clamp01(contribution);
  return 1 - probabilityOfNoActivation;
}

export function ordinalThresholds(levels: number, provided: number[]): number[] {
  const count = Math.max(2, Math.floor(levels) || 2);
  if (provided.length === count - 1) return provided;
  return Array.from({ length: count - 1 }, (_, level) => Math.log((level + 1) / (count - level - 1)));
}

export function softplusMean(eta: number, intercept: number): number {
  const scale = Math.max(1, 0.02 * Math.abs(intercept));
  const z = eta / scale;
  if (z > 30) return eta;
  return scale * Math.log1p(Math.exp(Math.max(-30, z)));
}

export function softplus(value: number): number {
  if (value > 30) return value;
  if (value < -30) return Math.exp(value);
  return Math.log1p(Math.exp(value));
}

export function safeExp(value: number): number {
  return Math.exp(Math.max(-30, Math.min(30, value)));
}

export function coerceVariableValue(value: number, variable: VariableModel): number {
  switch (variable.valueType) {
    case "binary":
      return coerceBinary(value);
    case "count":
      return Math.max(0, Math.round(value));
    case "ordinal":
    case "categorical": {
      const levels = variable.responseFamily?.levels;
      const top = typeof levels === "number" && levels > 0 ? levels - 1 : Number.POSITIVE_INFINITY;
      return Math.min(top, Math.max(0, Math.round(value)));
    }
    default:
      return value;
  }
}
