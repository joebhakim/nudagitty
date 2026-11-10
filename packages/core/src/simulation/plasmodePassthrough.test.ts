import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";

import { runSimulation } from "../index";

// REGRESSION (2026-07-11): a data-backed node (enabled table_lookup, no interactions) IS its data cell.
// Clicking "fit" on a data column leaves a fitted root marginal behind (an intercept + noise, and for a
// binary column a bernoulli_logit combiner). Every simulation path used to ADD that on top of the looked-up
// cell — `age` became 34 + real_age + N(0,10.5) (mean ~68!), and `black` was re-drawn through the leftover
// logit instead of being the real column. That silently corrupted the covariates (and hence the
// confounding) of any user-built plasmode DGP. All three paths now neutralize the mechanism.
describe("plasmode passthrough ignores a stale fitted marginal on a data column", () => {
  // ONE simulation per document, then read every covariate out of it. The two-part example bails to the
  // interpreted path (compiled.ts can't do the gate), so each run is expensive — four of them blew vitest's
  // 5s default under suite load.
  function covariates(doc: NonNullable<ReturnType<typeof legacyExampleFixture>>) {
    const sim = runSimulation(doc.graph, doc.simulation);
    const stat = (id: string) => {
      const s = sim.nodeStates[id]?.empirical.samples ?? [];
      const mean = s.reduce((a, b) => a + b, 0) / s.length;
      const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / s.length);
      return { mean, sd };
    };
    return { age: stat("Age"), black: stat("Black") };
  }

  it("a polluted covariate simulates identically to a clean one", () => {
    const clean = covariates(legacyExampleFixture("lalonde-fit-recover-2part")!);

    // Pollute exactly as the UI would after a stray "fit" on the column.
    const dirtyDoc = legacyExampleFixture("lalonde-fit-recover-2part")!;
    dirtyDoc.simulation.nodes["Age"] = { ...dirtyDoc.simulation.nodes["Age"], intercept: 34.2257943925, noise: { kind: "normal", mean: 0, sd: 10.4978790948 } } as never;
    dirtyDoc.simulation.nodes["Black"] = { ...dirtyDoc.simulation.nodes["Black"], intercept: -0.8876801962, combiner: "bernoulli_logit" } as never;
    const dirty = covariates(dirtyDoc);

    // The stale marginal must be completely ignored — the data cell wins.
    expect(dirty.age.mean).toBeCloseTo(clean.age.mean, 6);
    expect(dirty.age.sd).toBeCloseTo(clean.age.sd, 6);
    expect(dirty.black.mean).toBeCloseTo(clean.black.mean, 6);

    // Guard the specific failure mode: age must be the real ~34, never ~68 (cell + stale intercept).
    expect(dirty.age.mean).toBeGreaterThan(30);
    expect(dirty.age.mean).toBeLessThan(40);
  }, 20000);
});
