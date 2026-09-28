import { marginalQuantile } from "../stats/copula/marginals";
import { sampleDistribution } from "../stats/distributions";
import { sigmoid } from "../stats/links";
import { clamp01, coerceBinary } from "../stats/util";
import type { NodeCombinerKind, NodeDistribution, NodeMechanism, NodeResponseLaw } from "./types";
import type { VariableModel } from "../graph/types";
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
  law: NodeResponseLaw;
}

export function prepareResponseOperator(
  variable: VariableModel,
  mechanism: NodeMechanism,
  passthrough: boolean,
  options: { legacyRoot?: boolean } = {}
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
  const legacy = options.legacyRoot
    ? responseLawFromDistribution(mechanism.distribution, variable)
    : mechanism.response ? null : responseLawFromLegacyEquation(mechanism, variable);
  return {
    kind,
    combiner: mechanism.combiner,
    distribution: mechanism.distribution,
    simulationMode: variable.simulation.mode,
    thresholds: variable.valueType === "ordinal"
      ? ordinalThresholds(variable.responseFamily.levels, variable.responseFamily.thresholds)
      : [],
    levels,
    intercept: legacy?.intercept ?? mechanism.intercept,
    passthrough,
    law: legacy?.law ?? mechanism.response ?? { kind: "deterministic" }
  };
}

function responseLawFromLegacyEquation(mechanism: NodeMechanism, variable: VariableModel): { law: NodeResponseLaw; intercept: number } {
  const intercept = mechanism.intercept;
  if (variable.valueType === "ordinal") {
    return { law: { kind: "ordinal_logit", thresholds: ordinalThresholds(variable.responseFamily.levels, variable.responseFamily.thresholds) }, intercept };
  }
  if (variable.valueType === "categorical") {
    return { law: { kind: "categorical_softmax", baselines: Array.from({ length: Math.max(2, variable.responseFamily.levels) }, () => 0) }, intercept };
  }
  if (variable.valueType === "semicontinuous") {
    const gate = mechanism.gate ?? { intercept: 0, coefficients: {} };
    if (mechanism.combiner === "positive_softplus" && mechanism.noise.kind === "gamma") {
      return { law: { kind: "two_part", gate, amount: { kind: "gamma_softplus", shape: mechanism.noise.shape, multiplierScale: mechanism.noise.scale } }, intercept };
    }
    return { law: { kind: "two_part", gate, amount: { kind: "lognormal", logSd: legacyScale(mechanism.noise) } }, intercept };
  }
  if (mechanism.combiner === "bounded_logistic" && variable.valueType !== "binary") {
    return { law: { kind: "logistic_normal", latentSd: legacyScale(mechanism.noise) }, intercept };
  }
  if (mechanism.combiner === "bernoulli_logit" || mechanism.combiner === "bounded_logistic") {
    return { law: { kind: "bernoulli", probability: "logit" }, intercept };
  }
  if (mechanism.combiner === "noisy_or") return { law: { kind: "bernoulli", probability: "noisy_or" }, intercept };
  if (mechanism.combiner === "poisson_log") return { law: { kind: "poisson" }, intercept };
  if (mechanism.combiner === "gamma_log") return { law: { kind: "lognormal", logSd: legacyScale(mechanism.noise) }, intercept };
  if (mechanism.combiner === "positive_softplus") return { law: { kind: "softplus_normal", latentSd: legacyScale(mechanism.noise) }, intercept };
  if (mechanism.combiner === "copula_marginal") return { law: { kind: "copula_marginal", marginal: mechanism.distribution }, intercept };
  switch (mechanism.noise.kind) {
    case "constant": return { law: { kind: "deterministic" }, intercept: intercept + mechanism.noise.value };
    case "normal": return { law: { kind: "normal", sd: mechanism.noise.sd }, intercept: intercept + mechanism.noise.mean };
    case "student_t": return { law: { kind: "student_t", scale: mechanism.noise.scale, df: mechanism.noise.df }, intercept: intercept + mechanism.noise.mean };
    case "laplace": return { law: { kind: "laplace", scale: mechanism.noise.scale }, intercept: intercept + mechanism.noise.mean };
    case "uniform": return {
      law: { kind: "uniform", halfWidth: Math.max(Number.EPSILON, (mechanism.noise.max - mechanism.noise.min) / 2) },
      intercept: intercept + (mechanism.noise.min + mechanism.noise.max) / 2
    };
    default: return { law: { kind: "deterministic" }, intercept };
  }
}

function legacyScale(distribution: NodeDistribution): number {
  if (distribution.kind === "normal") return distribution.sd;
  if (distribution.kind === "student_t" || distribution.kind === "laplace") return distribution.scale;
  return 0;
}

export function responseLawFromDistribution(
  distribution: NodeDistribution,
  variable: VariableModel
): { law: NodeResponseLaw; intercept: number } {
  const safeLog = (value: number) => Math.log(Math.max(Number.EPSILON, value));
  const logit = (value: number) => {
    const p = Math.min(1 - 1e-12, Math.max(1e-12, value));
    return Math.log(p / (1 - p));
  };
  switch (distribution.kind) {
    case "constant": return { law: { kind: "deterministic" }, intercept: distribution.value };
    case "normal": return { law: { kind: "normal", sd: distribution.sd }, intercept: distribution.mean };
    case "student_t": return { law: { kind: "student_t", scale: distribution.scale, df: distribution.df }, intercept: distribution.mean };
    case "laplace": return { law: { kind: "laplace", scale: distribution.scale }, intercept: distribution.mean };
    case "uniform": return { law: { kind: "uniform", halfWidth: Math.max(Number.EPSILON, (distribution.max - distribution.min) / 2) }, intercept: (distribution.min + distribution.max) / 2 };
    case "lognormal": return { law: { kind: "lognormal", logSd: distribution.sdLog }, intercept: distribution.meanLog };
    case "bernoulli": return { law: { kind: "bernoulli", probability: "logit" }, intercept: logit(distribution.p) };
    case "poisson": return { law: { kind: "poisson" }, intercept: safeLog(distribution.lambda) };
    case "beta": {
      const precision = Math.max(Number.EPSILON, distribution.alpha + distribution.beta);
      return { law: { kind: "beta", precision }, intercept: logit(distribution.alpha / precision) };
    }
    case "gamma": return { law: { kind: "gamma", shape: distribution.shape }, intercept: safeLog(distribution.shape * distribution.scale) };
    case "exponential": return { law: { kind: "exponential" }, intercept: safeLog(1 / Math.max(Number.EPSILON, distribution.rate)) };
    case "categorical": {
      const weights = distribution.weights.length ? distribution.weights : [1, 1, 1];
      if (variable.valueType === "ordinal") {
        const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0) || 1;
        let cumulative = 0;
        return {
          law: {
            kind: "ordinal_logit",
            thresholds: weights.slice(0, -1).map((weight) => {
              cumulative += Math.max(0, weight) / total;
              return logit(cumulative);
            })
          },
          intercept: 0
        };
      }
      const reference = Math.max(Number.EPSILON, weights.at(-1) ?? 1);
      return {
        law: { kind: "categorical_softmax", baselines: weights.map((weight) => safeLog(Math.max(Number.EPSILON, weight) / reference)) },
        intercept: 0
      };
    }
  }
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
  _legacyNoise: number
): number {
  if (operator.passthrough && operator.kind !== "binary") return value;
  const law = operator.law;
  const expected = !forceDraw && operator.simulationMode === "expected_value";
  switch (law.kind) {
    case "deterministic": return value;
    case "normal": return sampleDistribution({ kind: "normal", mean: value, sd: law.sd }, rng);
    case "student_t": return sampleDistribution({ kind: "student_t", mean: value, scale: law.scale, df: law.df }, rng);
    case "laplace": return sampleDistribution({ kind: "laplace", mean: value, scale: law.scale }, rng);
    case "uniform": return sampleDistribution({ kind: "uniform", min: value - law.halfWidth, max: value + law.halfWidth }, rng);
    case "lognormal": return safeExp(sampleDistribution({ kind: "normal", mean: value, sd: law.logSd }, rng));
    case "gamma": return sampleDistribution({ kind: "gamma", shape: law.shape, scale: safeExp(value) / law.shape }, rng);
    case "exponential": return sampleDistribution({ kind: "exponential", rate: 1 / safeExp(value) }, rng);
    case "softplus_normal": return softplus(sampleDistribution({ kind: "normal", mean: value, sd: law.latentSd }, rng));
    case "bernoulli": {
      const laterRisk = law.probability === "noisy_or"
        ? noisyOr(regularContributions, leakTerm)
        : sigmoid(value);
      const probability = (1 - probabilityOfNoPriorEvent) + probabilityOfNoPriorEvent * laterRisk;
      return (law.probability === "noisy_or" && !forceDraw) || expected
        ? probability
        : sampleDistribution({ kind: "bernoulli", p: probability }, rng);
    }
    case "poisson": {
      const lambda = safeExp(value);
      return !forceDraw || expected ? lambda : sampleDistribution({ kind: "poisson", lambda }, rng);
    }
    case "beta": {
      const mean = sigmoid(value);
      const alpha = Math.max(Number.EPSILON, mean * law.precision);
      const beta = Math.max(Number.EPSILON, (1 - mean) * law.precision);
      return sampleDistribution({ kind: "beta", alpha, beta }, rng);
    }
    case "logistic_normal": return sigmoid(sampleDistribution({ kind: "normal", mean: value, sd: law.latentSd }, rng));
    case "ordinal_logit": {
      if (expected) {
        let previous = 0;
        let mean = 0;
        for (let level = 0; level <= law.thresholds.length; level += 1) {
          const cdf = level < law.thresholds.length ? sigmoid((law.thresholds[level] ?? 0) - value) : 1;
          mean += level * (cdf - previous);
          previous = cdf;
        }
        return mean;
      }
      const u = rng();
      for (let level = 0; level < law.thresholds.length; level += 1) {
        if (u <= sigmoid((law.thresholds[level] ?? 0) - value)) return level;
      }
      return law.thresholds.length;
    }
    case "categorical_softmax": {
      const levels = Math.max(2, law.baselines.length || operator.levels);
      const center = (levels - 1) / 2;
      const scale = Math.max(1, center);
      const utilities = Array.from({ length: levels }, (_, level) =>
        (law.baselines[level] ?? 0) + value * ((level - center) / scale));
      const maximum = Math.max(...utilities);
      const weights = utilities.map((utility) => Math.exp(utility - maximum));
      if (expected) return weights.indexOf(Math.max(...weights));
      return sampleDistribution({ kind: "categorical", weights }, rng);
    }
    case "two_part": {
      const amount = law.amount.kind === "lognormal"
        ? safeExp(sampleDistribution({ kind: "normal", mean: value, sd: law.amount.logSd }, rng))
        : softplusMean(value, operator.intercept) * sampleDistribution({ kind: "gamma", shape: law.amount.shape, scale: law.amount.multiplierScale }, rng);
      const amountMean = law.amount.kind === "lognormal"
        ? safeExp(value + law.amount.logSd * law.amount.logSd / 2)
        : softplusMean(value, operator.intercept) * law.amount.shape * law.amount.multiplierScale;
      if (expected) return gateProbability * amountMean;
      return rng() < gateProbability ? amount : 0;
    }
    case "copula_marginal": return marginalQuantile(law.marginal)(standardNormalCdf(value));
  }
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
