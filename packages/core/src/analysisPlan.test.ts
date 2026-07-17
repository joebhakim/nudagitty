import { describe, expect, it } from "vitest";
import { createNode } from "./graph";
import type { GraphModel } from "./types";
import {
  analysisIntentFromLegacyGraph,
  analysisPlanForQuestion,
  analysisQuestions,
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

  it("stores only non-crude pair overrides", () => {
    const intent = analysisIntentFromLegacyGraph(graph());
    const question = analysisQuestions(intent)[0]!;
    const adjusted = withAnalysisPlan(intent, {
      ...question,
      view: {
        kind: "adjusted",
        covariates: [{ nodeId: "M", encoding: { kind: "native" } }],
        estimator: { covariateBasis: "quadratic", outcomeModel: "ols" }
      }
    });
    expect(adjusted.plans).toHaveLength(1);
    expect(analysisPlanForQuestion(adjusted, question).view.kind).toBe("adjusted");
    expect(withAnalysisPlan(adjusted, { ...question, view: { kind: "crude" } }).plans).toEqual([]);
  });

  it("rejects endpoints and latent nodes as empirical controls", () => {
    const intent = analysisIntentFromLegacyGraph(graph());
    const question = analysisQuestions(intent)[0]!;
    const invalid = {
      ...intent,
      plans: [{
        ...question,
        view: {
          kind: "adjusted" as const,
          covariates: [
            { nodeId: "X", encoding: { kind: "native" as const } },
            { nodeId: "U", encoding: { kind: "native" as const } }
          ],
          estimator: { covariateBasis: "linear" as const, outcomeModel: "ols" as const }
        }
      }]
    };
    expect(validateAnalysisIntent(invalid, graph()).map((item) => item.code)).toEqual(["endpoint_overlap", "latent_control"]);
  });

  it("projects one pair plan into the legacy graph at the compatibility boundary", () => {
    const base = graph();
    const intent = withAnalysisPlan(analysisIntentFromLegacyGraph(base), {
      treatments: ["X"],
      outcome: "Y",
      view: {
        kind: "stratified",
        by: [{ nodeId: "M", encoding: { kind: "bins", cutpoints: [0, 1] } }]
      }
    });
    const projected = projectAnalysisIntentToGraph(base, intent, { treatments: ["X"], outcome: "Y" }, []);
    const m = projected.nodes.find((node) => node.id === "M")!;
    expect(m.roles.adjusted).toBe(true);
    expect(m.variable.adjustment).toMatchObject({ method: "bins", cutpoints: [0, 1], standardize: false });
    expect(base.nodes.find((node) => node.id === "M")!.roles.adjusted).toBe(false);
  });

  it("renames every question and plan reference together", () => {
    const intent = withAnalysisPlan(analysisIntentFromLegacyGraph(graph()), {
      treatments: ["X"],
      outcome: "Y",
      view: { kind: "instrumental", instrument: "M" }
    });
    const renamed = renameAnalysisNode(intent, "M", "Z");
    expect(renamed.plans[0]?.view).toEqual({ kind: "instrumental", instrument: "Z" });
    expect(renameAnalysisNode(renamed, "X", "A").plans[0]?.treatments).toEqual(["A"]);
  });

  it("keeps analysis decoration out of the persisted authoring graph", () => {
    const stripped = stripLegacyAnalysisRoles(graph());
    expect(stripped.nodes.find((node) => node.id === "X")?.roles.exposure).toBe(false);
    expect(stripped.nodes.find((node) => node.id === "U")?.roles.latent).toBe(true);
  });
});
