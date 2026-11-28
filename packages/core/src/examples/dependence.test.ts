import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { fitJointFromDataset } from "../compatibility/fitJoint";
import { setCopulaCorrelation } from "../model/sources/copulaCommands";
import { simpleEdge } from "../stats/copula/vine";
import type { CopulaBlock } from "../stats/copula/types";
import { copulaBlockRung, dependenceState } from "./dependence";

/** A minimal 3-node Gaussian block with the given Tree-1 taus (Tree-2 independent). */
const gaussianBlock = (taus: number[]): CopulaBlock => ({
  id: "cov", nodes: ["A", "B", "C"], order: [0, 1, 2], depth: 2,
  edges: [taus.map((t) => simpleEdge("gaussian", t)), [simpleEdge("gaussian", 0)]]
});

describe("the dependence ladder classifies a block by its hypothesis class", () => {
  it("rung 1 — equicorrelated Gaussian (the ρ slider's shape)", () => {
    expect(copulaBlockRung(gaussianBlock([0.5, 0.5]))).toBe(1);
  });
  it("rung 2 — Gaussian, but the pairs differ", () => {
    expect(copulaBlockRung(gaussianBlock([0.5, 0.2]))).toBe(2);
  });
  it("rung 3 — a non-Gaussian family (tail dependence)", () => {
    const b = gaussianBlock([0.5, 0.5]);
    b.edges[0]![0] = simpleEdge("clayton", 0.5);
    expect(copulaBlockRung(b)).toBe(3);
  });
  it("rung 4 — a MODERATED edge (τ depends on another variable)", () => {
    const b = gaussianBlock([0.5, 0.5]);
    b.edges[1]![0] = { components: [{ family: "gaussian", rotation: 0, tau: { by: 0, constant: 0.5, mechanism: { ...simpleEdge("gaussian", 0).components[0]!.tau } as never } }], weights: [{ by: null, constant: 1 }] };
    expect(copulaBlockRung(b)).toBe(4);
  });

  it("reads the shipped examples correctly, provenance = AUTHORED", () => {
    // confounder-joint-copula: Gaussian τ=0.5 on ONE pair (2 nodes) — equicorrelated ⇒ rung 1.
    const s1 = dependenceState(legacyExampleFixture("confounder-joint-copula")!)!;
    expect(s1.rung).toBe(1);
    expect(s1.provenance).toBe("authored");

    // tail-dependent-confounders: Clayton ⇒ rung 3.
    expect(dependenceState(legacyExampleFixture("tail-dependent-confounders")!)!.rung).toBe(3);

    // moderated-confounding: τ is a step function of Sex ⇒ rung 4.
    expect(dependenceState(legacyExampleFixture("moderated-confounding")!)!.rung).toBe(4);

    // positivity-correlated-confounders: now an equicorrelated Gaussian vine (λ=0.95 both) ⇒ rung 1.
    expect(dependenceState(legacyExampleFixture("positivity-correlated-confounders")!)!.rung).toBe(1);
  });

  it("a PLASMODE joint is rung 5 (replay), provenance = fitted-from-data", () => {
    const s = dependenceState(legacyExampleFixture("lalonde-dgm-plasmode")!);
    expect(s?.rung).toBe(5);
    expect(s?.provenance).toBe("fitted");
    expect(s?.fittedFrom).toBeTruthy();
  });

  it("the ρ slider keeps a block on rung 1, and stays AUTHORED", () => {
    const doc = setCopulaCorrelation(legacyExampleFixture("confounder-joint-copula")!, 0.7);
    const s = dependenceState(doc)!;
    expect(s.rung).toBe(1);
    expect(s.provenance).toBe("authored");
  });

  it("FITTING a joint stamps provenance = fitted, and names the dataset", () => {
    const base = legacyExampleFixture("confounder-joint-copula")!;
    // Fit the two coupled covariates from the LaLonde columns (any 2 numeric columns will do here).
    const result = fitJointFromDataset(base, "lalonde-obs", [
      { nodeId: base.simulation.copulaBlocks![0]!.nodes[0]!, column: "age" },
      { nodeId: base.simulation.copulaBlocks![0]!.nodes[1]!, column: "education" }
    ]);
    expect(result).not.toBeNull();
    const s = dependenceState(result!.document)!;
    expect(s.provenance).toBe("fitted");
    expect(s.fittedFrom).toBe("lalonde-obs");
  }, 60000);
});
