import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { documentDatasetAccess } from "../compatibility/datasetAccess";
import { lookupDataset } from "../data/registry";

import { normalizeEdgeMechanism } from "../graph/index";
import { edgeKey } from "./keys";
import { applyFitPatches, fitPinnedNode } from "./pinnedNode";

const OUTCOME = "Earnings_78";

describe("pure pinned-node fit patches", () => {
  it("describes a fit without mutating, and a cached patch repairs altered fitted output", () => {
    const document = legacyExampleFixture("lalonde-fit-recover-2part")!;
    const before = JSON.stringify(document);
    const patch = fitPinnedNode(document, OUTCOME, { datasets: documentDatasetAccess(document) })!;
    expect(JSON.stringify(document)).toBe(before);
    expect(patch.fitSignature).not.toBe("");
    expect(patch.gateSignature).not.toBeNull();
    expect(patch.edgeCoefficients.length).toBeGreaterThan(0);
    expect(patch.noise.kind).toBe("gamma");
    expect(patch.gate).not.toBeNull();

    const fitted = patch.edgeCoefficients[0]!;
    const tampered = structuredClone(document);
    const mechanism = normalizeEdgeMechanism(tampered.simulation.edges[fitted.edgeId]);
    expect(["linear", "log_linear", "power_law"]).toContain(mechanism.kind);
    if (mechanism.kind === "linear" || mechanism.kind === "log_linear" || mechanism.kind === "power_law") {
      tampered.simulation.edges[fitted.edgeId] = { ...mechanism, coefficient: mechanism.coefficient + 100 };
    }

    const cached = fitPinnedNode(tampered, OUTCOME, {
      datasets: documentDatasetAccess(tampered),
      cachedFit: patch.cache.fit,
      cachedGate: patch.cache.gate
    })!;
    expect(cached.fitSignature).toBe(patch.fitSignature);
    expect(cached.changedKeys).toContain(edgeKey(fitted.edgeId));
    const repaired = applyFitPatches(tampered, [cached]);
    const repairedMechanism = normalizeEdgeMechanism(repaired.document.simulation.edges[fitted.edgeId]);
    expect(repairedMechanism.coefficient).toBe(fitted.coefficient);

    const noOpPatch = fitPinnedNode(repaired.document, OUTCOME, {
      datasets: documentDatasetAccess(repaired.document),
      cachedFit: cached.cache.fit,
      cachedGate: cached.cache.gate
    })!;
    const noOp = applyFitPatches(repaired.document, [noOpPatch]);
    expect(noOp.document).toBe(repaired.document);
    expect(noOp.changed).toEqual([]);
  });

  it("invalidates a cached fit when a selected carried-dataset column changes in place", () => {
    const document = legacyExampleFixture("lalonde-fit-recover")!;
    const dataset = structuredClone(lookupDataset("lalonde-obs")!);
    document.simulation.datasets = { "lalonde-obs": dataset };
    const first = fitPinnedNode(document, OUTCOME, { datasets: documentDatasetAccess(document) })!;
    const row = dataset.rows[dataset.rows.length - 1]!;
    const outcomeColumn = dataset.columns.indexOf("re78");
    row[outcomeColumn] = (row[outcomeColumn] ?? 0) + 1;
    const second = fitPinnedNode(document, OUTCOME, {
      datasets: documentDatasetAccess(document),
      cachedFit: first.cache.fit,
      cachedGate: first.cache.gate
    })!;
    expect(second.fitSignature).not.toBe(first.fitSignature);
  });
});
