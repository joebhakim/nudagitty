import { legacyExampleFixture } from "../../../../../packages/core/src/compatibility/fixtures/legacyExamples";
import { analyzeGraph, runSimulation } from "@nudagitty/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeBasicRelationSummary } from "./comparison/relationSummary";
import { buildSimulationDerivedCache } from "../../shared/simulation/scatterStats";
import { computeCompletedOutput } from "./modules";
import { renderSupportRhcOutput } from "./modules/supportRhc";
import type { SupportRhcOutput } from "./modules/types";

describe("SUPPORT completed output", () => {
  it("reports exact cohort contrasts and keeps the paper match separate", () => {
    const document = legacyExampleFixture("wip-support-rhc");
    if (!document) throw new Error("missing SUPPORT example");
    const analysis = analyzeGraph(document.graph, { exposures: ["RHC_24h"], outcomes: ["Death_30d"] });
    const simulation = runSimulation(document.graph, document.simulation);
    const computed = computeCompletedOutput({ document, analysis, simulation }, "support-rhc");
    const output = computed?.result as SupportRhcOutput | null;
    expect(output?.cohortRows).toBe(5735);
    expect(output?.treatedRows).toBe(2184);
    expect(output?.untreatedRows).toBe(3551);
    expect(output?.treatedValue).toBeCloseTo(0.3800366, 6);
    expect(output?.untreatedValue).toBeCloseTo(0.3063926, 6);
    expect(output?.crudeDifference).toBeCloseTo(0.073644, 6);
    expect(output?.publishedMatch).toEqual({
      pairs: 1008,
      treatedDeathRisk: 0.375,
      untreatedDeathRisk: 0.328,
      riskDifference: 0.047,
      oddsRatio: 1.24,
      confidenceInterval: [1.03, 1.49],
      pValue: 0.03
    });
    expect(computed?.module.presentation?.pairwise).toBe("hidden");
    expect(computed?.module.presentation?.analysisControls).toBe("hidden");
    expect(computed?.module.presentation?.frame?.(output)?.title).toBe("SUPPORT right-heart catheterization");

    const summary = computeBasicRelationSummary(
      { document, analysis, simulation, moduleId: "support-rhc" },
      computed,
      buildSimulationDerivedCache(simulation),
      null
    );
    const ledgerRows = summary?.ledgerRows ?? [];
    expect(ledgerRows.map((row) => row.status)).toEqual(["raw", "adjusted"]);
    expect(ledgerRows.some((row) => row.label === "DGP do difference")).toBe(false);
    expect(summary?.note).toContain("not a causal oracle");
  });

  it("shows an observed arm chart when switching to a non-mortality outcome", () => {
    const document = legacyExampleFixture("wip-support-rhc");
    if (!document) throw new Error("missing SUPPORT example");
    const analysis = analyzeGraph(document.graph, { exposures: ["RHC_24h"], outcomes: ["Days_alive_30d"] });
    const simulation = runSimulation(document.graph, document.simulation);
    const computed = computeCompletedOutput({ document, analysis, simulation }, "support-rhc");
    const output = computed?.result as SupportRhcOutput | null;
    if (!output) throw new Error("missing SUPPORT output");
    const html = renderToStaticMarkup(renderSupportRhcOutput(output, { mode: "normal" }));
    expect(output.outcomeId).toBe("Days_alive_30d");
    expect(html).toContain("Days alive through day 30 by treatment arm");
    expect(html).toContain("Observed unmatched cohort");
    expect(html).not.toContain("Published matched analysis");
  });
});
