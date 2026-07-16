import { describe, expect, it } from "vitest";
import { EXAMPLES, exampleDocument } from "../examples";
import { analyzeGraph } from "../analysis";
import { runResolvedSimulation } from "../simulation/core";
import { exampleDocumentV3 } from "./examplesV3";
import { hydrateGraphDocumentV3 } from "./lifecycleV3";
import { migrateGraphDocumentV2 } from "./migrateV2";
import { resolveDgp } from "./resolveDgp";

describe("schema-v3 lifecycle", () => {
  it("migrates schema v2 and validates without estimating", () => {
    const legacy = exampleDocument("lalonde-fit-recover")!;
    const migrated = migrateGraphDocumentV2(legacy).document;
    const fitted = migrated.materialization.parameters[0];
    if (!fitted) throw new Error("fixture has no fitted materialization");
    fitted.value += 123.456;
    const before = structuredClone(migrated.materialization);
    const hydrated = hydrateGraphDocumentV3(migrated);
    expect(hydrated).toBeTruthy();
    expect(hydrated!.migrated).toBe(false);
    expect(hydrated!.document.materialization.parameters).toEqual(before.parameters);
  });

  it("retains scientifically invalid intent and routes execution to diagnostics", () => {
    const document = migrateGraphDocumentV2(exampleDocument("simpson-severity")!).document;
    const edgeParameter = document.dgp.parameters.find((parameter) => parameter.ref.kind === "edge_coefficient");
    if (!edgeParameter) throw new Error("fixture has no edge coefficient");
    edgeParameter.authority = { kind: "unset" };
    const hydrated = hydrateGraphDocumentV3(document)!;
    expect(hydrated.document.graph.edges.length).toBeGreaterThan(0);
    expect(() => analyzeGraph(hydrated.document.graph)).not.toThrow();
    expect(hydrated.resolution.execution.ok).toBe(false);
    if (!hydrated.resolution.execution.ok) {
      expect(hydrated.resolution.execution.diagnostics.some((item) => item.code === "unresolved_parameter")).toBe(true);
    }
    expect(runResolvedSimulation(hydrated.resolution.execution, hydrated.document.scenario).diagnostics[0])
      .toBe("Simulation disabled because the DGP is unresolved.");
  });

  it("validation is idempotent and never changes the persisted timestamp", () => {
    const document = migrateGraphDocumentV2(exampleDocument("simpson-severity")!).document;
    const first = hydrateGraphDocumentV3(document)!;
    const second = hydrateGraphDocumentV3(first.document)!;
    expect(second.document).toEqual(first.document);
    expect(second.document.updatedAt).toBe(document.updatedAt);
    expect(resolveDgp(second.document).materialization).toEqual(second.document.materialization);
  });

  it("constructs every curated example with a current executable materialization", () => {
    for (const example of EXAMPLES) {
      const document = exampleDocumentV3(example.id)!;
      expect(document.materialization.status, example.id).toBe("current");
      expect(resolveDgp(document).execution.ok, example.id).toBe(true);
    }
  }, 120000);
});
