import { legacyExampleFixture } from "../../../../../packages/core/src/compatibility/fixtures/legacyExamples";
import { readFileSync } from "node:fs";
import { addEdge, addNode, adjustmentOverlap, analyzeAdjustment, analyzeGraph, analyzeQuestionSpace, applyDgpCommand, causalGraphProjection, cohortFromSimulationResult, createDefaultAnalysisPlan, createNode, csvFromDataset, deriveAdjustmentSpec, deriveAdjustmentSpecFromPlan, documentFromDataFrameV3, hydrateModelDocument, legacyComputationDocument, lookupDataset, observedAnalysisSample, parseCsvToDataFrame, relationSemantics, runSimulation } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { computeStructuralDiagnosis } from "./modules";
import { builtInDatasetDocument } from "../data/builtInDataset";
import { buildSimulationDerivedCache, pairDerivedSummary } from "../../shared/simulation/scatterStats";
import { computeBasicRelationSummary } from "./comparison/relationSummary";

// Independently reproduced with pinned NumPy/statsmodels, not app-generated snapshots.
// See scripts/generate-ihdp-reference.py and docs/ihdp-workshop.md for the specifications.
const ihdpReference = JSON.parse(readFileSync(new URL("../../../../../docs/ihdp-reference.json", import.meta.url), "utf8"));

it("uses all 747 paired IHDP observations in the diagnosis, group summaries, and estimator comparison", () => {
  const source = lookupDataset("ihdp")!;
  const csv = parseCsvToDataFrame(csvFromDataset("ihdp")!);
  for (const [index, column] of csv.columns.entries()) {
    expect(column.values).toEqual(source.rows.map(row => row[index]));
  }
  expect(source.asset?.sha256).toBe(ihdpReference.sources.cevae.sha256);
  expect(source.trueAte).toBeCloseTo(ihdpReference.true_ate_mu1_minus_mu0, 11);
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
    expect(output.metrics.find(metric => metric.label === "crude contrast")?.numericValue).toBeCloseTo(ihdpReference.crude.effect, 11);
    expect(output.metrics.find(metric => metric.label === "crude contrast")?.detail).toContain("747 observed rows");
    expect(output.metrics.find(metric => metric.label === "simulated do() benchmark")?.numericValue).toBeUndefined();
    const groups = pairDerivedSummary(buildSimulationDerivedCache(simulation), "treatment", "y_factual").binaryContinuousGroups;
    expect(groups.map(group => group.count)).toEqual([ihdpReference.control_count, ihdpReference.treated_count]);
    expect(groups[0]!.mean).toBeCloseTo(ihdpReference.crude.control, 11);
    expect(groups[1]!.mean).toBeCloseTo(ihdpReference.crude.treated, 11);
    const comparison = analyzeAdjustment(document, deriveAdjustmentSpec(document)!, cohortFromSimulationResult(simulation))!;
    expect(comparison.cohort.sampleSize).toBe(747);
    expect(comparison.estimates.find(estimate => estimate.id === "naive")?.estimate).toBeCloseTo(ihdpReference.crude.effect, 11);
  }
  expect(intent.data).toEqual(originalData);
});

it("identifies adjusted IHDP without treating row pairing as confounding, including saved imports", () => {
  const imported = builtInDatasetDocument("ihdp");
  const data = structuredClone(imported.data);
  const sample = observedAnalysisSample(imported, ["treatment", "y_factual"])!;
  const controls = Array.from({ length: 25 }, (_, index) => `x${index + 1}`);
  let graph = addEdge(imported.graph, "treatment", "y_factual", "directed");
  for (const id of controls) {
    graph = addEdge(addEdge(graph, id, "treatment", "directed"), id, "y_factual", "directed");
  }
  const added = applyDgpCommand(imported, { kind: "replace_graph", graph });
  if (!added.ok) throw new Error(added.conflict.message);
  const question = { treatments: ["treatment"], outcome: "y_factual" };
  const plan = createDefaultAnalysisPlan(graph, question, {
    kind: "adjusted", covariates: controls.map(nodeId => ({ nodeId, encoding: { kind: "native" } }))
  });
  // This reference exercises the explicitly retained legacy nuisance estimators.
  plan.modelSource = "legacy";
  added.document.analysis = {
    questionSpace: { exposureCandidates: ["treatment"], outcomeCandidates: ["y_factual"] }, plans: [plan]
  };
  const saved = structuredClone(added.document);
  // Previous imports asserted every row-selector edge as causal. Refreshing an existing
  // workspace must fix its analysis without rewriting its data or losing authored arrows.
  for (const edge of imported.graph.edges) {
    saved.metadata.causal.edgeAssertions[edge.id] = {
      origin: "user_authored", support: "none", certainty: "asserted", sourceIds: []
    };
  }
  const restored = hydrateModelDocument(JSON.parse(JSON.stringify(saved)))!.document;
  for (const intent of [added.document, restored]) {
    const document = legacyComputationDocument(intent, question);
    const projected = causalGraphProjection(intent, document.graph);
    const report = analyzeQuestionSpace(projected, intent.analysis).pairs[0]!.analysis;
    expect(projected.edges).toHaveLength(51);
    expect(report.biasingPaths).toEqual([]);
    expect(report.totalEffect.valid).toBe(true);
    const crude = analyzeQuestionSpace(projected, {
      ...intent.analysis, plans: [{ ...plan, view: { kind: "crude" } }]
    }).pairs[0]!.analysis;
    expect(crude.openBiasingPathCount).toBe(25);
    expect(crude.totalEffect.valid).toBe(false);
    for (const edge of imported.graph.edges) expect(relationSemantics(intent, edge.id).causal).toBe(false);
    expect(intent.data).toEqual(data);
    expect(observedAnalysisSample(intent, question.treatments.concat(question.outcome))).toEqual(sample);
    const comparison = analyzeAdjustment(document, deriveAdjustmentSpecFromPlan(document, plan)!, cohortFromSimulationResult(sample))!;
    expect(comparison.estimates.find(item => item.id === "naive")!.estimate).toBeCloseTo(ihdpReference.crude.effect, 11);
    const regression = comparison.estimates.find(item => item.id === "outcome_regression")!;
    expect(regression.estimate).toBeCloseTo(ihdpReference.ols.effect, 11);
    expect(regression.arms[0].mean).toBeCloseTo(ihdpReference.ols.treated, 11);
    expect(regression.arms[1].mean).toBeCloseTo(ihdpReference.ols.control, 11);
    if (intent === restored) {
      const cohort = cohortFromSimulationResult(sample);
      const explicit = deriveAdjustmentSpecFromPlan(document, { ...plan, propensityPseudocount: 0.5 })!;
      const smoothed = analyzeAdjustment(document, explicit, cohort)!;
      // Smoothing changes propensity support, not the requested outcome regression.
      expect(smoothed.estimates.find(item => item.id === "outcome_regression")!.estimate).toBe(regression.estimate);
      const rawOverlap = adjustmentOverlap(document, deriveAdjustmentSpecFromPlan(document, plan)!, cohort)!;
      const smoothOverlap = adjustmentOverlap(document, explicit, cohort)!;
      const boundary = (values: number[]) => values.filter(p => p === 0 || p === 1).length;
      expect(boundary([...rawOverlap.treatedPropensities, ...rawOverlap.controlPropensities])).toBe(723);
      expect(boundary([...smoothOverlap.treatedPropensities, ...smoothOverlap.controlPropensities])).toBe(0);
      expect(comparison.estimates.find(item => item.id === "ipw")!.diagnostics.join(" ")).toContain("smoothing off");
      expect(smoothed.estimates.find(item => item.id === "ipw")!.diagnostics.join(" ")).toContain("0.5");
    }
    const output = computeStructuralDiagnosis({ document, analysis: report, simulation: sample, sampleSource: "observed" })!;
    expect(output.badge).toBe("identified");
  }
  // An actual authored latent common cause must still block identification.
  const latentGraph = addNode(restored.graph, createNode("U", { x: 0, y: 0 }, { latent: true }));
  const withLatent = applyDgpCommand(restored, {
    kind: "replace_graph", graph: addEdge(addEdge(latentGraph, "U", "treatment", "directed"), "U", "y_factual", "directed")
  });
  if (!withLatent.ok) throw new Error(withLatent.conflict.message);
  const confounded = analyzeQuestionSpace(causalGraphProjection(withLatent.document), withLatent.document.analysis).pairs[0]!.analysis;
  expect(confounded.biasingPaths).toEqual([["treatment", "U", "y_factual"]]);
  expect(confounded.totalEffect.valid).toBe(false);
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
    const document = legacyExampleFixture("lords-paradox");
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
    const document = legacyExampleFixture("policy-event-study");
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
