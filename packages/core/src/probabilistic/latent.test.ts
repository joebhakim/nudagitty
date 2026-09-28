import { describe, expect, it } from "vitest";
import { runInference } from "./inference";
import type { ModelData, ProbabilisticModel } from "./types";

const constant = (value: number) => ({ kind: "constant" as const, value });
const parameter = (parameterId: string) => ({ kind: "parameter" as const, parameterId });
const variable = (variableId: string) => ({ kind: "variable" as const, variableId });

const latentModel: ProbabilisticModel = {
  schemaVersion: 1,
  id: "latent-measurement",
  title: "Latent measurement",
  defaultDatasetId: "observed",
  parameters: [{
    id: "mu",
    domain: { kind: "real" },
    initial: 1,
    prior: { distribution: { family: "normal", location: constant(0), scale: constant(5) } }
  }],
  variables: [
    {
      id: "ability",
      role: "latent",
      distribution: { family: "normal", location: parameter("mu"), scale: constant(1) }
    },
    {
      id: "score",
      role: "observed",
      observation: { datasetId: "observed", column: "score" },
      conditionalOn: ["ability"],
      distribution: { family: "normal", location: variable("ability"), scale: constant(0.25) }
    }
  ]
};

const data: ModelData = {
  observed: { name: "scores", source: "test", columns: ["score"], rows: [[1.7], [2.1], [2.3], [1.9]], covariates: [] }
};

describe("row-latent reference inference", () => {
  it("rejects optimizer labels that would maximize over latent states", () => {
    expect(() => runInference({ model: latentModel, data, plan: { id: "bad", method: "mle", seed: 1 } }))
      .toThrow(/non-marginalized row-latent/);
  });

  it("samples row latents and stores summaries by default", () => {
    const response = runInference({
      model: latentModel,
      data,
      plan: { id: "posterior", method: "metropolis", seed: 4, sampling: { chains: 1, warmup: 20, draws: 35, stepScale: 0.2 } }
    });
    expect(response.run.draws).toHaveLength(35);
    expect(response.run.latentSummaries).toHaveLength(4);
    expect(response.latentTrajectories).toBeUndefined();
    expect(response.run.latentSummaries?.every((entry) => entry.variableId === "ability")).toBe(true);
  });
});
