import { describe, expect, it } from "vitest";
import { parseModel } from "../graph/parser";
import { analysisIntentFromLegacyGraph, createDefaultAnalysisPlan, withAnalysisPlan } from "../model/analysisPlan";
import { analyzeGraph, analyzeQuestionSpace } from "./graph";

describe("causal analysis", () => {
  it("recognizes sufficient adjustment in a confounding triangle", () => {
    const doc = parseModel(`dag {
      X [exposure]
      Y [outcome]
      Z [adjusted]
      Z -> X
      Z -> Y
      X -> Y
    }`).document;
    const report = analyzeGraph(doc.graph);
    expect(report.totalEffect.valid).toBe(true);
    expect(report.openBiasingPathCount).toBe(0);
  });

  it("flags unadjusted confounding", () => {
    const doc = parseModel(`dag {
      X [exposure]
      Y [outcome]
      Z
      Z -> X
      Z -> Y
      X -> Y
    }`).document;
    const report = analyzeGraph(doc.graph);
    expect(report.totalEffect.valid).toBe(false);
    expect(report.totalEffect.minimalSets).toContainEqual(["Z"]);
  });

  it("detects directed cycles", () => {
    const doc = parseModel(`dag {
      A -> B
      B -> C
      C -> A
    }`).document;
    expect(analyzeGraph(doc.graph).cycle).toEqual(["A", "B", "C", "A"]);
  });

  it("analyzes every exposure-outcome pair without collapsing outcomes into one set", () => {
    const doc = parseModel(`dag {
      X1 [exposure]
      X2 [exposure]
      Y1 [outcome]
      Y2 [outcome]
      Z
      Z -> X1
      Z -> Y1
      X1 -> Y1
      X1 -> Y2
      X2 -> Y1
      X2 -> Y2
    }`).document;
    const space = analyzeQuestionSpace(doc.graph);
    expect(space.pairs).toHaveLength(4);
    const pair = (exposure: string, outcome: string) => space.pairs.find((item) => item.exposure === exposure && item.outcome === outcome)!.analysis;
    expect(pair("X1", "Y1").totalEffect.valid).toBe(false);
    expect(pair("X1", "Y1").totalEffect.minimalSets).toContainEqual(["Z"]);
    expect(pair("X1", "Y2").totalEffect.valid).toBe(true);
    expect(pair("X2", "Y1").totalEffect.valid).toBe(true);
    expect(pair("X2", "Y2").totalEffect.valid).toBe(true);
    expect(doc.graph.nodes.filter((node) => node.roles.outcome).map((node) => node.id)).toEqual(["Y1", "Y2"]);
  });

  it("evaluates every pair with that pair's own analysis plan", () => {
    const doc = parseModel(`dag {
      X1 [exposure]
      X2 [exposure]
      Y [outcome]
      Z
      Z -> X1
      Z -> X2
      Z -> Y
      X1 -> Y
      X2 -> Y
    }`).document;
    const intent = withAnalysisPlan(
      analysisIntentFromLegacyGraph(doc.graph),
      createDefaultAnalysisPlan(doc.graph, { treatments: ["X1"], outcome: "Y" }, {
        kind: "adjusted",
        covariates: [{ nodeId: "Z", encoding: { kind: "native" } }]
      })
    );
    const space = analyzeQuestionSpace(doc.graph, intent);
    const pair = (exposure: string) => space.pairs.find((item) => item.exposure === exposure)!.analysis;
    expect(pair("X1").totalEffect.valid).toBe(true);
    expect(pair("X1").adjusted).toEqual(["Z"]);
    expect(pair("X2").totalEffect.valid).toBe(false);
    expect(pair("X2").adjusted).toEqual([]);
  });

  it("accepts a set-valued query for a grouped exposure regimen", () => {
    const doc = parseModel(`dag {
      A0 [exposure]
      A1 [exposure]
      Y [outcome]
      L
      L -> A0
      L -> A1
      L -> Y
      A0 -> Y
      A1 -> Y
    }`).document;
    const report = analyzeGraph(doc.graph, { exposures: ["A0", "A1"], outcomes: ["Y"] });
    expect(report.exposures).toEqual(["A0", "A1"]);
    expect(report.outcomes).toEqual(["Y"]);
    expect(report.totalEffect.minimalSets).toContainEqual(["L"]);
  });
});
