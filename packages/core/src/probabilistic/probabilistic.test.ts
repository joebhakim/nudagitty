import { describe, expect, it } from "vitest";
import { compileProbabilisticModel } from "./compiler";
import { COIN_MODEL, EIGHT_SCHOOLS_MODEL, NORMAL_MARGINAL_MODEL, OLD_FAITHFUL_JOINT_MODEL, PROBABILISTIC_EXAMPLES } from "./examples";
import { runInference } from "./inference";
import type { ModelData, ProbabilisticModel } from "./types";

const coinData = PROBABILISTIC_EXAMPLES.find((example) => example.id === "coin")!.data;
const faithfulData = PROBABILISTIC_EXAMPLES.find((example) => example.id === "old-faithful-joint")!.data;

describe("probabilistic model compiler", () => {
  it("allows an estimated vector parameter without inventing a prior for MLE", () => {
    const model: ProbabilisticModel = {
      schemaVersion: 1,
      id: "vector-mle",
      title: "Vector MLE",
      defaultRows: 2,
      parameters: [{ id: "means", domain: { kind: "ordered" }, size: 2, initial: [0, 1] }],
      variables: [{
        id: "y",
        role: "generated",
        distribution: {
          family: "normal",
          location: { kind: "parameter", parameterId: "means", index: { kind: "constant", value: 0 } },
          scale: { kind: "constant", value: 1 }
        }
      }]
    };
    expect(() => compileProbabilisticModel(model, {})).not.toThrow();
  });

  it("fits an ordinary Normal marginal with exact MLE semantics", () => {
    const result = runInference({
      model: NORMAL_MARGINAL_MODEL,
      data: faithfulData,
      plan: { id: "normal-mle", method: "mle", seed: 1, optimization: { starts: 2, maxIterations: 2_000 } }
    }).run;
    expect(result.diagnostics.converged).toBe(true);
    expect(result.point.mu![0]).toBeCloseTo(3.4878, 3);
    // Normal MLE divides by n, unlike an OLS residual standard error.
    expect(result.point.sigma![0]).toBeCloseTo(1.1393, 3);
  });

  it("keeps MLE, MAP, and posterior summaries as distinct run products", () => {
    const mle = runInference({ model: COIN_MODEL, data: coinData, plan: { id: "mle", method: "mle", seed: 2 } }).run;
    const map = runInference({ model: COIN_MODEL, data: coinData, plan: { id: "map", method: "map", seed: 2 } }).run;
    const posterior = runInference({
      model: COIN_MODEL,
      data: coinData,
      plan: { id: "posterior", method: "metropolis", seed: 2, sampling: { chains: 4, warmup: 300, draws: 800, stepScale: 0.8 } }
    }).run;
    expect(mle.point.p![0]).toBeCloseTo(0.7, 3);
    expect(map.point.p![0]).toBeCloseTo(2 / 3, 3);
    expect(posterior.point.p![0]).toBeCloseTo(9 / 14, 1);
    expect(posterior.draws).toHaveLength(3_200);
    expect(posterior.estimates[0]!.lower90).toBeLessThan(posterior.estimates[0]!.upper90!);
  });

  it("fits multiple likelihood factors over one row plate", () => {
    const run = runInference({
      model: OLD_FAITHFUL_JOINT_MODEL,
      data: faithfulData,
      plan: { id: "faithful-map", method: "map", seed: 3, optimization: { starts: 3, maxIterations: 4_000 } }
    }).run;
    expect(run.diagnostics.converged).toBe(true);
    expect(run.point.wait_mu![0]).toBeGreaterThan(50);
    expect(run.point.wait_mu![0]).toBeLessThan(60);
    expect(run.point.wait_mu![1]).toBeGreaterThan(75);
    expect(run.point.wait_mu![1]).toBeLessThan(85);
    expect(run.point.beta![0]).toBeGreaterThan(0.05);
    expect(run.point.beta![0]).toBeLessThan(0.09);
  });

  it("leaves causal assertions out of the numerical joint density", () => {
    const asserted: ProbabilisticModel = {
      ...OLD_FAITHFUL_JOINT_MODEL,
      causalAssertions: [{ id: "hypothesis", cause: "waiting", effect: "eruptions", status: "assumed" }]
    };
    const without = compileProbabilisticModel(OLD_FAITHFUL_JOINT_MODEL, faithfulData);
    const withAssertion = compileProbabilisticModel(asserted, faithfulData);
    const parameters = without.constrain(without.initialUnconstrained);
    expect(withAssertion.logJoint(parameters)).toBe(without.logJoint(parameters));
    expect(withAssertion.modelFingerprint).not.toBe(without.modelFingerprint);
  });

  it("supports indexed parameter vectors and inferred hyperpriors", () => {
    const schools = PROBABILISTIC_EXAMPLES.find((example) => example.id === "eight-schools")!.data;
    const run = runInference({
      model: EIGHT_SCHOOLS_MODEL,
      data: schools,
      plan: { id: "schools-map", method: "map", seed: 8, optimization: { starts: 2, maxIterations: 3_000 } }
    }).run;
    expect(run.point.school_effect).toHaveLength(8);
    expect(run.point.population_mean![0]).toBeGreaterThan(0);
    expect(run.point.population_mean![0]).toBeLessThan(15);
    expect(run.point.school_effect![0]).toBeLessThan(28);
  });

  it("requires an explicit row plate for latent states", () => {
    const model: ProbabilisticModel = {
      schemaVersion: 1,
      id: "latent",
      title: "Latent",
      parameters: [],
      variables: [{ id: "z", role: "latent", distribution: { family: "normal", location: { kind: "constant", value: 0 }, scale: { kind: "constant", value: 1 } } }]
    };
    expect(() => compileProbabilisticModel(model, {} as ModelData)).toThrow(/explicit defaultDatasetId/);
    expect(compileProbabilisticModel({ ...model, defaultRows: 2, defaultDatasetId: "generated" }, {
      generated: { name: "generated", source: "test", columns: [], rows: [[], []], covariates: [] }
    }).hasLatentVariables).toBe(true);
  });

  it("returns predictive replications without overwriting observations", () => {
    const response = runInference({
      model: COIN_MODEL,
      data: coinData,
      plan: { id: "predict", method: "map", seed: 4, predictive: { variableIds: ["heads"], draws: 12 } }
    });
    expect(response.predictive?.kind).toBe("plug_in_predictive");
    expect(response.predictive?.series[0]!.observed).toEqual(coinData.coin!.rows.map((row) => row[0]));
    expect(response.predictive?.series[0]!.replicated).toHaveLength(12);
    expect(response.predictive?.series[0]!.replicated[0]).toHaveLength(10);
  });

  it("simulates a pure generative Bayesian network without inventing a data attachment", () => {
    const model: ProbabilisticModel = {
      schemaVersion: 1,
      id: "generative",
      title: "Generative",
      defaultRows: 5,
      parameters: [],
      variables: [{ id: "x", role: "generated", distribution: { family: "normal", location: { kind: "constant", value: 2 }, scale: { kind: "constant", value: 1 } } }]
    };
    const response = runInference({ model, data: {}, plan: { id: "generate", method: "mle", seed: 5, predictive: { variableIds: ["x"], draws: 3 } } });
    expect(response.predictive?.kind).toBe("plug_in_predictive");
    expect(response.predictive?.series[0]!.observed).toEqual([]);
    expect(response.predictive?.series[0]!.replicated).toHaveLength(3);
    expect(response.predictive?.series[0]!.replicated[0]).toHaveLength(5);
  });
});
