import { legacyExampleFixture } from "../../../../../packages/core/src/compatibility/fixtures/legacyExamples";
import { analyzeGraph, computeLiteratureStudy, runSimulation } from "@nudagitty/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeLiteratureOutput, LiteratureStudyOutput } from "./modules/literature";

describe("literature study output", () => {
  it("shows design-specific charts, scale-honest estimate facets, and one grouped table", () => {
    const result = computeLiteratureStudy("connors-1996-support-rhc");
    if (!result) throw new Error("missing SUPPORT literature result");
    const html = renderToStaticMarkup(<LiteratureStudyOutput result={result} mode="normal" />);
    expect(html).toContain("30-day mortality risk");
    expect(html).toContain("Estimate comparison");
    expect(html).toContain("Results table");
    expect(html).toContain("Odds ratio");
    expect(html).toContain("Risk difference");
    expect(html).toContain("Exploratory measured adjustment");
    expect(html).toContain("adjusted association");
    expect(html).toContain("Assumptions and provenance");
    expect(html).toContain("Method capability appendix");
    expect(html).toContain("data-estimate-id=\"support-match-reference\"");
    expect(html).not.toContain("data-estimate-id=\"support-match-reconstruction\"");
    expect(html).toContain("Original matched analysis reconstruction");
  });

  it("keeps demo mode compact", () => {
    const result = computeLiteratureStudy("fisher-1935-tea");
    if (!result) throw new Error("missing Fisher result");
    const html = renderToStaticMarkup(<LiteratureStudyOutput result={result} mode="demo" />);
    expect(html).toContain("Exact null distribution");
    expect(html).toContain("Faithful results");
    expect(html).toContain("no realized classification was reported");
    expect(html).not.toContain("Method capability appendix");
    expect(html).not.toContain("Assumptions and provenance");
  });

  it("keeps exploratory evidence out of demo mode", () => {
    const result = computeLiteratureStudy("lalonde-1986-male");
    if (!result) throw new Error("missing LaLonde result");
    const html = renderToStaticMarkup(<LiteratureStudyOutput result={result} mode="demo" />);
    expect(html).toContain("Randomized benchmark");
    expect(html).toContain("PSID observational replication");
    expect(html).not.toContain("Exploratory observational methods");
  });

  it("reports working completeness only when it covers the focused question", () => {
    const document = legacyExampleFixture("wip-support-rhc");
    if (!document) throw new Error("missing SUPPORT example");
    const analysis = analyzeGraph(document.graph, { exposures: ["RHC_24h"], outcomes: ["Death_30d"] });
    const adopted = {
      ...document,
      metadata: {
        ...document.metadata,
        causal: {
          ...document.metadata.causal,
          status: "working_complete" as const,
          completeFor: [{ treatments: ["RHC_24h"], outcomes: ["Death_30d"] }]
        }
      }
    };
    const result = computeLiteratureOutput({ document: adopted, analysis, simulation: runSimulation(adopted.graph, adopted.simulation) }, "connors-1996-support-rhc");
    expect(result?.graphStatus).toBe("working_complete");
    expect(result?.faithful.every((estimate) => estimate.identification.graphStatus === "working_complete")).toBe(true);
    expect(result?.faithful.every((estimate) => estimate.identification.claim === "adjusted_association")).toBe(true);
  });
});
