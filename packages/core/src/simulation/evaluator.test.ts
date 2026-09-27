import { describe, expect, it } from "vitest";
import { defaultEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import { parseModel } from "../graph/parser";
import { setCopulaBlock } from "../model/sources/copulaCommands";
import { simpleEdge } from "../stats/copula/vine";
import { createSeededRandomSource } from "../stats/distributions";
import { compilePreparedModel, runPreparedCompiledForward } from "./compiled";
import { runSimulation } from "./core";
import type { DynamicIntervention, RootValueProvider } from "./evaluator";
import { evaluatePreparedNode } from "./evaluator";
import { runPreparedCanonicalForward } from "./forward";
import { prepareLegacyDgp as prepareDgp } from "./prepare";

function precedenceFixture() {
  const document = parseModel(`dag {
    X
    Y
    X -> Y
  }`).document;
  const x = document.graph.nodes.find((node) => node.id === "X")!;
  x.variable = normalizeVariableModel({ ...x.variable, valueType: "count" });
  document.simulation.nodes.X = normalizeNodeMechanism({
    distribution: { kind: "constant", value: 1 },
    noise: { kind: "constant", value: 0 }
  });
  document.simulation.nodes.Y = normalizeNodeMechanism({ intercept: 0, noise: { kind: "constant", value: 0 } });
  document.simulation.edges[document.graph.edges[0]!.id] = { ...defaultEdgeMechanism(), coefficient: 2 };
  return { document, prepared: prepareDgp(document.graph, document.simulation) };
}

describe("canonical node evaluator", () => {
  it("applies dynamic > hard override > root provider > authored precedence in both backends", () => {
    const { document, prepared } = precedenceFixture();
    const compiled = compilePreparedModel(prepared)!;
    const x = prepared.nodeById.get("X")!;
    const provider: RootValueProvider = ({ nodeId }) => nodeId === "X" ? 2.6 : undefined;
    const dynamic: DynamicIntervention = ({ nodeId }) => nodeId === "X" ? 3.6 : undefined;

    const directDynamic = evaluatePreparedNode(x, {}, {
      realization: "stochastic",
      sampleIndex: 0,
      rng: createSeededRandomSource(1),
      overrides: { X: 8.2 },
      intervention: dynamic,
      rootProvider: provider
    });
    expect(directDynamic).toMatchObject({ value: 4, source: "dynamic_intervention" });

    const cases: Array<{
      overrides: Record<string, number>;
      intervention?: DynamicIntervention;
      rootProvider?: RootValueProvider;
      expected: number;
    }> = [
      { overrides: { X: 8.2 }, intervention: dynamic, rootProvider: provider, expected: 4 },
      { overrides: { X: 8.2 }, rootProvider: provider, expected: 8 },
      { overrides: {}, rootProvider: provider, expected: 3 },
      { overrides: {}, expected: 1 }
    ];
    for (const testCase of cases) {
      document.simulation.overrides = testCase.overrides;
      const options = { intervention: testCase.intervention, rootProvider: testCase.rootProvider };
      const scalar = runPreparedCanonicalForward(prepared, createSeededRandomSource(7), 3, options);
      const optimized = runPreparedCompiledForward(compiled, document.simulation, createSeededRandomSource(7), 3, options);
      expect(scalar.samples.X).toEqual(new Array(3).fill(testCase.expected));
      expect(scalar.samples.Y).toEqual(new Array(3).fill(testCase.expected * 2));
      expect(optimized.samples).toEqual(scalar.samples);
    }
  });

  it("does not consult a root provider when a higher-precedence source wins", () => {
    const { prepared } = precedenceFixture();
    const calls: string[] = [];
    const x = prepared.nodeById.get("X")!;
    const result = evaluatePreparedNode(x, {}, {
      realization: "stochastic",
      sampleIndex: 0,
      rng: createSeededRandomSource(1),
      overrides: { X: 5 },
      rootProvider: ({ nodeId }) => { calls.push(nodeId); return 9; }
    });
    expect(result).toMatchObject({ value: 5, source: "hard_override" });
    expect(calls).toEqual([]);
  });

  it("lets a source provider supply an equation node", () => {
    const { prepared } = precedenceFixture();
    expect(prepared.nodeById.get("Y")?.source).toBe("equation");
    const row = runPreparedCanonicalForward(prepared, createSeededRandomSource(2), 2, {
      rootProvider: ({ nodeId }) => nodeId === "Y" ? 17 : undefined
    });
    expect(row.samples.Y).toEqual([17, 17]);
  });

  it("returns optional edge traces and accepts a response proposal without duplicating structure", () => {
    const { prepared } = precedenceFixture();
    const x = prepared.nodeById.get("X")!;
    const y = prepared.nodeById.get("Y")!;
    const values: Record<string, number> = {};
    values.X = evaluatePreparedNode(x, values, {
      realization: "stochastic",
      sampleIndex: 0,
      rng: createSeededRandomSource(3),
      overrides: {}
    }).value;
    const stages: Array<{ stage: string; shift: number }> = [];
    const evaluated = evaluatePreparedNode(y, values, {
      realization: "stochastic",
      sampleIndex: 0,
      rng: createSeededRandomSource(3),
      overrides: {},
      traceContributions: true,
      proposal: ({ stage, shift }) => {
        stages.push({ stage, shift });
        return { value: 4, logWeight: -0.25, guided: true, possible: true };
      }
    });

    expect(stages).toEqual([{ stage: "response", shift: 2 }]);
    expect(evaluated).toMatchObject({
      value: 6,
      source: "equation",
      noise: null,
      proposal: { logWeight: -0.25, guided: true, possible: true }
    });
    expect(evaluated.contributions).toEqual([
      { edgeId: y.activeIncoming[0]!.edge.id, sourceId: "X", value: 2, absorbing: false }
    ]);
  });

  it("uses the explicit root provider for source-backed copulas in the conditioned scalar loop", () => {
    let document = parseModel(`dag {
      X1
      X2
      Selector
    }`).document;
    for (const id of ["X1", "X2", "Selector"]) {
      const node = document.graph.nodes.find((candidate) => candidate.id === id)!;
      node.variable = normalizeVariableModel({
        ...node.variable,
        simulation: { ...node.variable.simulation, sampleSize: 2000 }
      });
      document.simulation.nodes[id] = normalizeNodeMechanism({
        distribution: { kind: "normal", mean: 0, sd: 1 },
        noise: { kind: "constant", value: 0 }
      });
    }
    document.simulation.selections.Selector = {
      operator: "at_least",
      value: -100,
      upper: null,
      valueRef: null,
      upperRef: null,
      sampling: "rejection"
    };
    document = setCopulaBlock(document, {
      id: "joint",
      nodes: ["X1", "X2"],
      order: [0, 1],
      edges: [[simpleEdge("gaussian", 0.7)]],
      depth: 1
    });

    const result = runSimulation(document.graph, document.simulation);
    const xs = result.nodeStates.X1!.empirical.samples;
    const ys = result.nodeStates.X2!.empirical.samples;
    const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
    const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
    let covariance = 0;
    let varianceX = 0;
    let varianceY = 0;
    for (let index = 0; index < xs.length; index += 1) {
      const dx = xs[index]! - meanX;
      const dy = ys[index]! - meanY;
      covariance += dx * dy;
      varianceX += dx * dx;
      varianceY += dy * dy;
    }
    expect(result.conditioning.empiricalMethod).toBe("rejection");
    expect(covariance / Math.sqrt(varianceX * varianceY)).toBeGreaterThan(0.75);
  });
});
