import type { CovariateDataset } from "../data/dataset";
import { OLD_FAITHFUL_DATASET } from "../data/old-faithful";
import type { Expression, InferencePlan, ModelData, ProbabilisticModel } from "./types";

const constant = (value: number): Expression => ({ kind: "constant", value });
const parameter = (parameterId: string, index?: number): Expression => ({ kind: "parameter", parameterId, ...(index === undefined ? {} : { index: constant(index) }) });
const variable = (variableId: string): Expression => ({ kind: "variable", variableId });

const COIN_DATASET: CovariateDataset = {
  name: "Ten coin flips",
  source: "Nudagitty teaching fixture",
  columns: ["heads"],
  rows: [1, 1, 0, 1, 0, 1, 1, 0, 1, 1].map((value) => [value]),
  covariates: [],
  outcome: "heads"
};

const EIGHT_SCHOOLS_DATASET: CovariateDataset = {
  name: "Eight schools",
  source: "Rubin (1981), SAT coaching effects",
  columns: ["school", "effect", "standard_error"],
  rows: [
    [0, 28, 15], [1, 8, 10], [2, -3, 16], [3, 7, 11],
    [4, -1, 9], [5, 1, 11], [6, 18, 10], [7, 12, 18]
  ],
  levels: { school: ["A", "B", "C", "D", "E", "F", "G", "H"] },
  covariates: ["school", "standard_error"],
  outcome: "effect"
};

export const COIN_MODEL: ProbabilisticModel = {
  schemaVersion: 1,
  id: "coin-beta-bernoulli",
  title: "Coin probability",
  description: "A Beta prior and Bernoulli likelihood: the smallest model that distinguishes MLE, MAP, and a posterior.",
  defaultDatasetId: "coin",
  parameters: [{
    id: "p",
    label: "P(heads)",
    domain: { kind: "unit_interval" },
    initial: 0.5,
    prior: { distribution: { family: "beta", alpha: constant(2), beta: constant(2) } }
  }],
  variables: [{
    id: "heads",
    label: "Heads",
    role: "observed",
    observation: { datasetId: "coin", column: "heads" },
    distribution: { family: "bernoulli", probability: parameter("p") }
  }]
};

export const NORMAL_MARGINAL_MODEL: ProbabilisticModel = {
  schemaVersion: 1,
  id: "faithful-normal-marginal",
  title: "One Normal marginal",
  description: "Fit one distribution directly. This is a one-factor probabilistic model, not a separate fitting mode.",
  defaultDatasetId: "faithful",
  parameters: [
    { id: "mu", label: "Mean eruption duration", domain: { kind: "real" }, initial: 3.5, prior: { distribution: { family: "normal", location: constant(3.5), scale: constant(2) } } },
    { id: "sigma", label: "Eruption SD", domain: { kind: "positive" }, initial: 1, prior: { distribution: { family: "lognormal", logLocation: constant(0), logScale: constant(0.7) } } }
  ],
  variables: [{
    id: "eruptions",
    label: "Eruption duration (minutes)",
    role: "observed",
    observation: { datasetId: "faithful", column: "eruptions" },
    distribution: { family: "normal", location: parameter("mu"), scale: parameter("sigma") }
  }]
};

export const OLD_FAITHFUL_JOINT_MODEL: ProbabilisticModel = {
  schemaVersion: 1,
  id: "old-faithful-joint",
  title: "Old Faithful joint model",
  description: "A bimodal waiting-time marginal plus a conditional eruption-duration regression. The arrow is statistical; no causal assertion is made.",
  defaultDatasetId: "faithful",
  parameters: [
    { id: "mix", label: "Short-wait mixture weight", domain: { kind: "unit_interval" }, initial: 0.35, prior: { distribution: { family: "beta", alpha: constant(2), beta: constant(2) } } },
    { id: "wait_mu", label: "Waiting-time component means", domain: { kind: "ordered" }, size: 2, initial: [55, 80], prior: { application: "iid", distribution: { family: "normal", location: constant(70), scale: constant(20) } } },
    { id: "wait_sigma", label: "Waiting-time component SDs", domain: { kind: "positive" }, size: 2, initial: [7, 7], prior: { application: "iid", distribution: { family: "lognormal", logLocation: constant(Math.log(7)), logScale: constant(0.7) } } },
    { id: "alpha", label: "Eruption duration at 70 minutes", domain: { kind: "real" }, initial: 3.5, prior: { distribution: { family: "normal", location: constant(3.5), scale: constant(2) } } },
    { id: "beta", label: "Waiting-time slope", domain: { kind: "real" }, initial: 0.06, prior: { distribution: { family: "normal", location: constant(0), scale: constant(0.2) } } },
    { id: "eruption_sigma", label: "Conditional eruption SD", domain: { kind: "positive" }, initial: 0.5, prior: { distribution: { family: "lognormal", logLocation: constant(-0.7), logScale: constant(0.7) } } }
  ],
  variables: [
    {
      id: "waiting",
      label: "Waiting time (minutes)",
      role: "observed",
      observation: { datasetId: "faithful", column: "waiting" },
      distribution: {
        family: "mixture",
        weights: [parameter("mix"), { kind: "subtract", left: constant(1), right: parameter("mix") }],
        components: [
          { family: "normal", location: parameter("wait_mu", 0), scale: parameter("wait_sigma", 0) },
          { family: "normal", location: parameter("wait_mu", 1), scale: parameter("wait_sigma", 1) }
        ]
      }
    },
    {
      id: "eruptions",
      label: "Eruption duration (minutes)",
      role: "observed",
      observation: { datasetId: "faithful", column: "eruptions" },
      conditionalOn: ["waiting"],
      distribution: {
        family: "normal",
        location: {
          kind: "add",
          values: [
            parameter("alpha"),
            { kind: "multiply", values: [parameter("beta"), { kind: "subtract", left: variable("waiting"), right: constant(70) }] }
          ]
        },
        scale: parameter("eruption_sigma")
      }
    }
  ],
  causalAssertions: []
};

export const EIGHT_SCHOOLS_MODEL: ProbabilisticModel = {
  schemaVersion: 1,
  id: "eight-schools-hierarchical",
  title: "Eight schools hierarchical model",
  description: "School effects are parameters with a shared, inferred population mean and scale. The school column indexes a parameter vector inside the row plate.",
  defaultDatasetId: "schools",
  parameters: [
    { id: "population_mean", label: "Population mean", domain: { kind: "real" }, initial: 7, prior: { distribution: { family: "normal", location: constant(0), scale: constant(10) } } },
    { id: "between_school_sd", label: "Between-school SD", domain: { kind: "positive" }, initial: 5, prior: { distribution: { family: "lognormal", logLocation: constant(Math.log(5)), logScale: constant(1) } } },
    {
      id: "school_effect",
      label: "School effects",
      domain: { kind: "real" },
      size: 8,
      initial: [28, 8, -3, 7, -1, 1, 18, 12],
      prior: { application: "iid", distribution: { family: "normal", location: parameter("population_mean"), scale: parameter("between_school_sd") } }
    }
  ],
  variables: [
    { id: "school", label: "School", role: "input", observation: { datasetId: "schools", column: "school" } },
    { id: "standard_error", label: "Published standard error", role: "input", observation: { datasetId: "schools", column: "standard_error" } },
    {
      id: "effect",
      label: "Published treatment effect",
      role: "observed",
      observation: { datasetId: "schools", column: "effect" },
      conditionalOn: ["school", "standard_error"],
      distribution: {
        family: "normal",
        location: { kind: "parameter", parameterId: "school_effect", index: variable("school") },
        scale: variable("standard_error")
      }
    }
  ],
  causalAssertions: []
};

export interface ProbabilisticExample {
  id: string;
  title: string;
  summary: string;
  model: ProbabilisticModel;
  data: ModelData;
  recommendedPlan: InferencePlan;
}

export const PROBABILISTIC_EXAMPLES: ProbabilisticExample[] = [
  {
    id: "coin",
    title: "Coin — Beta/Bernoulli",
    summary: "See likelihood, prior, MAP, and posterior disagree in a model small enough to check by hand.",
    model: COIN_MODEL,
    data: { coin: COIN_DATASET },
    recommendedPlan: { id: "coin-posterior", method: "metropolis", seed: 410, sampling: { chains: 4, warmup: 300, draws: 600 }, predictive: { variableIds: ["heads"], draws: 40 } }
  },
  {
    id: "normal-marginal",
    title: "Old Faithful — one Normal",
    summary: "Fit a single marginal and read out its MLE or posterior. Its poor replicated shape is the point.",
    model: NORMAL_MARGINAL_MODEL,
    data: { faithful: OLD_FAITHFUL_DATASET },
    recommendedPlan: { id: "faithful-normal-mle", method: "mle", seed: 411, optimization: { starts: 2 }, predictive: { variableIds: ["eruptions"], draws: 40 } }
  },
  {
    id: "old-faithful-joint",
    title: "Old Faithful — joint SEM",
    summary: "Model the bimodal waiting-time distribution and the conditional eruption relationship in one factorized joint model.",
    model: OLD_FAITHFUL_JOINT_MODEL,
    data: { faithful: OLD_FAITHFUL_DATASET },
    recommendedPlan: { id: "faithful-joint-map", method: "map", seed: 412, optimization: { starts: 4, maxIterations: 4_000 }, predictive: { variableIds: ["waiting", "eruptions"], draws: 50 } }
  },
  {
    id: "eight-schools",
    title: "Eight schools — hierarchical",
    summary: "A parameter vector indexed by rows, partial pooling, and priors whose hyperparameters are themselves inferred.",
    model: EIGHT_SCHOOLS_MODEL,
    data: { schools: EIGHT_SCHOOLS_DATASET },
    recommendedPlan: { id: "eight-schools-posterior", method: "metropolis", seed: 413, sampling: { chains: 4, warmup: 1_000, draws: 1_500, stepScale: 0.45 }, predictive: { variableIds: ["effect"], draws: 60 } }
  }
];
