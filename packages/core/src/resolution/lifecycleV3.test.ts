import { describe, expect, it } from "vitest";
import { EXAMPLES, exampleDocument } from "../examples";
import { analyzeGraph } from "../analysis";
import { runResolvedSimulation } from "../simulation/core";
import { exampleDocumentV3 } from "./examplesV3";
import { hydrateGraphDocumentV3 } from "./lifecycleV3";
import { migrateGraphDocumentV2 } from "./migrateV2";
import { resolveDgp } from "./resolveDgp";

describe("canonical document lifecycle", () => {
  it("resets legacy node equations and reports the migration", () => {
    const legacy = exampleDocument("lalonde-fit-recover")!;
    const migrated = migrateGraphDocumentV2(legacy).document;
    const fitted = migrated.materialization.parameters[0];
    if (!fitted) throw new Error("fixture has no fitted materialization");
    fitted.value += 123.456;
    const before = structuredClone(migrated.materialization);
    const hydrated = hydrateGraphDocumentV3(migrated);
    expect(hydrated).toBeTruthy();
    expect(hydrated!.migrated).toBe(true);
    expect(hydrated!.document.schemaVersion).toBe(5);
    expect(hydrated!.notices[0]).toContain("Node equations");
    expect(hydrated!.document.materialization.parameters).not.toEqual(before.parameters);
  });

  it("freezes legacy edge functions as authored during the reset", () => {
    const document = migrateGraphDocumentV2(exampleDocument("simpson-severity")!).document;
    const edgeParameter = document.dgp.parameters.find((parameter) => parameter.ref.kind === "edge_coefficient");
    if (!edgeParameter) throw new Error("fixture has no edge coefficient");
    edgeParameter.authority = { kind: "unset" };
    const hydrated = hydrateGraphDocumentV3(document)!;
    expect(hydrated.document.graph.edges.length).toBeGreaterThan(0);
    expect(() => analyzeGraph(hydrated.document.graph)).not.toThrow();
    expect(hydrated.resolution.execution.ok).toBe(true);
    const frozen = hydrated.document.dgp.parameters.find((parameter) => parameter.ref.kind === "edge_coefficient");
    expect(frozen?.authority.kind).toBe("authored");
    expect(runResolvedSimulation(hydrated.resolution.execution, hydrated.document.scenario).diagnostics)
      .not.toContain("Simulation disabled because the DGP is unresolved.");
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
      const resolution = resolveDgp(document);
      expect(resolution.execution.ok, `${example.id}: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`).toBe(true);
    }
  }, 120000);
});
