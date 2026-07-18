import { describe, expect, it } from "vitest";
import { lookupDataset, registerRuntimeDataset } from "../datasets";
import { exampleDocument } from "../examples";
import { imposedEffectContext, imposedEffectContextWithDatasets } from "../imposedEffect/solver";
import { exampleDocumentV3 } from "../resolution/examplesV3";
import { datasetFingerprint, documentDatasetAccess } from "./datasetAccess";
import { residualDiagnostics } from "./diagnostics";

describe("explicit fit dataset access", () => {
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
    const document = exampleDocument("lalonde-fit-recover-2part")!;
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
    const document = exampleDocument("lalonde-fit-recover")!;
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
      const legacy = residualDiagnostics(exampleDocument(id)!, "Earnings_78", 40, 19, 7);
      const native = residualDiagnostics(exampleDocumentV3(id)!, "Earnings_78", 40, 19, 7);
      const repeated = residualDiagnostics(exampleDocumentV3(id)!, "Earnings_78", 40, 19, 7);
      expect(native.available, id).toBe(true);
      expect(native, id).toEqual(repeated);
      expect(native.n, id).toBe(legacy.n);
      expect(native.verdict, id).toBe(legacy.verdict);
    }
  });
});
