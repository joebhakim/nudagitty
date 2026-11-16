import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDefaultAnalysisPlan, createNode, normalizeVariableModel } from "@nudagitty/core";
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
    const binaryGraph = { ...graph, nodes: graph.nodes.map(node => node.id === "X"
      ? { ...node, variable: normalizeVariableModel({ ...node.variable, valueType: "binary" }) } : node) };
    const html = renderToStaticMarkup(<AnalysisPlanEditor
      graph={binaryGraph}
      plan={createDefaultAnalysisPlan(graph, { treatments: ["X"], outcome: "Y" }, {
          kind: "adjusted",
          covariates: [{ nodeId: "C", encoding: { kind: "native" } }]
      })}
      onChange={() => undefined}
    />);
    expect(html).toContain("Crude");
    expect(html).toContain("Stratify");
    expect(html).toContain("Graph adjustment set");
    expect(html).toContain("Model inputs are edited separately");
    expect(html).toContain(">C</button>");
    expect(html).not.toContain(">X</button>");
    expect(html).not.toContain(">Y</button>");
    expect(html).not.toContain(">U</button>");
    expect(html).not.toContain('aria-label="Propensity smoothing pseudocount"');
    const legacy = renderToStaticMarkup(<AnalysisPlanEditor graph={binaryGraph}
      plan={{ ...createDefaultAnalysisPlan(graph, { treatments: ["X"], outcome: "Y" }, { kind: "adjusted", covariates: [] }), modelSource: "legacy" }} onChange={() => undefined} />);
    expect(legacy).toContain("Adjust for");
    expect(legacy).toContain('aria-label="Propensity smoothing pseudocount" value="0"');
    expect(legacy).toContain("0 = off.");
  });

  it("renders the active exposure-outcome pair and its plan as one output-level control", () => {
    const plan = createDefaultAnalysisPlan(graph, { treatments: ["X"], outcome: "Y" });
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
