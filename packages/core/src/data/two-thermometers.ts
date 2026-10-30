import { createRandomSource } from "../probabilistic/math";
import type { CovariateDataset } from "./dataset";

export const THERMOMETERS_SEED = 20261030;
export const THERMOMETERS_ROWS = 160;

/** Simulator truth is kept outside the imported table and the user's model. */
export const THERMOMETERS_TRUTH = { mean: 20, sd: 2, noiseA: 0.8, noiseB: 1.2 } as const;

export function generateThermometers(seed = THERMOMETERS_SEED, count = THERMOMETERS_ROWS) {
  const random = createRandomSource(seed);
  const temperature: number[] = [];
  const rows = Array.from({ length: count }, () => {
    const t = THERMOMETERS_TRUTH.mean + THERMOMETERS_TRUTH.sd * random.normal();
    temperature.push(t);
    return [t + THERMOMETERS_TRUTH.noiseA * random.normal(), t + THERMOMETERS_TRUTH.noiseB * random.normal()];
  });
  const observed: CovariateDataset = {
    name: "Two thermometers — paired readings",
    source: `Fictional simultaneous readings in °C from two thermometers; seed ${seed}. Room temperature is withheld. Rows are independent occasions, not a time series.`,
    columns: ["thermometer_A", "thermometer_B"], rows, covariates: ["thermometer_A", "thermometer_B"]
  };
  return { observed, temperature };
}

export const THERMOMETERS_DATASET = generateThermometers().observed;
