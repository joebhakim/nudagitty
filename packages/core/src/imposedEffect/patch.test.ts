import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { documentDatasetAccess } from "../compatibility/datasetAccess";

import { reconcilePins, reconcilePinsWithPolicy } from "../fit/reconcile";
import { defaultEdgeMechanism, normalizeEdgeMechanism } from "../graph/index";
import { applyEffectPatch, solveImposedPatch } from "./patch";

describe("imposed-effect patches and reconciliation convergence", () => {
  it("is pure and applies the coefficient to the resolved directed edge ID", () => {
    const document = legacyExampleFixture("lalonde-fit-recover")!;
    const directed = document.graph.edges.find((edge) =>
      edge.source === "In_program" && edge.target === "Earnings_78" && edge.kind === "directed")!;
    const shadowId = "parallel-nondirected-effect";
    document.graph.edges.unshift({ ...directed, id: shadowId, kind: "bidirected" });
    document.simulation.edges[shadowId] = { ...defaultEdgeMechanism("linear"), coefficient: 777 };
    document.metadata.imposedEffect = { ...document.metadata.imposedEffect!, target: 2345 };
    const before = JSON.stringify(document);

    const patch = solveImposedPatch(document, documentDatasetAccess(document))!;
    expect(JSON.stringify(document)).toBe(before);
    expect(patch.edgeId).toBe(directed.id);
    const applied = applyEffectPatch(document, patch);
    expect(normalizeEdgeMechanism(applied.document.simulation.edges[shadowId]).coefficient).toBe(777);
    expect(normalizeEdgeMechanism(applied.document.simulation.edges[directed.id]).coefficient).toBe(patch.delta);
  });

  it("reports both fixed-point convergence and an exhausted iteration guard", () => {
    const edited = legacyExampleFixture("lalonde-fit-recover-2part")!;
    edited.metadata.imposedEffect = { ...edited.metadata.imposedEffect!, target: 2100 };

    const guarded = reconcilePinsWithPolicy(edited, { maxIterations: 1 });
    expect(guarded.convergence).toEqual({ iterations: 1, converged: false, hitIterationLimit: true });

    const reconciled = reconcilePins(edited);
    expect(reconciled.convergence.converged).toBe(true);
    expect(reconciled.convergence.hitIterationLimit).toBe(false);
    expect(reconciled.convergence.iterations).toBeGreaterThan(1);
    const again = reconcilePins(reconciled.document);
    expect(again.document).toBe(reconciled.document);
    expect(again.changed).toEqual([]);
    expect(again.convergence.converged).toBe(true);
  });
});
