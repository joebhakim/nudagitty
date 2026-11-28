import { expect, it } from "vitest";
import fixtures from "../examples/documents.json" with { type: "json" };
import type { ModelDocument } from "../model/types";
import { explicitLegacySources } from "./rowSources";
import { runGraphDocumentSimulation } from "./core";

it("makes all 110 older examples' sources explicit without changing mechanisms or numerical rows", () => {
  const examples = Object.entries(fixtures as unknown as Record<string, ModelDocument>);
  expect(examples).toHaveLength(110);
  for (const [id, original] of examples) {
    const converted = explicitLegacySources(original);
    expect(converted.dgp, id).toEqual(original.dgp);
    expect(converted.data, id).toEqual(original.data);
    expect(Object.keys(converted.scenario.valueSources!).length, id).toBe(converted.graph.nodes.length);
    const before = runGraphDocumentSimulation(original), after = runGraphDocumentSimulation(converted);
    expect(after.diagnostics, id).toEqual(before.diagnostics);
    expect(JSON.stringify(after.nodeStates) === JSON.stringify(before.nodeStates), id).toBe(true);
    expect(after.conditioning, id).toEqual(before.conditioning);
    const reloaded = explicitLegacySources(JSON.parse(JSON.stringify(converted)));
    expect(reloaded.scenario.valueSources, id).toEqual(converted.scenario.valueSources);
  }
}, 60000);
