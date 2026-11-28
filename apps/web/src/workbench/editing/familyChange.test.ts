import { legacyExampleFixture } from "../../../../../packages/core/src/compatibility/fixtures/legacyExamples";
import { normalizeNodeMechanism, normalizeVariableModel } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { applyFamilyChange } from "./familyChange";

describe("applyFamilyChange", () => {
  it("changes a response family and executable response law as one transaction", () => {
    const document = legacyExampleFixture("er-visits-count")!;

    const continuous = applyFamilyChange(document, "Visits", "continuous");
    expect(normalizeVariableModel(continuous.graph.nodes.find((node) => node.id === "Visits")!.variable).valueType).toBe("continuous");
    expect(normalizeNodeMechanism(continuous.simulation.nodes.Visits)).toMatchObject({
      response: { kind: "normal", sd: 1 }
    });

    const count = applyFamilyChange(continuous, "Visits", "count");
    expect(normalizeNodeMechanism(count.simulation.nodes.Visits)).toMatchObject({
      response: { kind: "poisson" }
    });
  });
});
