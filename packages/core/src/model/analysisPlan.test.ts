import { describe, expect, it } from "vitest";
import { createNode } from "../graph/index";
import { legacyComputationDocument } from "../compatibility/computationDocument";
import { createModelDocument } from "./document";
import type { GraphModel } from "../graph/types";
import {
  analysisIntentFromLegacyGraph,
  analysisPlanForQuestion,
  analysisQuestions,
  createDefaultAnalysisPlan,
  normalizeAnalysisIntent,
  projectAnalysisIntentToGraph,
  renameAnalysisNode,
  stripLegacyAnalysisRoles,
  validateAnalysisIntent,
  withAnalysisPlan,
  withQuestionMembership
} from "./analysisPlan";

function graph(): GraphModel {
  const x = createNode("X", { x: 0, y: 0 }, { exposure: true });
  const m = createNode("M", { x: 100, y: 0 });
  const y = createNode("Y", { x: 200, y: 0 }, { outcome: true });
  const u = createNode("U", { x: 100, y: -100 }, { latent: true });
  return { kind: "dag", nodes: [x, m, y, u], edges: [] };
}

describe("analysis intent", () => {
  it("defaults new questions to canvas models while preserving saved legacy choices", () => {
    const model = graph();
    const question = { treatments: ["X"], outcome: "Y" };
    const questionSpace = { exposureCandidates: ["X"], outcomeCandidates: ["Y"] };
    const fresh = { questionSpace, plans: [] };
    expect(analysisPlanForQuestion(fresh, question, model).modelSource).toBe("canvas");
    expect(normalizeAnalysisIntent(fresh, model).plans[0]?.modelSource).toBe("canvas");
    expect(analysisIntentFromLegacyGraph(model).plans[0]?.modelSource).toBe("legacy");
    const oldPlan = createDefaultAnalysisPlan(model, question);
    delete oldPlan.modelSource;
    const restored = normalizeAnalysisIntent({ questionSpace, plans: [oldPlan] }, model);
    expect(restored.plans[0]?.modelSource).toBe("legacy");
    const canvas = withAnalysisPlan(restored, { ...oldPlan, modelSource: "canvas", ipwNormalization: "horvitz_thompson", propensityPseudocount: .5 });
    expect(normalizeAnalysisIntent(renameAnalysisNode(canvas, "M", "Z"), model).plans[0]).toMatchObject({
      modelSource: "canvas", ipwNormalization: "horvitz_thompson", propensityPseudocount: .5
    });
  });

  it("leaves an unspecified causal question empty and displays only declared endpoint roles", () => {
    const document = createModelDocument(stripLegacyAnalysisRoles(graph()));
    const project = () => legacyComputationDocument(document).graph;
    expect(project().nodes.every(node => !node.roles.exposure && !node.roles.outcome)).toBe(true);
    document.analysis = withQuestionMembership(document.analysis, "Y", "outcome", true);
    expect(project().nodes.find(node => node.id === "Y")?.roles.outcome).toBe(true);
    expect(project().nodes.every(node => !node.roles.exposure)).toBe(true);
    document.analysis = withQuestionMembership(document.analysis, "X", "exposure", true);
    expect(project().nodes.find(node => node.id === "X")?.roles.exposure).toBe(true);
    document.analysis = withQuestionMembership(document.analysis, "Y", "outcome", false);
    expect(project().nodes.every(node => !node.roles.outcome)).toBe(true);
  });

  it("builds the cross-product of candidate endpoints without self-questions", () => {
    let intent = analysisIntentFromLegacyGraph(graph());
    intent = withQuestionMembership(intent, "M", "exposure", true);
    intent = withQuestionMembership(intent, "M", "outcome", true);
    expect(analysisQuestions(intent)).toEqual([
      { treatments: ["X"], outcome: "Y" },
      { treatments: ["X"], outcome: "M" },
      { treatments: ["M"], outcome: "Y" }
    ]);
  });

  it("stores a complete plan for every pair, including crude views", () => {
    const model = graph();
    const intent = analysisIntentFromLegacyGraph(model);
    const question = analysisQuestions(intent)[0]!;
    const covariates = [{ nodeId: "M", encoding: { kind: "native" as const } }];
    const adjustedPlan = createDefaultAnalysisPlan(model, question, { kind: "adjusted", covariates });
    const adjusted = withAnalysisPlan(intent, adjustedPlan);
    expect(adjusted.plans).toHaveLength(1);
    expect(analysisPlanForQuestion(adjusted, question, model).view.kind).toBe("adjusted");
    const crude = withAnalysisPlan(adjusted, createDefaultAnalysisPlan(model, question));
    expect(crude.plans).toHaveLength(1);
    expect(crude.plans[0]?.view.kind).toBe("crude");
    expect(crude.plans[0]?.propensityPseudocount).toBe(0);
    const explicit = withAnalysisPlan(intent, { ...adjustedPlan, propensityPseudocount: 0.5 });
    expect(normalizeAnalysisIntent(JSON.parse(JSON.stringify(explicit)), model).plans[0]?.propensityPseudocount).toBe(0.5);
    const implicit = { ...adjustedPlan };
    delete implicit.propensityPseudocount;
    expect(normalizeAnalysisIntent(withAnalysisPlan(intent, implicit), model).plans[0]?.propensityPseudocount).toBe(0);
  });

  it("rejects endpoints and latent nodes as empirical controls", () => {
    const model = graph();
    const intent = analysisIntentFromLegacyGraph(model);
    const question = analysisQuestions(intent)[0]!;
    const covariates = [
      { nodeId: "X", encoding: { kind: "native" as const } },
      { nodeId: "U", encoding: { kind: "native" as const } }
    ];
    const invalid = {
      ...intent,
      plans: [createDefaultAnalysisPlan(model, question, { kind: "adjusted", covariates })]
    };
    expect(validateAnalysisIntent(invalid, model).map((item) => item.code)).toEqual(["endpoint_overlap", "latent_control"]);
  });

  it("projects one pair plan into the legacy graph at the compatibility boundary", () => {
    const base = graph();
    const question = { treatments: ["X"], outcome: "Y" };
    const intent = withAnalysisPlan(analysisIntentFromLegacyGraph(base), createDefaultAnalysisPlan(base, question, {
        kind: "stratified",
        by: [{ nodeId: "M", encoding: { kind: "bins", cutpoints: [0, 1] } }]
    }));
    const projected = projectAnalysisIntentToGraph(base, intent, question, []);
    const m = projected.nodes.find((node) => node.id === "M")!;
    expect(m.roles.adjusted).toBe(true);
    expect(m.variable.adjustment).toMatchObject({ method: "bins", cutpoints: [0, 1], standardize: false });
    expect(base.nodes.find((node) => node.id === "M")!.roles.adjusted).toBe(false);
  });

  it("renames every question and plan reference together", () => {
    const model = graph();
    const question = { treatments: ["X"], outcome: "Y" };
    const intent = withAnalysisPlan(analysisIntentFromLegacyGraph(model), createDefaultAnalysisPlan(model, question, { kind: "instrumental", instrument: "M" }));
    const renamed = renameAnalysisNode(intent, "M", "Z");
    expect(renamed.plans[0]?.view).toEqual({ kind: "instrumental", instrument: "Z" });
    expect(renameAnalysisNode(renamed, "X", "A").plans[0]?.treatments).toEqual(["A"]);
  });

  it("keeps outcome models independent across exposure-outcome pairs", () => {
    const model = graph();
    const expanded = normalizeAnalysisIntent({
      questionSpace: {
        exposureCandidates: ["X", "M"],
        outcomeCandidates: ["Y"]
      },
      plans: []
    }, model);
    const xQuestion = { treatments: ["X"], outcome: "Y" };
    const mQuestion = { treatments: ["M"], outcome: "Y" };
    const xPlan = analysisPlanForQuestion(expanded, xQuestion, model);
    const changed = withAnalysisPlan(expanded, {
      ...xPlan,
      outcomeModelSpec: {
        ...xPlan.outcomeModelSpec,
        terms: xPlan.outcomeModelSpec.terms.map((term) => term.role === "exposure" ? { ...term, basis: { kind: "quadratic" as const } } : term)
      }
    });
    expect(analysisPlanForQuestion(changed, xQuestion, model).outcomeModelSpec.terms.find((term) => term.role === "exposure")?.basis).toEqual({ kind: "quadratic" });
    expect(analysisPlanForQuestion(changed, mQuestion, model).outcomeModelSpec.terms.find((term) => term.role === "exposure")?.basis).not.toEqual({ kind: "quadratic" });
  });

  it("keeps analysis decoration out of the persisted authoring graph", () => {
    const stripped = stripLegacyAnalysisRoles(graph());
    expect(stripped.nodes.find((node) => node.id === "X")?.roles.exposure).toBe(false);
    expect(stripped.nodes.find((node) => node.id === "U")?.roles.latent).toBe(true);
  });
});
