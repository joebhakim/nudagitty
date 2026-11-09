import { evaluateExpression } from "./expression";
import type { EvaluationContext } from "./expression";
import { logGamma, logSumExp } from "./math";
import type { RandomSource } from "./math";
import type { DistributionSpec, Expression } from "./types";

const LOG_TWO_PI = Math.log(2 * Math.PI);

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function distributionExpressions(distribution: DistributionSpec): Expression[] {
  switch (distribution.family) {
    case "normal": return [distribution.location, distribution.scale];
    case "student_t": return [distribution.degreesOfFreedom, distribution.location, distribution.scale];
    case "laplace": return [distribution.location, distribution.scale];
    case "uniform": return [distribution.lower, distribution.upper];
    case "lognormal": return [distribution.logLocation, distribution.logScale];
    case "gamma": return [distribution.shape, distribution.rate];
    case "exponential": return [distribution.rate];
    case "beta": return [distribution.alpha, distribution.beta];
    case "bernoulli": return [distribution.probability];
    case "poisson": return [distribution.rate];
    case "categorical": return distribution.probabilities;
    case "mixture": return [...distribution.weights, ...distribution.components.flatMap(distributionExpressions)];
  }
}

export function logProbability(distribution: DistributionSpec, value: number, context: EvaluationContext): number {
  switch (distribution.family) {
    case "normal": {
      const location = evaluateExpression(distribution.location, context);
      const scale = evaluateExpression(distribution.scale, context);
      if (!finitePositive(scale)) return Number.NEGATIVE_INFINITY;
      const standardized = (value - location) / scale;
      return -0.5 * (LOG_TWO_PI + 2 * Math.log(scale) + standardized * standardized);
    }
    case "student_t": {
      const degrees = evaluateExpression(distribution.degreesOfFreedom, context);
      const location = evaluateExpression(distribution.location, context);
      const scale = evaluateExpression(distribution.scale, context);
      if (!finitePositive(degrees) || !finitePositive(scale)) return Number.NEGATIVE_INFINITY;
      const standardized = (value - location) / scale;
      return logGamma((degrees + 1) / 2) - logGamma(degrees / 2) - 0.5 * Math.log(degrees * Math.PI) - Math.log(scale)
        - ((degrees + 1) / 2) * Math.log1p((standardized * standardized) / degrees);
    }
    case "laplace": {
      const location = evaluateExpression(distribution.location, context);
      const scale = evaluateExpression(distribution.scale, context);
      return finitePositive(scale) ? -Math.log(2 * scale) - Math.abs(value - location) / scale : Number.NEGATIVE_INFINITY;
    }
    case "uniform": {
      const lower = evaluateExpression(distribution.lower, context);
      const upper = evaluateExpression(distribution.upper, context);
      return upper > lower && value >= lower && value <= upper ? -Math.log(upper - lower) : Number.NEGATIVE_INFINITY;
    }
    case "lognormal": {
      const location = evaluateExpression(distribution.logLocation, context);
      const scale = evaluateExpression(distribution.logScale, context);
      if (value <= 0 || !finitePositive(scale)) return Number.NEGATIVE_INFINITY;
      const standardized = (Math.log(value) - location) / scale;
      return -Math.log(value) - Math.log(scale) - 0.5 * (LOG_TWO_PI + standardized * standardized);
    }
    case "gamma": {
      const shape = evaluateExpression(distribution.shape, context);
      const rate = evaluateExpression(distribution.rate, context);
      if (value <= 0 || !finitePositive(shape) || !finitePositive(rate)) return Number.NEGATIVE_INFINITY;
      return shape * Math.log(rate) - logGamma(shape) + (shape - 1) * Math.log(value) - rate * value;
    }
    case "exponential": {
      const rate = evaluateExpression(distribution.rate, context);
      return value >= 0 && finitePositive(rate) ? Math.log(rate) - rate * value : Number.NEGATIVE_INFINITY;
    }
    case "beta": {
      const alpha = evaluateExpression(distribution.alpha, context);
      const beta = evaluateExpression(distribution.beta, context);
      if (!(value > 0 && value < 1) || !finitePositive(alpha) || !finitePositive(beta)) return Number.NEGATIVE_INFINITY;
      return (alpha - 1) * Math.log(value) + (beta - 1) * Math.log1p(-value)
        - (logGamma(alpha) + logGamma(beta) - logGamma(alpha + beta));
    }
    case "bernoulli": {
      const probability = evaluateExpression(distribution.probability, context);
      if (probability < 0 || probability > 1 || (value !== 0 && value !== 1)) return Number.NEGATIVE_INFINITY;
      if (value === 1) return probability === 0 ? Number.NEGATIVE_INFINITY : Math.log(probability);
      return probability === 1 ? Number.NEGATIVE_INFINITY : Math.log1p(-probability);
    }
    case "poisson": {
      const rate = evaluateExpression(distribution.rate, context);
      if (!finitePositive(rate) || value < 0 || !Number.isInteger(value)) return Number.NEGATIVE_INFINITY;
      return value * Math.log(rate) - rate - logGamma(value + 1);
    }
    case "categorical": {
      const probabilities = distribution.probabilities.map((entry) => evaluateExpression(entry, context));
      const index = Math.round(value);
      const total = probabilities.reduce((sum, probability) => sum + probability, 0);
      const probability = probabilities[index];
      return probability !== undefined && probability > 0 && total > 0 && Number.isInteger(value)
        ? Math.log(probability / total)
        : Number.NEGATIVE_INFINITY;
    }
    case "mixture": {
      if (distribution.weights.length !== distribution.components.length || distribution.weights.length === 0) return Number.NEGATIVE_INFINITY;
      const weights = distribution.weights.map((entry) => evaluateExpression(entry, context));
      const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
      if (!(total > 0)) return Number.NEGATIVE_INFINITY;
      return logSumExp(distribution.components.map((component, index) => {
        const weight = weights[index]!;
        return weight > 0 ? Math.log(weight / total) + logProbability(component, value, context) : Number.NEGATIVE_INFINITY;
      }));
    }
  }
}

function sampleGamma(shape: number, rate: number, random: RandomSource): number {
  if (shape < 1) return sampleGamma(shape + 1, rate, random) * random.uniform() ** (1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const normal = random.normal();
    const cube = (1 + c * normal) ** 3;
    if (cube <= 0) continue;
    const uniform = random.uniform();
    if (uniform < 1 - 0.0331 * normal ** 4 || Math.log(uniform) < 0.5 * normal * normal + d * (1 - cube + Math.log(cube))) {
      return (d * cube) / rate;
    }
  }
}

export function sampleDistribution(distribution: DistributionSpec, context: EvaluationContext, random: RandomSource): number {
  const values = distributionExpressions(distribution).map(expression => evaluateExpression(expression, context));
  let valid = values.every(Number.isFinite);
  switch (distribution.family) {
    case "normal": case "laplace": case "lognormal": valid &&= values[1]! > 0; break;
    case "student_t": valid &&= values[0]! > 0 && values[2]! > 0; break;
    case "uniform": valid &&= values[1]! > values[0]!; break;
    case "gamma": case "beta": valid &&= values.every(value => value > 0); break;
    case "exponential": valid &&= values[0]! > 0; break;
    case "poisson": valid &&= values[0]! >= 0; break;
    case "bernoulli": valid &&= values[0]! >= 0 && values[0]! <= 1; break;
    case "categorical": valid &&= values.every(value => value >= 0) && values.some(value => value > 0); break;
    case "mixture": {
      const weights = values.slice(0, distribution.weights.length);
      valid &&= weights.length === distribution.components.length && weights.every(value => value >= 0) && weights.some(value => value > 0);
      break;
    }
  }
  if (!valid) throw new Error(`Invalid ${distribution.family} parameters: check finite values, positive scales/shapes, probabilities, and ordered bounds.`);
  switch (distribution.family) {
    case "normal": return evaluateExpression(distribution.location, context) + evaluateExpression(distribution.scale, context) * random.normal();
    case "student_t": {
      const degrees = evaluateExpression(distribution.degreesOfFreedom, context);
      const chiSquare = sampleGamma(degrees / 2, 0.5, random);
      return evaluateExpression(distribution.location, context) + evaluateExpression(distribution.scale, context) * random.normal() / Math.sqrt(chiSquare / degrees);
    }
    case "laplace": {
      const centered = random.uniform() - 0.5;
      return evaluateExpression(distribution.location, context)
        - evaluateExpression(distribution.scale, context) * Math.sign(centered) * Math.log1p(-2 * Math.abs(centered));
    }
    case "uniform": {
      const lower = evaluateExpression(distribution.lower, context);
      return lower + (evaluateExpression(distribution.upper, context) - lower) * random.uniform();
    }
    case "lognormal": return Math.exp(evaluateExpression(distribution.logLocation, context) + evaluateExpression(distribution.logScale, context) * random.normal());
    case "gamma": return sampleGamma(evaluateExpression(distribution.shape, context), evaluateExpression(distribution.rate, context), random);
    case "exponential": return -Math.log(Math.max(Number.MIN_VALUE, random.uniform())) / evaluateExpression(distribution.rate, context);
    case "beta": {
      const left = sampleGamma(evaluateExpression(distribution.alpha, context), 1, random);
      const right = sampleGamma(evaluateExpression(distribution.beta, context), 1, random);
      return left / (left + right);
    }
    case "bernoulli": return random.uniform() < evaluateExpression(distribution.probability, context) ? 1 : 0;
    case "poisson": {
      const rate = evaluateExpression(distribution.rate, context);
      if (rate > 30) return Math.max(0, Math.round(rate + Math.sqrt(rate) * random.normal()));
      const threshold = Math.exp(-rate);
      let product = 1;
      let count = 0;
      do { count += 1; product *= random.uniform(); } while (product > threshold);
      return count - 1;
    }
    case "categorical": {
      const probabilities = distribution.probabilities.map((entry) => Math.max(0, evaluateExpression(entry, context)));
      const threshold = random.uniform() * probabilities.reduce((sum, probability) => sum + probability, 0);
      let cumulative = 0;
      for (let index = 0; index < probabilities.length; index += 1) {
        cumulative += probabilities[index]!;
        if (threshold <= cumulative) return index;
      }
      return Math.max(0, probabilities.length - 1);
    }
    case "mixture": {
      const weights = distribution.weights.map((entry) => Math.max(0, evaluateExpression(entry, context)));
      const threshold = random.uniform() * weights.reduce((sum, weight) => sum + weight, 0);
      let cumulative = 0;
      for (let index = 0; index < weights.length; index += 1) {
        cumulative += weights[index]!;
        if (threshold <= cumulative) return sampleDistribution(distribution.components[index]!, context, random);
      }
      return sampleDistribution(distribution.components.at(-1)!, context, random);
    }
  }
}
