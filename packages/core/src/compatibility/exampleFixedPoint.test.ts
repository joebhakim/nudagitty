import { describe, expect, it } from "vitest";
import {
  imposedEffectContext,
  legacyExampleDocument,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  reconcilePins,
  syncGenerativeState
} from "../index";

const canon = (d: { graph: unknown; simulation: unknown }) => JSON.stringify({ graph: d.graph, simulation: d.simulation });

// Compatibility check for the legacy example builder, not the current store commit path.
describe("legacy example builders are stable under reconciliation", () => {
  it.each(["galton-regression", "simpson-severity", "wg-dgm-plasmode", "confounder-joint-copula", "lalonde-fit-recover", "lalonde-fit-recover-2part", "what-if-treatment-feedback"])("%s is unchanged by reconcile(syncGenerativeState(doc))", (id) => {
    const pristine = legacyExampleDocument(id)!;
    // Clone rather than rebuild: the two-part configurator fits + solves to a fixed point, and this runs
    // for EVERY example.
    const afterCommit = reconcilePins(syncGenerativeState(structuredClone(pristine))).document;
    expect(canon(afterCommit)).toBe(canon(pristine));
  });
});

// The imposed effect is the AUTHORED ESTIMAND; the coefficients are DERIVED. So the truth must survive a
// refit — that is the whole point, and the property the old "store the coefficient" design silently broke.
describe("an imposed effect is exact, and survives a refit", () => {
  const coefs = (d: NonNullable<ReturnType<typeof legacyExampleDocument>>) => {
    const e = d.graph.edges.find((x) => x.source === "In_program" && x.target === "Earnings_78")!;
    const em = normalizeEdgeMechanism(d.simulation.edges[e.id]);
    const m = normalizeNodeMechanism(d.simulation.nodes["Earnings_78"]);
    return { delta: em.kind === "linear" ? em.coefficient : NaN, gamma: m.gate?.coefficients["In_program"] ?? 0 };
  };

  it("two-part: the analytic do()-contrast is EXACTLY the target", () => {
    const doc = legacyExampleDocument("lalonde-fit-recover-2part")!;
    const ctx = imposedEffectContext(doc)!;
    const { gamma, delta } = coefs(doc);
    const d = ctx.decompose(gamma, delta);
    expect(d.ate).toBeCloseTo(1794, 6);
    expect(d.extensive + d.intensive).toBeCloseTo(1794, 6);
    expect(d.extensive / 1794).toBeCloseTo(0.62, 2);   // the authored story: extensive-led
    expect(delta).toBeGreaterThanOrEqual(ctx.deltaFloor - 1e-9);
  });

  it("two-part: SELF-HEALING — reconciling again re-derives and still lands on the target", () => {
    const doc = legacyExampleDocument("lalonde-fit-recover-2part")!;
    const again = reconcilePins(doc).document;
    const ctx = imposedEffectContext(again)!;
    const { gamma, delta } = coefs(again);
    expect(ctx.decompose(gamma, delta).ate).toBeCloseTo(1794, 6);
  });

  it("additive (#95): the coefficient IS the ATE — beta == target", () => {
    const doc = legacyExampleDocument("lalonde-fit-recover")!;
    const ctx = imposedEffectContext(doc)!;
    expect(ctx.family).toBe("additive");
    expect(coefs(doc).delta).toBeCloseTo(1794, 9);
  });

  it("the effect edge is AUTHORED, never fitted (fitting it destroys the imposed truth)", () => {
    for (const id of ["lalonde-fit-recover", "lalonde-fit-recover-2part"]) {
      const doc = legacyExampleDocument(id)!;
      const e = doc.graph.edges.find((x) => x.source === "In_program" && x.target === "Earnings_78")!;
      expect(doc.metadata.authored).toContain(`e:${e.id}`);
      expect(doc.metadata.pins).not.toContain(`e:${e.id}`);
    }
  });
});
