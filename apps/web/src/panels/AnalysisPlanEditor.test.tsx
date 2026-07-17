import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createNode } from "@nudagitty/core";
import { AnalysisPlanEditor, AnalysisQuestionEditor } from "./AnalysisPlanEditor";

const graph = {
  kind: "dag" as const,
  nodes: [
    createNode("X", { x: 0, y: 0 }, { exposure: true }),
    createNode("C", { x: 50, y: 0 }),
    createNode("U", { x: 100, y: 0 }, { latent: true }),
    createNode("Y", { x: 150, y: 0 }, { outcome: true })
  ],
  edges: []
};

describe("AnalysisPlanEditor", () => {
  it("puts pair-level analysis modes beside the output and excludes endpoints and latent controls", () => {
    const html = renderToStaticMarkup(<AnalysisPlanEditor
      graph={graph}
      plan={{
        treatments: ["X"],
        outcome: "Y",
        view: {
          kind: "adjusted",
          covariates: [{ nodeId: "C", encoding: { kind: "native" } }],
          estimator: { covariateBasis: "linear", outcomeModel: "ols" }
        }
      }}
      onChange={() => undefined}
    />);
    expect(html).toContain("Crude");
    expect(html).toContain("Stratify");
    expect(html).toContain("Adjust for");
    expect(html).toContain(">C</button>");
    expect(html).not.toContain(">X</button>");
    expect(html).not.toContain(">Y</button>");
    expect(html).not.toContain(">U</button>");
  });

  it("renders the active exposure-outcome pair and its plan as one output-level control", () => {
    const plan = {
      treatments: ["X"],
      outcome: "Y",
      view: { kind: "crude" as const }
    };
    const html = renderToStaticMarkup(<AnalysisQuestionEditor
      graph={graph}
      analysis={{
        questionSpace: { exposureCandidates: ["X", "C"], outcomeCandidates: ["Y"] },
        plans: []
      }}
      plan={plan}
      pair={{ x: "X", y: "Y" }}
      simulation={{ nodeStates: {} } as never}
      onPair={() => undefined}
      onPlanChange={() => undefined}
    />);
    expect(html).toContain("Question");
    expect(html).toContain('aria-label="outcome variable"');
    expect(html).toContain('aria-label="exposure variable"');
    expect(html).toContain("Crude");
    expect(html).toContain("Stratify");
  });
});
