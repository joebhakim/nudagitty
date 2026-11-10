import { legacyExampleFixture } from "./fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { datasetFingerprint } from "../data/identity";
import { parseCsvToDataFrame } from "../data/frame";
import { documentFromDataFrame } from "../data/import";
import { lookupDataset, registerRuntimeDataset } from "../data/registry";
import { exampleModelDocument } from "../examples/documents";

import { residualDiagnostics } from "../fit/diagnostics";
import { imposedEffectContext, imposedEffectContextWithDatasets } from "../imposedEffect/solver";
import { documentDatasetAccess } from "./datasetAccess";
import { migrateGraphDocumentV2 } from "./migrateV2";
import { prepareLegacyEmpiricalSources } from "../simulation/empiricalSources";

describe("explicit fit dataset access", () => {
  it("shares lookup mechanics while preserving live-session versus persisted-migration policy", () => {
    const document = documentFromDataFrame(parseCsvToDataFrame("x,y\n1,10\n2,20\n3,30"), { datasetName: "compat-session-policy" });
    const dataset = document.simulation.datasets!["compat-session-policy"]!;
    delete document.simulation.datasets;
    const live = documentDatasetAccess(document);
    expect(live.resolve("compat-session-policy")?.dataset).toBe(dataset);
    expect(prepareLegacyEmpiricalSources(document.graph, document.simulation).blocks[0]?.rows).toBe(dataset.rows);
    const persisted = migrateGraphDocumentV2(document);
    expect(persisted.warnings.some(warning => warning.code === "missing_dataset_asset")).toBe(true);
    const explicit = migrateGraphDocumentV2(document, live);
    expect(explicit.warnings.some(warning => warning.code === "missing_dataset_asset")).toBe(false);
    expect(Object.values(explicit.document.data.datasets)[0]?.fingerprint).toBe(datasetFingerprint(dataset));
    expect(live.resolve("compat-session-policy")).toBe(live.resolve("compat-session-policy"));
    expect(live.resolve(undefined)).toBeNull();
    expect(live.resolve("compat-missing")).toBeNull();
  });

  it("fingerprints every row value, not only dataset shape or sampled cells", () => {
    const original = lookupDataset("lalonde-obs")!;
    const edited = structuredClone(original);
    const before = datasetFingerprint(edited);
    const last = edited.rows[edited.rows.length - 1]!;
    last[last.length - 1] = (last[last.length - 1] ?? 0) + 1;
    expect(datasetFingerprint(edited)).not.toBe(before);
  });

  it("uses a document-carried dataset even when the process registry has a conflicting entry", () => {
    const canonical = lookupDataset("lalonde-obs")!;
    const document = legacyExampleFixture("lalonde-fit-recover-2part")!;
    document.simulation.datasets = { "lalonde-obs": canonical };
    const explicit = imposedEffectContextWithDatasets(document, documentDatasetAccess(document))!;
    const expected = explicit.solve(document.metadata.imposedEffect!.extensiveShare ?? 0);
    const poisoned = { ...canonical, rows: canonical.rows.map((row) => row.map(() => 0)) };

    registerRuntimeDataset("lalonde-obs", poisoned);
    try {
      const actual = imposedEffectContext(document)!.solve(document.metadata.imposedEffect!.extensiveShare ?? 0);
      expect(actual).toEqual(expected);
    } finally {
      registerRuntimeDataset("lalonde-obs", canonical);
    }
  });

  it("invalidates residual diagnostics after an in-place data edit", () => {
    const dataset = structuredClone(lookupDataset("lalonde-obs")!);
    const document = legacyExampleFixture("lalonde-fit-recover")!;
    document.simulation.datasets = { "lalonde-obs": dataset };
    const first = residualDiagnostics(document, "Earnings_78", 40, 1, 7);
    const row = dataset.rows[dataset.rows.length - 1]!;
    const outcomeColumn = dataset.columns.indexOf("re78");
    row[outcomeColumn] = (row[outcomeColumn] ?? 0) + 1;
    const second = residualDiagnostics(document, "Earnings_78", 40, 1, 7);
    expect(second).not.toBe(first);
  });

  it("keeps canonical residual diagnostics deterministic on native examples", () => {
    for (const id of ["lalonde-fit-recover", "lalonde-fit-recover-2part"]) {
      const legacy = residualDiagnostics(legacyExampleFixture(id)!, "Earnings_78", 40, 19, 7);
      const native = residualDiagnostics(exampleModelDocument(id)!, "Earnings_78", 40, 19, 7);
      const repeated = residualDiagnostics(exampleModelDocument(id)!, "Earnings_78", 40, 19, 7);
      expect(native.available, id).toBe(true);
      expect(native, id).toEqual(repeated);
      expect(native.n, id).toBe(legacy.n);
      expect(native.verdict, id).toBe(legacy.verdict);
    }
  });
});
