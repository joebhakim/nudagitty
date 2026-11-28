import { createRandomSource } from "../probabilistic/math";
import type { CovariateDataset } from "./dataset";

export const SYNTHETIC_CARS_SEED = 20261002;
export const SYNTHETIC_CARS_ROWS = 240;

/** Fictional population parameters, never installed as fitted workspace parameters. */
export const SYNTHETIC_CARS_TRUTH = {
  components: [
    { probability: 0.6, weightMean: 2.4, weightSd: 0.25, horsepowerMean: 0.9, horsepowerSd: 0.12, correlation: 0.45 },
    { probability: 0.4, weightMean: 3.7, weightSd: 0.35, horsepowerMean: 1.65, horsepowerSd: 0.20, correlation: 0.55 }
  ],
  engine: { mean: 0, sd: 1 },
  testA: { intercept: 0, loading: 1, noiseSd: 0.35 },
  testB: { intercept: 0.4, loading: 0.8, noiseSd: 0.5 },
  mpg: { intercept: 30, weightCenter: 3, weightCoefficient: -4, horsepowerCenter: 1.2, horsepowerCoefficient: -3, engineCoefficient: 2, noiseSd: 1 }
} as const;

/** Row order aligns observations and reference truth; only observations enter the workspace. */
export function generateSyntheticCars(seed = SYNTHETIC_CARS_SEED, count = SYNTHETIC_CARS_ROWS) {
  const random = createRandomSource(seed);
  const truth = SYNTHETIC_CARS_TRUTH;
  const reference: Array<{ engine: number; component: number; mpgMean: number }> = [];
  const rows = Array.from({ length: count }, () => {
    const component = random.uniform() < truth.components[0].probability ? 0 : 1;
    const group = truth.components[component];
    const zWeight = random.normal();
    const zHorsepower = random.normal();
    const weight = group.weightMean + group.weightSd * zWeight;
    const horsepower = group.horsepowerMean + group.horsepowerSd *
      (group.correlation * zWeight + Math.sqrt(1 - group.correlation ** 2) * zHorsepower);
    const engine = truth.engine.mean + truth.engine.sd * random.normal();
    const testA = truth.testA.intercept + truth.testA.loading * engine + truth.testA.noiseSd * random.normal();
    const testB = truth.testB.intercept + truth.testB.loading * engine + truth.testB.noiseSd * random.normal();
    const mpgMean = truth.mpg.intercept + truth.mpg.weightCoefficient * (weight - truth.mpg.weightCenter)
      + truth.mpg.horsepowerCoefficient * (horsepower - truth.mpg.horsepowerCenter) + truth.mpg.engineCoefficient * engine;
    const mpg = mpgMean + truth.mpg.noiseSd * random.normal();
    reference.push({ engine, component, mpgMean });
    return [weight, horsepower, mpg, testA, testB];
  });
  const observed: CovariateDataset = {
    name: "Synthetic cars — observed measurements",
    source: `Nudagitty fictional car population; seed ${seed}. Weight in 1,000 lb; horsepower in 100 hp. Engine condition and mixture membership withheld.`,
    columns: ["weight", "horsepower", "mpg", "test_A", "test_B"],
    rows,
    covariates: ["weight", "horsepower", "test_A", "test_B"],
    outcome: "mpg"
  };
  return { observed, reference };
}

export const SYNTHETIC_CARS_DATASET = generateSyntheticCars().observed;

/** Independent cases for later evaluation; not registered as training data or attached to the example. */
export function syntheticCarsHoldout() {
  return generateSyntheticCars(SYNTHETIC_CARS_SEED + 1, 80);
}
