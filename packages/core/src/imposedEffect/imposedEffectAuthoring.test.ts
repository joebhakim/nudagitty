import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import { imposedEffectContext, normalizeEdgeMechanism, normalizeNodeMechanism, reconcilePins, setImposedEffect } from "../index";

// What the manifold pad actually does: you re-author the STORY (the extensive/intensive split) and the
// engine re-DERIVES the coefficients. The dollar target must hold at every point on the curve — we bend
// the story, never the truth.
const coefs = (d: NonNullable<ReturnType<typeof legacyExampleFixture>>) => {
  const e = d.graph.edges.find((x) => x.source === "In_program" && x.target === "Earnings_78")!;
  const em = normalizeEdgeMechanism(d.simulation.edges[e.id]);
  const m = normalizeNodeMechanism(d.simulation.nodes["Earnings_78"]);
  return { delta: em.kind === "linear" ? em.coefficient : NaN, gamma: m.gate?.coefficients["In_program"] ?? 0 };
};
// Build the example ONCE — legacyExampleFixture() runs the whole configurator (fit + solve to a fixed point),
// so rebuilding it per case is what made this slow. setImposedEffect clones, so `base` is never mutated.
const base = legacyExampleFixture("lalonde-fit-recover-2part")!;
const author = (share: number) => reconcilePins(setImposedEffect(base, { extensiveShare: share })).document;

describe("authoring the imposed effect's story (what the pad drives)", () => {
  it("every share on the curve still delivers EXACTLY the target", () => {
    for (const share of [0, 0.25, 0.5, 0.62, 0.8]) {
      const doc = author(share);
      const ctx = imposedEffectContext(doc)!;
      const { gamma, delta } = coefs(doc);
      const d = ctx.decompose(gamma, delta);
      expect(d.ate).toBeCloseTo(1794, 4);
      expect(d.extensive / 1794).toBeCloseTo(Math.min(share, ctx.maxExtensiveShare), 2);
    }
  });

  it("moving the story MOVES the coefficients (they are derived, not stored)", () => {
    const lo = coefs(author(0.2));
    const hi = coefs(author(0.8));
    expect(hi.gamma).toBeGreaterThan(lo.gamma);   // more of the effect via employment
    expect(hi.delta).toBeLessThan(lo.delta);      // ...so less of it via pay
  });

  it("an infeasible story is CLAMPED, and still lands on the target exactly", () => {
    const doc = author(1.0);                       // "make it ALL about employment" — impossible here
    const ctx = imposedEffectContext(doc)!;
    const { gamma, delta } = coefs(doc);
    const d = ctx.decompose(gamma, delta);
    expect(d.ate).toBeCloseTo(1794, 4);            // truth intact
    // The wall no longer binds at $1,794 (max extensive-only is $1,835), so a 100% request is FEASIBLE now:
    // the gate really can do all of it. That is a property of the corrected DGP, not a broken clamp — the
    // clamp is exercised against a target the gate cannot reach in imposedEffectSolve.test.ts.
    expect(d.extensive / 1794).toBeCloseTo(1, 2);
    expect(delta).toBeGreaterThanOrEqual(ctx.deltaFloor - 1e-9);
  });

  it("re-authoring stays a fixed point (no drift, so it keeps the short share link)", () => {
    const once = author(0.4);
    const twice = reconcilePins(once).document;
    expect(JSON.stringify(twice.simulation)).toBe(JSON.stringify(once.simulation));
  });

  // FREE MODE (pad unlocked): dragging to an arbitrary (γ,δ) does NOT store coefficients. We read the target
  // AND the split off that point and re-author the ESTIMAND; the engine derives γ/δ from it.
  //
  // What round-trips is the ESTIMAND, not the coefficients — and that distinction is the whole thesis. The
  // new δ changes the offset the confounders are fit against, so the η's legitimately shift and the engine
  // lands on a slightly DIFFERENT coefficient that delivers the SAME dollar effect and the SAME split. The
  // estimand is honored exactly; the coefficient is just whatever encodes it against the current fit. (If we
  // had stored the coefficient instead, this shift is precisely the silent lie we would have shipped.)
  it("free-drag: the ESTIMAND round-trips exactly (the coefficients need not)", () => {
    const ctx0 = imposedEffectContext(base)!;
    // δ is in DOLLARS on this DGP's intensive link (a per-worker raise), so the dragged points are dollar
    // amounts — and the ATE is read from decompose(), which is link-agnostic, rather than from the log
    // link's closed form e^δ·S(γ) − C₀.
    for (const [gamma, delta] of [[0.9, 900], [2.2, 300], [0.3, 1500]] as const) {
      const ate = ctx0.decompose(gamma, delta).ate;               // what that DGP would impose
      const share = ctx0.decompose(gamma, delta).extensive / ate;
      const doc = reconcilePins(setImposedEffect(base, { target: ate, extensiveShare: share })).document;

      const back = coefs(doc);
      const got = imposedEffectContext(doc)!.decompose(back.gamma, back.delta);
      expect(got.ate).toBeCloseTo(ate, 4);                        // the dollar effect you chose: exact
      expect(got.extensive / got.ate).toBeCloseTo(share, 3);      // the story you chose: exact
      expect(back.gamma).toBeCloseTo(gamma, 1);                   // coefficients land NEAR the dragged point,
      expect(back.delta).toBeCloseTo(delta, -2);                  // shifted only by the confounders' refit
    }
  });
});
