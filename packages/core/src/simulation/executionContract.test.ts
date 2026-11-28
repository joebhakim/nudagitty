import { describe, expect, it } from "vitest";
import { topologicalOrder } from "../analysis/graph";
import { defaultEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import { parseModel } from "../graph/parser";
import { createSeededRandomSource } from "../stats/distributions";
import type { LegacyGraphDocument } from "../compatibility/types";
import { compileModel, runCompiledForward } from "./compiled";
import { runIntervenedEmpiricalSimulation, runSimulation } from "./core";
import { runInterpretedForward } from "./forward";

function representativeDocument(): LegacyGraphDocument {
  const document = parseModel(`dag {
    X
    Binary
    Count
    X -> Binary
    X -> Count
  }`).document;
  const binary = document.graph.nodes.find((node) => node.id === "Binary")!;
  const count = document.graph.nodes.find((node) => node.id === "Count")!;
  binary.variable = normalizeVariableModel({
    ...binary.variable,
    valueType: "binary",
    categories: ["no", "yes"],
    simulation: { ...binary.variable.simulation, mode: "expected_value", sampleSize: 1000 }
  });
  count.variable = normalizeVariableModel({
    ...count.variable,
    valueType: "count",
    simulation: { ...count.variable.simulation, mode: "expected_value", sampleSize: 1000 }
  });
  document.simulation.nodes.X = normalizeNodeMechanism({ distribution: { kind: "constant", value: 0 }, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.Binary = normalizeNodeMechanism({ intercept: Math.log(0.25 / 0.75), noise: { kind: "constant", value: 0 }, combiner: "bernoulli_logit" });
  document.simulation.nodes.Count = normalizeNodeMechanism({ intercept: Math.log(4), noise: { kind: "constant", value: 0 }, combiner: "poisson_log" });
  for (const edge of document.graph.edges) document.simulation.edges[edge.id] = { ...defaultEdgeMechanism(), coefficient: 0 };
  return document;
}

function conditionedReplayDocument(): { document: LegacyGraphDocument; rows: number[][] } {
  const document = parseModel(`dag {
    Row
    Selector
    Continuous
    Binary
    Count
    Ordinal
    Category
    Positive
    Proportion
    Semicontinuous
    Row -> Continuous
    Row -> Binary
    Row -> Count
    Row -> Ordinal
    Row -> Category
    Row -> Positive
    Row -> Proportion
    Row -> Semicontinuous
  }`).document;
  const dataset = {
    name: "conditioned-replay-contract",
    source: "test fixture",
    columns: ["continuous", "binary", "count", "ordinal", "category", "positive", "proportion", "semicontinuous"],
    rows: [
      [1.25, 0, 0, 0, 2, 1.5, 0.1, 0],
      [-3.5, 1, 7, 2, 0, 3.2, 0.8, 5.5],
      [9.75, 1, 2, 1, 1, 0.4, 0.45, 0],
      [4.5, 0, 11, 2, 2, 8.8, 0.95, 12]
    ],
    covariates: ["continuous", "binary", "count", "ordinal", "category", "positive", "proportion", "semicontinuous"]
  };
  document.simulation.datasets = { [dataset.name]: dataset };
  document.graph.nodes.find((node) => node.id === "Row")!.roles.latent = true;
  document.simulation.nodes.Row = normalizeNodeMechanism({ distribution: { kind: "uniform", min: 0, max: dataset.rows.length }, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.Selector = normalizeNodeMechanism({ distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
  const types = {
    Continuous: ["continuous", []],
    Binary: ["binary", ["no", "yes"]],
    Count: ["count", []],
    Ordinal: ["ordinal", ["low", "mid", "high"]],
    Category: ["categorical", ["a", "b", "c"]],
    Positive: ["positive", []],
    Proportion: ["proportion", []],
    Semicontinuous: ["semicontinuous", []]
  } as const;
  Object.entries(types).forEach(([id, [valueType, categories]], dataColumn) => {
    const graphNode = document.graph.nodes.find((candidate) => candidate.id === id)!;
    graphNode.variable = normalizeVariableModel({ ...graphNode.variable, valueType, categories: [...categories] });
    const combiner = valueType === "binary" ? "bernoulli_logit"
      : valueType === "positive" || valueType === "semicontinuous" ? "gamma_log"
        : valueType === "proportion" ? "bounded_logistic" : "additive";
    document.simulation.nodes[id] = normalizeNodeMechanism({ intercept: 50, noise: { kind: "normal", mean: 0, sd: 9 }, combiner });
    const edge = document.graph.edges.find((candidate) => candidate.target === id)!;
    document.simulation.edges[edge.id] = { ...defaultEdgeMechanism("table_lookup"), dataset: dataset.name, dataColumn };
  });
  document.simulation.selections.Selector = {
    operator: "at_least",
    value: 0,
    upper: null,
    valueRef: null,
    upperRef: null,
    sampling: "rejection"
  };
  return { document, rows: dataset.rows };
}

function discreteInterventionDocument(): LegacyGraphDocument {
  const document = parseModel(`dag {
    Count
    Ordinal
    Category
    Y
    Count -> Y
    Ordinal -> Y
    Category -> Y
  }`).document;
  const count = document.graph.nodes.find((node) => node.id === "Count")!;
  const ordinal = document.graph.nodes.find((node) => node.id === "Ordinal")!;
  const category = document.graph.nodes.find((node) => node.id === "Category")!;
  count.variable = normalizeVariableModel({ ...count.variable, valueType: "count" });
  ordinal.variable = normalizeVariableModel({ ...ordinal.variable, valueType: "ordinal", categories: ["low", "mid", "high"] });
  category.variable = normalizeVariableModel({ ...category.variable, valueType: "categorical", categories: ["a", "b", "c"] });
  for (const id of ["Count", "Ordinal", "Category"]) {
    document.simulation.nodes[id] = normalizeNodeMechanism({ distribution: { kind: "constant", value: 0 }, noise: { kind: "constant", value: 0 } });
  }
  document.simulation.nodes.Y = normalizeNodeMechanism({ intercept: 0, noise: { kind: "constant", value: 0 } });
  for (const edge of document.graph.edges) document.simulation.edges[edge.id] = { ...defaultEdgeMechanism(), coefficient: 1 };
  return document;
}

describe("forward execution contract", () => {
  it("keeps representative expected values distinct from stochastic population draws", () => {
    const document = representativeDocument();
    const result = runSimulation(document.graph, document.simulation);
    expect(result.values.Binary).toBeCloseTo(0.25, 12);
    expect(result.values.Count).toBeCloseTo(4, 12);
    expect(result.nodeStates.Binary!.empirical.samples.every((value) => value === 0 || value === 1)).toBe(true);
    expect(result.nodeStates.Count!.empirical.samples.every((value) => Number.isInteger(value) && value >= 0)).toBe(true);
    expect(new Set(result.nodeStates.Count!.empirical.samples).size).toBeGreaterThan(1);
  });

  it("gives a dynamic intervention precedence over a hard override in both backends", () => {
    const document = parseModel(`dag {
      X
      Y
      X -> Y
    }`).document;
    document.simulation.nodes.X = normalizeNodeMechanism({ distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
    document.simulation.nodes.Y = normalizeNodeMechanism({ intercept: 0, noise: { kind: "constant", value: 0 } });
    document.simulation.edges[document.graph.edges[0]!.id] = { ...defaultEdgeMechanism(), coefficient: 2 };
    document.simulation.overrides.X = 3;
    const order = topologicalOrder(document.graph)!;
    const intervention = ({ nodeId }: { nodeId: string }) => nodeId === "X" ? 7 : undefined;
    const slow = runInterpretedForward(document.graph, document.simulation, order, createSeededRandomSource(12), 12, intervention);
    const compiled = compileModel(document.graph, document.simulation, order)!;
    const fast = runCompiledForward(compiled, document.simulation, createSeededRandomSource(12), 12, intervention);
    expect(slow.samples.X).toEqual(new Array(12).fill(7));
    expect(slow.samples.Y).toEqual(new Array(12).fill(14));
    expect(fast.samples).toEqual(slow.samples);

    const hardDoOnly = runInterpretedForward(document.graph, document.simulation, order, createSeededRandomSource(12), 3);
    expect(hardDoOnly.samples.X).toEqual([3, 3, 3]);
  });

  it("canonicalizes discrete hard overrides and dynamic interventions before descendants use them", () => {
    const document = discreteInterventionDocument();
    document.simulation.overrides = { Count: -2.4, Ordinal: 9, Category: 1.6 };
    const order = topologicalOrder(document.graph)!;
    const compiled = compileModel(document.graph, document.simulation, order)!;
    const slowHard = runInterpretedForward(document.graph, document.simulation, order, createSeededRandomSource(21), 4);
    const fastHard = runCompiledForward(compiled, document.simulation, createSeededRandomSource(21), 4);
    expect(fastHard.samples).toEqual(slowHard.samples);
    expect(fastHard.samples.Count).toEqual([0, 0, 0, 0]);
    expect(fastHard.samples.Ordinal).toEqual([2, 2, 2, 2]);
    expect(fastHard.samples.Category).toEqual([2, 2, 2, 2]);
    expect(fastHard.samples.Y).toEqual([4, 4, 4, 4]);

    const intervention = ({ nodeId }: { nodeId: string }) => {
      if (nodeId === "Count") return 3.6;
      if (nodeId === "Ordinal") return -2;
      if (nodeId === "Category") return 99;
      return undefined;
    };
    const slowDynamic = runInterpretedForward(document.graph, document.simulation, order, createSeededRandomSource(34), 4, intervention);
    const fastDynamic = runCompiledForward(compiled, document.simulation, createSeededRandomSource(34), 4, intervention);
    expect(fastDynamic.samples).toEqual(slowDynamic.samples);
    expect(fastDynamic.samples.Count).toEqual([4, 4, 4, 4]);
    expect(fastDynamic.samples.Ordinal).toEqual([0, 0, 0, 0]);
    expect(fastDynamic.samples.Category).toEqual([2, 2, 2, 2]);
    expect(fastDynamic.samples.Y).toEqual([6, 6, 6, 6]);
  });

  it("replays cells unchanged when conditioning forces interpreted execution", () => {
    const { document, rows } = conditionedReplayDocument();
    const result = runSimulation(document.graph, document.simulation);
    expect(result.conditioning.empiricalMethod).toBe("rejection");
    const rowSamples = result.nodeStates.Row!.empirical.samples;
    expect(rowSamples.length).toBeGreaterThan(0);
    const columns = ["Continuous", "Binary", "Count", "Ordinal", "Category", "Positive", "Proportion", "Semicontinuous"];
    for (let sampleIndex = 0; sampleIndex < rowSamples.length; sampleIndex += 1) {
      const rowIndex = ((Math.floor(rowSamples[sampleIndex]!) % rows.length) + rows.length) % rows.length;
      for (let column = 0; column < columns.length; column += 1) {
        expect(result.nodeStates[columns[column]!]!.empirical.samples[sampleIndex]).toBe(rows[rowIndex]![column]);
      }
    }
  });

  it("registers spec-carried datasets when intervened simulation is the first entrypoint", () => {
    const document = parseModel(`dag {
      Row
      Value
      Row -> Value
    }`).document;
    const dataset = {
      name: "intervened-entrypoint-only-dataset",
      source: "test fixture",
      columns: ["value"],
      rows: [[101], [202], [303]],
      covariates: ["value"]
    };
    document.simulation.datasets = { [dataset.name]: dataset };
    document.simulation.nodes.Row = normalizeNodeMechanism({ distribution: { kind: "uniform", min: 0, max: dataset.rows.length }, noise: { kind: "constant", value: 0 } });
    document.simulation.nodes.Value = normalizeNodeMechanism({ intercept: 999, noise: { kind: "normal", mean: 0, sd: 20 } });
    document.simulation.edges[document.graph.edges[0]!.id] = { ...defaultEdgeMechanism("table_lookup"), dataset: dataset.name, dataColumn: 0 };
    const result = runIntervenedEmpiricalSimulation(document.graph, document.simulation, () => undefined);
    const values = result.nodeStates.Value!.empirical.samples;
    expect(values.length).toBeGreaterThan(0);
    expect(values.every((value) => value === 101 || value === 202 || value === 303)).toBe(true);
    expect(new Set(values).size).toEqual(3);
  });
});
