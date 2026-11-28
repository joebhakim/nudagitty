import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { topologicalOrder } from "../analysis/graph";
import { registerRuntimeDataset } from "../data/registry";
import { defaultEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import { parseModel } from "../graph/parser";
import { createSeededRandomSource } from "../stats/distributions";
import type { EdgeMechanism, NodeDistribution } from "./types";
import type { LegacyGraphDocument } from "../compatibility/types";
import { compileModel, runCompiledForward } from "./compiled";
import type { ForwardIntervention } from "./forward";
import { runInterpretedForward } from "./forward";

interface TrackedRng {
  next: () => number;
  calls: () => number;
}

interface SampleFingerprint {
  wholeRun: string;
  byNode: Record<string, string>;
}

function trackedSeededRng(seed: number): TrackedRng {
  const source = createSeededRandomSource(seed);
  let calls = 0;
  return {
    next: () => {
      calls += 1;
      return source();
    },
    calls: () => calls
  };
}

function updateUint32(hash: ReturnType<typeof createHash>, value: number): void {
  const bytes = Buffer.allocUnsafe(4);
  bytes.writeUInt32LE(value >>> 0);
  hash.update(bytes);
}

function updateText(hash: ReturnType<typeof createHash>, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  updateUint32(hash, bytes.length);
  hash.update(bytes);
}

function updateFloat64Array(hash: ReturnType<typeof createHash>, values: number[]): void {
  updateUint32(hash, values.length);
  const bytes = Buffer.allocUnsafe(values.length * 8);
  for (let index = 0; index < values.length; index += 1) bytes.writeDoubleLE(values[index] ?? Number.NaN, index * 8);
  hash.update(bytes);
}

function sampleFingerprint(order: string[], samples: Record<string, number[]>): SampleFingerprint {
  const whole = createHash("sha256");
  whole.update("nudagitty-forward-v1\0");
  updateUint32(whole, order.length);
  const byNode: Record<string, string> = {};
  for (const id of order) {
    const values = samples[id] ?? [];
    const node = createHash("sha256");
    node.update("nudagitty-forward-node-v1\0");
    updateText(node, id);
    updateFloat64Array(node, values);
    byNode[id] = node.digest("hex");
    updateText(whole, id);
    updateFloat64Array(whole, values);
  }
  return { wholeRun: whole.digest("hex"), byNode };
}

function rngTailFingerprint(rng: TrackedRng, count = 8): { calls: number; tail: string } {
  const calls = rng.calls();
  const hash = createHash("sha256");
  hash.update("nudagitty-rng-tail-v1\0");
  const values = Array.from({ length: count }, () => rng.next());
  updateFloat64Array(hash, values);
  return { calls, tail: hash.digest("hex") };
}

function firstSampleDifference(order: string[], left: Record<string, number[]>, right: Record<string, number[]>): string {
  for (const id of order) {
    const a = left[id] ?? [];
    const b = right[id] ?? [];
    if (a.length !== b.length) return `${id}: sample count ${a.length} !== ${b.length}`;
    for (let index = 0; index < a.length; index += 1) {
      if (!Object.is(a[index], b[index])) return `${id}[${index}]: interpreted=${String(a[index])}, optimized=${String(b[index])}`;
    }
  }
  return "fingerprints differ but no numeric difference was found";
}

function expectForwardParity(
  document: LegacyGraphDocument,
  options: { sampleCount?: number; seed?: number; interpretedIntervention?: ForwardIntervention; compiledIntervention?: ForwardIntervention } = {}
): SampleFingerprint {
  const order = topologicalOrder(document.graph);
  if (!order) throw new Error("parity fixture must be acyclic");
  const compiled = compileModel(document.graph, document.simulation, order);
  if (!compiled) throw new Error("parity fixture unexpectedly declined optimized execution");
  const sampleCount = options.sampleCount ?? 256;
  const slowRng = trackedSeededRng(options.seed ?? 0x51a7);
  const fastRng = trackedSeededRng(options.seed ?? 0x51a7);
  const slow = runInterpretedForward(document.graph, document.simulation, order, slowRng.next, sampleCount, options.interpretedIntervention);
  const fast = runCompiledForward(compiled, document.simulation, fastRng.next, sampleCount, options.compiledIntervention);
  const slowFingerprint = sampleFingerprint(order, slow.samples);
  const fastFingerprint = sampleFingerprint(order, fast.samples);
  if (slowFingerprint.wholeRun !== fastFingerprint.wholeRun) {
    throw new Error(`forward sample parity failed: ${firstSampleDifference(order, slow.samples, fast.samples)}`);
  }
  expect(fastFingerprint).toEqual(slowFingerprint);
  expect(fast.lastValues).toEqual(slow.lastValues);
  expect(rngTailFingerprint(fastRng)).toEqual(rngTailFingerprint(slowRng));
  return slowFingerprint;
}

function simpleEdgeDocument(mechanism: EdgeMechanism): LegacyGraphDocument {
  const document = parseModel(`dag {
    X
    Y
    X -> Y
  }`).document;
  document.simulation.nodes.X = normalizeNodeMechanism({ distribution: { kind: "constant", value: 1.75 }, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.Y = normalizeNodeMechanism({ intercept: 0.25, noise: { kind: "normal", mean: 0, sd: 0.2 } });
  document.simulation.edges[document.graph.edges[0]!.id] = mechanism;
  return document;
}

function responseFamilyDocument(): LegacyGraphDocument {
  const document = parseModel(`dag {
    X
    Z
    Y
    B
    C
    O
    K
    P
    R
    X -> Y
    Z -> Y
    X -> B
    X -> C
    Z -> O
    X -> K
    X -> P
    Z -> R
  }`).document;
  const node = (id: string) => document.graph.nodes.find((candidate) => candidate.id === id)!;
  node("B").variable = normalizeVariableModel({ ...node("B").variable, valueType: "binary", categories: ["no", "yes"] });
  node("C").variable = normalizeVariableModel({ ...node("C").variable, valueType: "count" });
  node("O").variable = normalizeVariableModel({ ...node("O").variable, valueType: "ordinal", categories: ["low", "mid", "high"] });
  node("K").variable = normalizeVariableModel({ ...node("K").variable, valueType: "categorical", categories: ["a", "b", "c"] });
  node("P").variable = normalizeVariableModel({ ...node("P").variable, valueType: "positive" });
  node("R").variable = normalizeVariableModel({ ...node("R").variable, valueType: "proportion" });

  document.simulation.nodes.X = normalizeNodeMechanism({ distribution: { kind: "normal", mean: 0.4, sd: 1.1 }, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.Z = normalizeNodeMechanism({ distribution: { kind: "uniform", min: -1, max: 2 }, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.Y = normalizeNodeMechanism({
    intercept: 0.3,
    noise: { kind: "normal", mean: 0, sd: 0.4 },
    interactions: [
      { id: "xz", kind: "product", left: "X", right: "Z", coefficient: 0.25 },
      { id: "x-gated-z", kind: "smooth_gated", source: "X", gate: "Z", coefficient: -0.2, threshold: 0.4, steepness: 3 }
    ]
  });
  document.simulation.nodes.B = normalizeNodeMechanism({ intercept: -0.2, noise: { kind: "constant", value: 0 }, combiner: "bernoulli_logit" });
  document.simulation.nodes.C = normalizeNodeMechanism({ intercept: Math.log(2), noise: { kind: "constant", value: 0 }, combiner: "poisson_log" });
  document.simulation.nodes.O = normalizeNodeMechanism({ intercept: 0.1, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.K = normalizeNodeMechanism({ intercept: -0.1, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.P = normalizeNodeMechanism({ intercept: 0.2, noise: { kind: "normal", mean: 0, sd: 0.1 }, combiner: "gamma_log" });
  document.simulation.nodes.R = normalizeNodeMechanism({ intercept: -0.1, noise: { kind: "normal", mean: 0, sd: 0.05 }, combiner: "bounded_logistic" });

  for (const edge of document.graph.edges) {
    const coefficient = edge.target === "Y" ? (edge.source === "X" ? 0.6 : -0.35) : 0.2;
    document.simulation.edges[edge.id] = { ...defaultEdgeMechanism(), coefficient };
  }
  return document;
}

function rootDistributionDocument(): LegacyGraphDocument {
  const distributions: NodeDistribution[] = [
    { kind: "constant", value: 2 },
    { kind: "normal", mean: 1, sd: 0.5 },
    { kind: "lognormal", meanLog: 0.2, sdLog: 0.4 },
    { kind: "uniform", min: -2, max: 3 },
    { kind: "bernoulli", p: 0.35 },
    { kind: "poisson", lambda: 3 },
    { kind: "beta", alpha: 2, beta: 5 },
    { kind: "laplace", mean: 0, scale: 1.2 },
    { kind: "student_t", mean: 0, scale: 1, df: 7 },
    { kind: "gamma", shape: 2.5, scale: 0.7 },
    { kind: "exponential", rate: 1.4 },
    { kind: "categorical", weights: [1, 2, 4] }
  ];
  const document = parseModel(`dag { ${distributions.map((_, index) => `D${index}`).join(" ")} }`).document;
  distributions.forEach((distribution, index) => {
    document.simulation.nodes[`D${index}`] = normalizeNodeMechanism({ distribution, noise: { kind: "constant", value: 0 } });
  });
  return document;
}

function absorbingDocument(): LegacyGraphDocument {
  const document = parseModel(`dag {
    Earlier
    Later
    Earlier -> Later
  }`).document;
  for (const id of ["Earlier", "Later"]) {
    const node = document.graph.nodes.find((candidate) => candidate.id === id)!;
    node.variable = normalizeVariableModel({ ...node.variable, valueType: "binary", categories: ["no", "yes"] });
  }
  document.simulation.nodes.Earlier = normalizeNodeMechanism({ distribution: { kind: "bernoulli", p: 0.3 }, noise: { kind: "constant", value: 0 } });
  document.simulation.nodes.Later = normalizeNodeMechanism({ intercept: Math.log(0.2 / 0.8), noise: { kind: "constant", value: 0 }, combiner: "bernoulli_logit" });
  document.simulation.edges[document.graph.edges[0]!.id] = { ...defaultEdgeMechanism("absorbing") };
  return document;
}

function replayDocument(): LegacyGraphDocument {
  const document = parseModel(`dag {
    Row
    Continuous
    Binary
    Count
    Ordinal
    Category
    Row -> Continuous
    Row -> Binary
    Row -> Count
    Row -> Ordinal
    Row -> Category
  }`).document;
  const dataset = {
    name: "forward-parity-replay",
    source: "test fixture",
    columns: ["continuous", "binary", "count", "ordinal", "category"],
    rows: [
      [1.25, 0, 0, 0, 2],
      [-3.5, 1, 7, 2, 0],
      [9.75, 1, 2, 1, 1],
      [4.5, 0, 11, 2, 2]
    ],
    covariates: ["continuous", "binary", "count", "ordinal", "category"]
  };
  registerRuntimeDataset(dataset.name, dataset);
  document.simulation.datasets = { [dataset.name]: dataset };
  document.graph.nodes.find((node) => node.id === "Row")!.roles.latent = true;
  document.simulation.nodes.Row = normalizeNodeMechanism({ distribution: { kind: "uniform", min: 0, max: dataset.rows.length }, noise: { kind: "constant", value: 0 } });
  const types = {
    Continuous: ["continuous", []],
    Binary: ["binary", ["no", "yes"]],
    Count: ["count", []],
    Ordinal: ["ordinal", ["low", "mid", "high"]],
    Category: ["categorical", ["a", "b", "c"]]
  } as const;
  Object.entries(types).forEach(([id, [valueType, categories]], dataColumn) => {
    const graphNode = document.graph.nodes.find((candidate) => candidate.id === id)!;
    graphNode.variable = normalizeVariableModel({ ...graphNode.variable, valueType, categories: [...categories] });
    document.simulation.nodes[id] = normalizeNodeMechanism({ intercept: 99, noise: { kind: "normal", mean: 0, sd: 8 }, combiner: valueType === "binary" ? "bernoulli_logit" : "additive" });
    const edge = document.graph.edges.find((candidate) => candidate.target === id)!;
    document.simulation.edges[edge.id] = { ...defaultEdgeMechanism("table_lookup"), dataset: dataset.name, dataColumn };
  });
  return document;
}

function interventionDocument(): LegacyGraphDocument {
  const document = parseModel(`dag {
    L0
    A0
    L1
    A1
    Y
    L0 -> A0
    L0 -> L1
    A0 -> L1
    L1 -> A1
    A0 -> Y
    A1 -> Y
    L1 -> Y
  }`).document;
  document.simulation.nodes.L0 = normalizeNodeMechanism({ distribution: { kind: "normal", mean: 0, sd: 1 }, noise: { kind: "constant", value: 0 } });
  for (const id of ["A0", "L1", "A1", "Y"]) {
    document.simulation.nodes[id] = normalizeNodeMechanism({ intercept: 0.1, noise: { kind: "normal", mean: 0, sd: 0.3 } });
  }
  for (const edge of document.graph.edges) document.simulation.edges[edge.id] = { ...defaultEdgeMechanism(), coefficient: 0.4 };
  return document;
}

describe("interpreted and optimized forward execution", () => {
  it("is byte-identical across every root distribution", () => {
    expectForwardParity(rootDistributionDocument(), { sampleCount: 256, seed: 0xd157 });
  });

  it("is byte-identical across every compiled edge mechanism", () => {
    const cases: EdgeMechanism[] = [
      { ...defaultEdgeMechanism("linear"), coefficient: 1.2 },
      { ...defaultEdgeMechanism("absorbing") },
      { ...defaultEdgeMechanism("threshold"), threshold: 1, low: -2, high: 3 },
      { ...defaultEdgeMechanism("smooth_threshold"), threshold: 1, scale: 2, steepness: 3 },
      { ...defaultEdgeMechanism("saturating"), scale: 2, steepness: 1.5, midpoint: 0.5 },
      { ...defaultEdgeMechanism("quadratic"), beta1: 0.4, beta2: -0.2 },
      { ...defaultEdgeMechanism("piecewise_linear"), points: [{ x: 0, y: -1 }, { x: 1, y: 2 }, { x: 3, y: 4 }] },
      { ...defaultEdgeMechanism("hill_emax"), baseline: 0.2, maxEffect: 3, ec50: 1, exponent: 2 },
      { ...defaultEdgeMechanism("log_linear"), baseline: 0.1, coefficient: 0.8, offset: 1 },
      { ...defaultEdgeMechanism("power_law"), baseline: -0.2, coefficient: 1.1, scale: 2, exponent: 1.5, offset: 0 },
      { ...defaultEdgeMechanism("monotone_spline"), points: [{ x: 0, y: 0 }, { x: 1, y: 1.5 }, { x: 3, y: 2 }] }
    ];
    for (const mechanism of cases) expectForwardParity(simpleEdgeDocument(mechanism), { sampleCount: 64, seed: 9041 });
  });

  it("hashes identical raw rows for compiled response families and interactions", () => {
    expectForwardParity(responseFamilyDocument(), { sampleCount: 4096, seed: 0x71ce });
  });

  it("is byte-identical for absorbing binary outcomes", () => {
    const document = absorbingDocument();
    expectForwardParity(document, { sampleCount: 512, seed: 0xab50 });
  });

  it("is byte-identical when disabled edges and hard overrides bypass ordinary generation", () => {
    const document = simpleEdgeDocument({ ...defaultEdgeMechanism(), coefficient: 100, enabled: false });
    document.simulation.overrides.X = -4;
    expectForwardParity(document, { sampleCount: 128, seed: 0xd0 });
  });

  it("coerces off-support discrete hard overrides identically", () => {
    const document = responseFamilyDocument();
    document.simulation.overrides.C = -2.4;
    document.simulation.overrides.O = 9;
    document.simulation.overrides.K = 1.6;
    expectForwardParity(document, { sampleCount: 128, seed: 0xd15c });
  });

  it("coerces off-support discrete dynamic interventions identically", () => {
    const document = responseFamilyDocument();
    const intervention: ForwardIntervention = ({ nodeId }) => {
      if (nodeId === "C") return 3.6;
      if (nodeId === "O") return -2;
      if (nodeId === "K") return 99;
      return undefined;
    };
    expectForwardParity(document, {
      sampleCount: 128,
      seed: 0xd1a,
      interpretedIntervention: intervention,
      compiledIntervention: intervention
    });
  });

  it("hashes identical raw replay rows for every compiled replay family", () => {
    expectForwardParity(replayDocument(), { sampleCount: 4096, seed: 0x5eed });
  });

  it("passes a clean current-row prefix to dynamic interventions in both backends", () => {
    const document = interventionDocument();
    const slowContexts: string[] = [];
    const fastContexts: string[] = [];
    const makeIntervention = (contexts: string[]): ForwardIntervention => ({ nodeId, sampleIndex, values }) => {
      contexts.push(`${sampleIndex}:${nodeId}:${Object.keys(values).join(",")}`);
      if (nodeId === "A0") return 1;
      if (nodeId === "A1") return (values.L1 ?? 0) > 0 ? 1 : 0;
      return undefined;
    };
    expectForwardParity(document, {
      sampleCount: 64,
      seed: 0x1a71,
      interpretedIntervention: makeIntervention(slowContexts),
      compiledIntervention: makeIntervention(fastContexts)
    });
    expect(fastContexts).toEqual(slowContexts);
    expect(fastContexts.find((entry) => entry.startsWith("1:L0:"))).toBe("1:L0:");
  });
});
