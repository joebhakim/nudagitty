import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { analyzeGraph } from "../analysis/graph";
import { migrateGraphDocumentV2 } from "../compatibility/migrateV2";

import { resolveDgp } from "../resolution/resolveDgp";
import { runResolvedSimulation } from "../simulation/core";
import { hydrateModelDocument } from "./lifecycle";
import { createModelDocument } from "./document";

describe("canonical document lifecycle", () => {
  it.each([3, 4, 5] as const)("keeps schema-%i hydration pure and reports only the applicable migrations", schemaVersion => {
    const document = { ...createModelDocument({ kind: "dag", nodes: [], edges: [] }), schemaVersion };
    const before = structuredClone(document);
    const hydrated = hydrateModelDocument(document)!;
    expect(hydrated.document.schemaVersion).toBe(5);
    expect(hydrated.migrated).toBe(schemaVersion !== 5);
    expect(hydrated.notices).toHaveLength(5 - schemaVersion);
    expect(document).toEqual(before);
    expect(hydrated.document).not.toBe(document);
    expect(hydrated.document.updatedAt).toBe(document.updatedAt);
    expect(hydrateModelDocument(hydrated.document)?.document).toEqual(hydrated.document);
  });

  it("resets legacy node equations and reports the migration", () => {
    const legacy = legacyExampleFixture("lalonde-fit-recover")!;
    const migrated = migrateGraphDocumentV2(legacy).document;
    const fitted = migrated.materialization.parameters[0];
    if (!fitted) throw new Error("fixture has no fitted materialization");
    fitted.value += 123.456;
    const before = structuredClone(migrated.materialization);
    const hydrated = hydrateModelDocument(migrated);
    expect(hydrated).toBeTruthy();
    expect(hydrated!.migrated).toBe(true);
    expect(hydrated!.document.schemaVersion).toBe(5);
    expect(hydrated!.notices[0]).toContain("Node equations");
    expect(hydrated!.document.materialization.parameters).not.toEqual(before.parameters);
  });

  it("freezes legacy edge functions as authored during the reset", () => {
    const document = migrateGraphDocumentV2(legacyExampleFixture("simpson-severity")!).document;
    const edgeParameter = document.dgp.parameters.find((parameter) => parameter.ref.kind === "edge_coefficient");
    if (!edgeParameter) throw new Error("fixture has no edge coefficient");
    edgeParameter.authority = { kind: "unset" };
    const hydrated = hydrateModelDocument(document)!;
    expect(hydrated.document.graph.edges.length).toBeGreaterThan(0);
    expect(() => analyzeGraph(hydrated.document.graph)).not.toThrow();
    expect(hydrated.resolution.execution.ok).toBe(true);
    const frozen = hydrated.document.dgp.parameters.find((parameter) => parameter.ref.kind === "edge_coefficient");
    expect(frozen?.authority.kind).toBe("authored");
    expect(runResolvedSimulation(hydrated.resolution.execution, hydrated.document.scenario).diagnostics)
      .not.toContain("Simulation disabled because the DGP is unresolved.");
  });

  it("validation is idempotent and never changes the persisted timestamp", () => {
    const document = migrateGraphDocumentV2(legacyExampleFixture("simpson-severity")!).document;
    const first = hydrateModelDocument(document)!;
    const second = hydrateModelDocument(first.document)!;
    expect(second.document).toEqual(first.document);
    expect(second.document.updatedAt).toBe(document.updatedAt);
    expect(resolveDgp(second.document).materialization).toEqual(second.document.materialization);
  });

});
