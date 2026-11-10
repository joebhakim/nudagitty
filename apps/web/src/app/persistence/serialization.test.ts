import { legacyExampleFixture } from "../../../../../packages/core/src/compatibility/fixtures/legacyExamples";
import { exampleModelDocument, EXAMPLES, projectGraphDocumentV3ToV2, withAnalysisPlan } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { exampleIdFromPath, examplePublicSlug, exampleRoutePath } from "../routes";
import { documentMatchesExample, inferCanonicalExampleId } from "../../workbench/examples/identity";
import {
  decodeCompactShareDocument,
  encodeCompactShareDocument,
  missingDatasets,
  normalizeGraphDocument,
  parseWorkbenchSnapshotText,
  shareDropsImportedData
} from "./serialization";
import { createWorkbenchAutosave } from "./workspace";

const CASES = ["simpson-severity", "lalonde-fit-recover-2part", "confounder-joint-copula"];

describe("schema-v3 compact share codec", () => {
  it("gives catalog examples stable first-class paths", () => {
    expect(exampleRoutePath("wip-dose-schedule")).toBe("/examples/dose-schedule");
    expect(exampleIdFromPath("/examples/dose-schedule")).toBe("wip-dose-schedule");
    // Accept the catalog-id form as an inbound compatibility alias, but never generate it.
    expect(exampleIdFromPath("/examples/wip-dose-schedule")).toBe("wip-dose-schedule");
    expect(exampleIdFromPath("/examples/not-real")).toBeNull();
    const slugs = EXAMPLES.map((example) => examplePublicSlug(example.id));
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("distinguishes a pristine example from a workspace based on it", () => {
    const document = exampleModelDocument("simpson-severity")!;
    expect(documentMatchesExample(document, "simpson-severity")).toBe(true);
    expect(inferCanonicalExampleId(document)).toBe("simpson-severity");

    const edited = structuredClone(document);
    edited.graph.nodes[0]!.label = "Edited";
    expect(documentMatchesExample(edited, "simpson-severity")).toBe(false);
    expect(createWorkbenchAutosave(edited, "simpson-severity")).toMatchObject({
      kind: "nudagitty.autosave",
      version: 1,
      originExampleId: "simpson-severity",
      document: edited
    });
  });

  it.each(CASES)("%s survives encode -> decode -> encode unchanged", async (id) => {
    const document = exampleModelDocument(id)!;
    const once = await encodeCompactShareDocument(document, id);
    const decoded = await decodeCompactShareDocument(once);
    expect(decoded).toBeTruthy();
    const twice = await encodeCompactShareDocument(decoded!.document, decoded!.activeExampleId);
    expect(twice).toBe(once);
  });

  it("carries mixed authority and the imposed estimand without rounding materialized values", async () => {
    const document = exampleModelDocument("lalonde-fit-recover-2part")!;
    const decoded = (await decodeCompactShareDocument(await encodeCompactShareDocument(document, null)))!.document;
    expect(decoded.dgp.parameters.some((parameter) => parameter.authority.kind === "fitted")).toBe(true);
    expect(decoded.dgp.parameters.some((parameter) => parameter.authority.kind === "derived")).toBe(true);
    expect(decoded.dgp.constraints[0]).toMatchObject({
      kind: "imposed_effect",
      target: 1794,
      extensiveShare: 0.62,
      exposure: "In_program",
      outcome: "Earnings_78"
    });
    expect(decoded.materialization.parameters).toEqual(document.materialization.parameters);
  });

  it("carries copula intent and materialization", async () => {
    const document = exampleModelDocument("confounder-joint-copula")!;
    const decoded = (await decodeCompactShareDocument(await encodeCompactShareDocument(document, null)))!.document;
    expect(decoded.dgp.copulaBlocks).toEqual(document.dgp.copulaBlocks);
    expect(decoded.materialization.artifacts).toEqual(document.materialization.artifacts);
  });

  it("carries pair-scoped outcome models inside the canonical analysis plan", async () => {
    const document = exampleModelDocument("simpson-severity")!;
    const plan = document.analysis.plans[0]!;
    document.analysis = withAnalysisPlan(document.analysis, {
      ...plan,
      outcomeModelSpec: {
        ...plan.outcomeModelSpec,
        terms: plan.outcomeModelSpec.terms.map((term) => term.role === "exposure"
          ? { ...term, basis: { kind: "quadratic" as const } }
          : term)
      }
    });
    const decoded = (await decodeCompactShareDocument(await encodeCompactShareDocument(document, null)))!.document;
    expect(decoded.analysis).toEqual(document.analysis);
  });

  it("detects a dataset omitted from a link without erasing its attachment intent", async () => {
    const document = exampleModelDocument("lalonde-fit-recover-2part")!;
    expect(missingDatasets(document)).toEqual([]);
    expect(shareDropsImportedData(document)).toBe(false);

    const imported = structuredClone(document);
    const descriptor = Object.values(imported.data.datasets)[0]!;
    descriptor.id = "user-data";
    descriptor.name = "user-data";
    descriptor.legacyName = "user-data";
    descriptor.storage = "session";
    delete descriptor.data;
    imported.data.datasets = { "user-data": descriptor };
    expect(missingDatasets(imported)).toEqual(["user-data"]);
    expect(imported.data.attachments.length).toBe(document.data.attachments.length);
  });

  it("still decodes a legacy uncompressed compact-v2 link through deterministic migration", async () => {
    const legacy = {
      v: 2,
      t: "Legacy model",
      n: [{ i: "A", x: 0, y: 0, r: "e" }, { i: "B", x: 120, y: 0, r: "o" }],
      e: [{ s: "A", t: "B" }]
    };
    const bytes = new TextEncoder().encode(JSON.stringify(legacy));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const decoded = await decodeCompactShareDocument(encoded);
    expect(decoded?.document.schemaVersion).toBe(5);
    expect(decoded?.document.graph.nodes.map((node) => node.id)).toEqual(["A", "B"]);
  });

  it("decodes schema-v2 documents and snapshot-v1 files through migration", () => {
    const legacy = legacyExampleFixture("simpson-severity")!;
    expect(normalizeGraphDocument(legacy)?.schemaVersion).toBe(5);
    const loaded = parseWorkbenchSnapshotText(JSON.stringify({
      kind: "nudagitty.snapshot",
      version: 1,
      savedAt: "2024-01-01T00:00:00.000Z",
      activeExampleId: null,
      document: legacy
    }));
    expect(loaded?.document.schemaVersion).toBe(5);
  });

  it("loads content-addressed inference artifacts carried by a project snapshot", () => {
    const document = exampleModelDocument("simpson-severity")!;
    const loaded = parseWorkbenchSnapshotText(JSON.stringify({
      kind: "nudagitty.snapshot",
      version: 3,
      savedAt: "2026-08-15T00:00:00.000Z",
      activeExampleId: null,
      document,
      inferenceArtifacts: [{
        schemaVersion: 1,
        hash: "artifact-test",
        run: { schemaVersion: 1, id: "run-test" }
      }]
    }));
    expect(loaded?.inferenceArtifacts?.map((artifact) => artifact.hash)).toEqual(["artifact-test"]);
  });

  it("compresses schema-v3 and preserves the exact seed and compatibility projection", async () => {
    const document = exampleModelDocument("lalonde-fit-recover-2part")!;
    const encoded = await encodeCompactShareDocument(document, null);
    expect(encoded.length).toBeLessThan(JSON.stringify(document).length);
    const decoded = (await decodeCompactShareDocument(encoded))!.document;
    expect(decoded.scenario.seed).toBe(document.scenario.seed);
    expect(projectGraphDocumentV3ToV2(decoded).simulation.seed).toBe(document.scenario.seed);
  });
});
