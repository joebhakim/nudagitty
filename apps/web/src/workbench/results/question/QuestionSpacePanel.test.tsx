import { legacyExampleFixture } from "../../../../../../packages/core/src/compatibility/fixtures/legacyExamples";
import { analyzeQuestionSpace, runSimulation } from "@nudagitty/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildSimulationDerivedCache } from "../../../shared/simulation/scatterStats";
import { QuestionSpacePanel } from "./QuestionSpacePanel";

describe("QuestionSpacePanel", () => {
  it("renders every atomic endpoint and the declared dose-regimen comparisons", () => {
    const document = legacyExampleFixture("wip-dose-schedule");
    if (!document) throw new Error("missing dose schedule example");
    const simulation = runSimulation(document.graph, document.simulation);
    const html = renderToStaticMarkup(
      <QuestionSpacePanel
        document={document}
        space={analyzeQuestionSpace(document.graph)}
        derived={buildSimulationDerivedCache(simulation)}
        pair={{ x: "Dose_t1", y: "Final_response" }}
        onPair={() => undefined}
      />
    );
    expect(html).toContain("Causal question space");
    expect(html).toContain("3 × 4 + 2 regimens");
    expect(html).toContain("final response");
    expect(html).toContain("severe toxicity");
    expect(html).toContain("every visit vs none");
    expect(html).toContain("first visit only vs none");
    expect(html).toContain("open bias");
    expect(html).not.toContain("no directed path");
    expect(html).toContain("Selecting a cell changes the detailed view only");
  });
});
