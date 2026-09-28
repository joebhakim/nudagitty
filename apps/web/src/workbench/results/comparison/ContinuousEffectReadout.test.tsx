import type { ContinuousEffectComparison, OutcomeModelSpec } from "@nudagitty/core";
import { createLegacyGraphDocument, createNode } from "@nudagitty/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContinuousEffectReadout } from "./ContinuousEffectReadout";

const outcomeModelSpec: OutcomeModelSpec = {
  version: 1,
  exposure: { kind: "node", id: "Dose" },
  outcome: { kind: "node", id: "Recovery" },
  response: { family: "gaussian", link: "identity" },
  terms: [
    { predictor: { kind: "node", id: "Dose" }, target: { kind: "node", id: "Recovery" }, role: "exposure", basis: { kind: "linear" } },
    { predictor: { kind: "node", id: "Severity" }, target: { kind: "node", id: "Recovery" }, role: "adjustment", basis: { kind: "quadratic" } }
  ],
  modifiers: [],
  engine: "parametric"
};

const comparison: ContinuousEffectComparison = {
  xId: "Dose",
  yId: "Recovery",
  grid: [0, 1],
  loHiDose: [0.1, 0.9],
  covariates: ["Severity"],
  methods: [
    { id: "crude", label: "crude", slope: -1, standardized: -0.8, curve: [1, 0], ess: null, adjusted: false },
    { id: "g-computation", label: "g-computation", slope: 0.8, standardized: 0.64, curve: [0, 0.8], ess: null, adjusted: true },
    { id: "gps-ipw", label: "GPS-IPW", slope: 0.7, standardized: 0.56, curve: [0, 0.7], ess: 0.5, adjusted: true },
    { id: "aipw", label: "AIPW", slope: 0.8, standardized: 0.64, curve: [0, 0.8], ess: 0.5, adjusted: true },
    { id: "oracle", label: "oracle", slope: 0.8, standardized: 0.64, curve: [0, 0.8], ess: null, adjusted: true }
  ],
  overlap: null,
  xUnit: "mg",
  yUnit: "points",
  outcomeModelSpec,
  outcomeModelRefusal: null,
  shapeSensitivity: []
};

describe("ContinuousEffectReadout outcome model", () => {
  it("shows the shared response, per-predictor shapes, and modifier controls", () => {
    const document = createLegacyGraphDocument({ nodes: [
      createNode("Dose", { x: 0, y: 0 }, { exposure: true }),
      createNode("Severity", { x: 0, y: 0 }, { adjusted: true }),
      createNode("Recovery", { x: 0, y: 0 }, { outcome: true })
    ] });
    const html = renderToStaticMarkup(
      <ContinuousEffectReadout
        comparison={comparison}
        xLabel="Dose"
        yLabel="Recovery"
        graph={document.graph}
        outcomeModelSpec={outcomeModelSpec}
        onOutcomeModelSpecChange={() => {}}
      />
    );
    expect(html).toContain("Outcome response");
    expect(html).toContain("Predictor shapes");
    expect(html).toContain("Effect heterogeneity");
    expect(html).toContain("Shape of Severity in the outcome model");
    expect(html).toContain("Quadratic");
  });
});
