import { exampleDocument, normalizeNodeMechanism, normalizeVariableModel } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { applyFamilyChange } from "./familyChange";

describe("applyFamilyChange", () => {
  it("changes a response family, link, and disturbance as one transaction", () => {
    const document = exampleDocument("er-visits-count")!;

    const continuous = applyFamilyChange(document, "Visits", "continuous");
    expect(normalizeVariableModel(continuous.graph.nodes.find((node) => node.id === "Visits")!.variable).valueType).toBe("continuous");
    expect(normalizeNodeMechanism(continuous.simulation.nodes.Visits)).toMatchObject({
      combiner: "additive",
      noise: { kind: "normal", mean: 0, sd: 1 }
    });

    const count = applyFamilyChange(continuous, "Visits", "count");
    expect(normalizeNodeMechanism(count.simulation.nodes.Visits)).toMatchObject({
      combiner: "poisson_log",
      noise: { kind: "constant", value: 0 }
    });
  });
});
