import { analyzeAdjustment, analyzeGraph, cohortFromSimulationResult, deriveAdjustmentSpec, documentFromDataFrameV3, legacyComputationDocument, legacyExampleDocument, observedAnalysisSample, parseCsvToDataFrame, runSimulation } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { computeStructuralDiagnosis } from "./modules";
import { builtInDatasetDocument } from "../data/builtInDataset";
import { buildSimulationDerivedCache, pairDerivedSummary } from "../../shared/simulation/scatterStats";
import { computeBasicRelationSummary } from "./comparison/relationSummary";

it("uses all 747 paired IHDP observations in the diagnosis, group summaries, and estimator comparison", () => {
  const intent = builtInDatasetDocument("ihdp");
  const originalData = structuredClone(intent.data);
  for (const seed of [1, 827]) {
    intent.scenario.seed = seed;
    intent.scenario.generatedRows = 80;
    intent.scenario.overrides.treatment = 0;
    const document = legacyComputationDocument(intent);
    document.graph.nodes.find(node => node.id === "treatment")!.roles.exposure = true;
    document.graph.nodes.find(node => node.id === "y_factual")!.roles.outcome = true;
    const simulation = observedAnalysisSample(intent, ["treatment", "y_factual"])!;
    const analysis = analyzeGraph(document.graph);
    const output = computeStructuralDiagnosis({ document, analysis, simulation, sampleSource: "observed" })!;
    expect(output.metrics.find(metric => metric.label === "crude contrast")?.numericValue).toBeCloseTo(4.0211197948, 8);
    expect(output.metrics.find(metric => metric.label === "crude contrast")?.detail).toContain("747 observed rows");
    expect(output.metrics.find(metric => metric.label === "simulated do() benchmark")?.numericValue).toBeUndefined();
    const groups = pairDerivedSummary(buildSimulationDerivedCache(simulation), "treatment", "y_factual").binaryContinuousGroups;
    expect(groups.map(group => group.count)).toEqual([608, 139]);
    expect(groups[0]!.mean).toBeCloseTo(2.4112981908, 8);
    expect(groups[1]!.mean).toBeCloseTo(6.4324179856, 8);
    const comparison = analyzeAdjustment(document, deriveAdjustmentSpec(document)!, cohortFromSimulationResult(simulation))!;
    expect(comparison.cohort.sampleSize).toBe(747);
    expect(comparison.estimates.find(estimate => estimate.id === "naive")?.estimate).toBeCloseTo(4.0211197948, 8);
  }
  expect(intent.data).toEqual(originalData);
});

it("compares selected observations with the original full table, even with a model intervention active", () => {
  const intent = documentFromDataFrameV3(parseCsvToDataFrame("t,y,z\n0,10,0\n0,20,1\n1,30,0\n1,80,1"));
  const unselectedObservations = observedAnalysisSample(intent, ["t", "y"])!;
  intent.scenario.overrides.t = 0;
  intent.scenario.selections.z = { operator: "at_least", value: 1, upper: null, valueRef: null, upperRef: null, sampling: "auto" };
  const document = legacyComputationDocument(intent);
  document.graph.nodes.find(node => node.id === "t")!.roles.exposure = true;
  document.graph.nodes.find(node => node.id === "y")!.roles.outcome = true;
  const simulation = observedAnalysisSample(intent, ["t", "y"])!;
  const output = computeBasicRelationSummary({
    analysis: analyzeGraph(document.graph), document, simulation, unselectedObservations, sampleSource: "observed", moduleId: null
  }, null, buildSimulationDerivedCache(simulation), null)!;
  expect(output.observed.label).toBe("Selected sample");
  expect(output.observed.numericValue).toBe(60);
  expect(output.comparison?.numericValue).toBe(40);
  expect(simulation.conditioning.acceptedSamples).toBe(2);
  expect(simulation.conditioning.totalSamples).toBe(4);
});

describe("computeStructuralDiagnosis on Lord's paradox", () => {
  it("reads the gain-score pattern as an estimand split (Lord's), not generic confounding", () => {
    const document = legacyExampleDocument("lords-paradox");
    if (!document) throw new Error("missing");
    const simulation = runSimulation(document.graph, document.simulation);
    const analysis = analyzeGraph(document.graph);
    const out = computeStructuralDiagnosis({ analysis, document, simulation });
    if (!out) throw new Error("no diagnosis");

    // gain-score pattern detected (Pretest shares the Posttest unit) => estimand split
    expect(out.badge).toBe("estimand split");
    const labels = out.metrics.map((metric) => metric.label);
    expect(labels).toContain("crude contrast");
    expect(labels).toContain("simulated do() benchmark");
    expect(labels).toContain("change-score (gain)");
    expect(out.conclusion).toContain("Lord's paradox");
    expect(out.conclusion).toContain("change score");
    // The result keeps the target and next action, not a machine-role dump.
    const bullets = Object.fromEntries(out.bullets.map((bullet) => [bullet.label, bullet.text]));
    expect(bullets.Estimand).toContain("pretest score");
    expect(bullets.Action).toContain("Choose the estimand");
    expect(bullets.Structure).toBeUndefined();
  });

  it("does not claim partial adjustment identifies the policy example", () => {
    const document = legacyExampleDocument("policy-event-study");
    if (!document) throw new Error("missing");
    const simulation = runSimulation(document.graph, document.simulation);
    const analysis = analyzeGraph(document.graph);
    const out = computeStructuralDiagnosis({ analysis, document, simulation });
    if (!out) throw new Error("no diagnosis");

    expect(analysis.totalEffect.valid).toBe(false);
    expect(out.badge).toBe("not identified");
    expect(out.conclusion).toContain("Effect not identified");
    expect(out.conclusion).not.toContain("Adjusting identifies");
    expect(out.metrics.map((metric) => metric.label)).toContain("simulated do() benchmark");
    const bullets = Object.fromEntries(out.bullets.map((bullet) => [bullet.label, bullet.text]));
    expect(bullets.Estimand).toContain("donor pool quality");
    expect(bullets.Action).toContain("current set");
  });
});
