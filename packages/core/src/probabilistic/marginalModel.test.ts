import { describe, expect, it } from "vitest";
import { documentFromDataFrameV3 } from "../data/import";
import { THERMOMETERS_DATASET } from "../data/two-thermometers";
import { addEdge, normalizeVariableModel } from "../graph/index";
import type { VariableValueType } from "../graph/types";
import { applyDgpCommand } from "../model/commands";
import type { EditableStatisticalFamily } from "../model/statisticalModel";
import { compileGraphInference, createInferenceRunArtifact } from "./graphDocument";
import { runInference } from "./inference";
import { sampleDistribution } from "./distributions";
import { nodeDistributionViews } from "../simulation/nodeDistributions";
import { createRandomSource, mean } from "./math";
import { acceptMarginalModel, createMarginalDraft, inspectMarginalModel, marginalParameterSummary, prepareMarginalDocument, validateMarginalData } from "./marginalModel";
import type { DistributionSpec } from "./types";

function readings(rows = THERMOMETERS_DATASET.rows) {
  return documentFromDataFrameV3({ nRows: rows.length, columns: ["A", "B"].map((name, i) => ({
    name, type: "continuous", values: rows.map(row => row[i]!), missing: rows.map(row => !Number.isFinite(row[i]))
  })) });
}
function fit(document: ReturnType<typeof readings>, family: EditableStatisticalFamily = "normal") {
  const draft = createMarginalDraft(document, "A", family);
  const compilation = compileGraphInference(prepareMarginalDocument(document, draft), ["A"]);
  const response = runInference({ ...compilation, plan: { id: "marginal-test", method: "mle", seed: 71, optimization: { starts: 3, maxIterations: 3_000 } } });
  const hash = createInferenceRunArtifact(response.run).hash;
  return { draft, run: response.run, hash, accepted: () => acceptMarginalModel(document, draft, response.run, hash) };
}

describe("marginal fitting transaction", () => {
  it("fits the observed column, activates in one step, and preserves every observation and the other node", () => {
    const document = readings();
    const before = structuredClone(document);
    const { draft, run, accepted } = fit(document);
    expect(document).toEqual(before);
    const next = accepted();
    const x = THERMOMETERS_DATASET.rows.map(row => row[0]!);
    const average = mean(x), sd = Math.sqrt(mean(x.map(v => (v - average) ** 2)));
    expect(marginalParameterSummary(Object.values(draft.model.factors)[0]!.distribution, run.point)).toEqual([
      { label: "Mean", value: expect.closeTo(average, 4) }, { label: "SD", value: expect.closeTo(sd, 4) }
    ]);
    expect(next.data).toEqual(document.data);
    expect(next.scenario.valueSources?.A?.kind).toBe("preserve_rows");
    expect(next.scenario.valueSources?.B).toEqual(document.scenario.valueSources?.B);
    expect(next.dgp.nodeSources.B).toEqual(document.dgp.nodeSources.B);
    expect(next.scenario.runBindings).toHaveLength(1);
  });

  it("replaces a fit atomically and rebases onto unrelated edits; failed fits leave the active model intact", () => {
    const document = fit(readings()).accepted();
    const snapshot = structuredClone(document);
    const replacement = fit(document, "laplace");
    const latest = structuredClone(document);
    latest.graph.nodes.find(n => n.id === "B")!.position.x += 100;
    const accepted = acceptMarginalModel(latest, replacement.draft, replacement.run, replacement.hash);
    expect(accepted.graph).toEqual(latest.graph);
    expect(accepted.scenario.runBindings).toHaveLength(1);
    expect(Object.values(accepted.dgp.statisticalModel!.factors)[0]!.distribution.family).toBe("laplace");
    replacement.run.diagnostics.converged = false;
    expect(() => replacement.accepted()).toThrow("did not converge");
    expect(document).toEqual(snapshot);
  });

  it("rejects stale data, new model parents, source changes, and partial replacement of a shared run", () => {
    const document = fit(readings()).accepted();
    const draft = createMarginalDraft(document, "A", "laplace");
    const parents = applyDgpCommand(document, { kind: "replace_graph", graph: addEdge(document.graph, "B", "A", "directed") });
    if (!parents.ok) throw new Error(parents.conflict.message);
    expect(() => prepareMarginalDocument(parents.document, draft)).toThrow("parents");
    const changed = structuredClone(document);
    changed.scenario.valueSources!.A = { kind: "equation" };
    expect(() => prepareMarginalDocument(changed, draft)).toThrow("changed");
    const changedData = structuredClone(document);
    Object.values(changedData.data.datasets)[0]!.data!.rows[0]![0] = 100;
    expect(() => prepareMarginalDocument(changedData, draft)).toThrow("changed");
    document.scenario.runBindings![0]!.factorIds.push("factor:B");
    expect(() => prepareMarginalDocument(document, draft)).toThrow("shares a fit");
    expect(inspectMarginalModel(document, "A").reason).toContain("together");
  });

  it("supports fully specified laws without pretending to estimate them, and rejects invalid data/parameters", () => {
    const document = readings();
    const draft = createMarginalDraft(document, "A", "normal");
    draft.model.parameters.forEach(p => { p.fixed = p.label === "Mean" ? 20 : 2; });
    const next = acceptMarginalModel(document, draft);
    expect(next.scenario.valueSources?.A?.kind).toBe("statistical_model");
    expect(next.scenario.runBindings ?? []).toHaveLength(0);
    draft.model.parameters.find(p => p.label === "SD")!.fixed = -1;
    expect(() => acceptMarginalModel(document, draft)).toThrow();
    const constant = readings([[4, 1], [4, 2], [4, 3]]);
    expect(() => validateMarginalData(constant, createMarginalDraft(constant, "A", "normal"))).toThrow("Identical");
    const positive = readings([[-1, 1], [2, 2], [3, 3]]);
    positive.graph.nodes.find(n => n.id === "A")!.variable = normalizeVariableModel({ valueType: "positive" });
    expect(() => validateMarginalData(positive, createMarginalDraft(positive, "A", "gamma_log_mean"))).toThrow("positive");
  });
});

const c = (value: number) => ({ kind: "constant" as const, value });
const families: Array<[EditableStatisticalFamily, VariableValueType, DistributionSpec]> = [
  ["normal", "continuous", { family: "normal", location: c(3), scale: c(2) }],
  ["student_t", "continuous", { family: "student_t", location: c(3), scale: c(2), degreesOfFreedom: c(3) }],
  ["laplace", "continuous", { family: "laplace", location: c(3), scale: c(2) }],
  ["lognormal", "positive", { family: "lognormal", logLocation: c(1), logScale: c(0.5) }],
  ["bernoulli_logit", "binary", { family: "bernoulli", probability: c(0.65) }],
  ["poisson_log", "count", { family: "poisson", rate: c(4) }],
  ["gamma_log_mean", "positive", { family: "gamma", shape: c(3), rate: c(2) }],
  ["exponential_log_mean", "positive", { family: "exponential", rate: c(2) }],
  ["beta_logit_mean", "proportion", { family: "beta", alpha: c(2), beta: c(3) }],
  ["normal_mixture", "continuous", { family: "mixture", weights: [c(0.4), c(0.6)], components: [
    { family: "normal", location: c(-3), scale: c(0.7) }, { family: "normal", location: c(4), scale: c(1.2) }
  ] }]
];

it.each(families)("fits and activates the existing %s family", (family, kind, distribution) => {
  const random = createRandomSource(43);
  const rows = Array.from({ length: 240 }, () => [sampleDistribution(distribution, { parameters: {}, variables: {} }, random), 1]);
  const document = readings(rows);
  document.graph.nodes.find(n => n.id === "A")!.variable = normalizeVariableModel({ valueType: kind });
  const { draft, run, accepted } = fit(document, family);
  expect(run.diagnostics.converged).toBe(true);
  const fitted = accepted();
  expect(fitted.scenario.valueSources?.A?.kind).toBe("preserve_rows");
  const view = nodeDistributionViews(fitted).A!;
  expect(view.model?.method).toBe(["bernoulli_logit", "poisson_log"].includes(family) ? "mass" : "density");
  expect(view.model?.samples).toEqual([]);
  fitted.scenario.seed += 100;
  fitted.scenario.overrides.A = 999;
  expect(nodeDistributionViews(fitted).A).toEqual(view);
  const summary = marginalParameterSummary(Object.values(draft.model.factors)[0]!.distribution, run.point);
  expect(summary.length).toBeGreaterThan(0);
  expect(summary.every(p => Number.isFinite(p.value))).toBe(true);
  // Analytic MLE references for the simple mean/rate families.
  const m = mean(rows.map(row => row[0]!));
  if (["bernoulli_logit", "poisson_log"].includes(family)) expect(summary[0]!.value).toBeCloseTo(m, 4);
  if (family === "exponential_log_mean") expect(summary[0]!.value).toBeCloseTo(1 / m, 4);
});
