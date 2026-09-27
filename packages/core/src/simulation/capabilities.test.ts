import { describe, expect, it } from "vitest";
import { defaultEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import { parseModel } from "../graph/parser";
import { createSeededRandomSource } from "../stats/distributions";
import { buildPreparedLinearGaussianJointResult, conditionPreparedLinearGaussianJointResult } from "./analytic";
import { compilePreparedModelResult } from "./compiled";
import { runSimulation } from "./core";
import { simulatePreparedLinearGaussianImportanceResult } from "./empirical";
import { prepareLegacyDgp as prepareDgp } from "./prepare";

describe("prepared simulation capabilities", () => {
  it("returns an explicit optimized-backend decline instead of an unexplained null", () => {
    const document = parseModel(`dag { X }`).document;
    const x = document.graph.nodes[0]!;
    x.variable = normalizeVariableModel({ ...x.variable, valueType: "semicontinuous" });
    document.simulation.nodes.X = normalizeNodeMechanism({
      distribution: { kind: "constant", value: 1 },
      noise: { kind: "constant", value: 0 },
      combiner: "positive_softplus"
    });
    const prepared = prepareDgp(document.graph, document.simulation);

    expect(prepared.capabilities.optimizedForward).toMatchObject({
      available: false,
      reasons: [{ backend: "optimized_forward", code: "semicontinuous_node", nodeId: "X" }]
    });
    expect(compilePreparedModelResult(prepared)).toMatchObject({
      ok: false,
      reasons: [{ code: "semicontinuous_node", nodeId: "X" }]
    });
  });

  it("derives analytic joint and conditioning declines from prepared facts", () => {
    const document = parseModel(`dag {
      X
      Y
      X -> Y
    }`).document;
    document.simulation.nodes.X = normalizeNodeMechanism({
      distribution: { kind: "normal", mean: 0, sd: 1 },
      noise: { kind: "constant", value: 0 }
    });
    document.simulation.nodes.Y = normalizeNodeMechanism({
      intercept: 0,
      noise: { kind: "normal", mean: 0, sd: 1 }
    });
    document.simulation.edges[document.graph.edges[0]!.id] = {
      ...defaultEdgeMechanism("quadratic"),
      beta1: 1,
      beta2: 0.5
    };
    document.simulation.selections.Y = {
      operator: "at_least",
      value: 1,
      upper: null,
      valueRef: null,
      upperRef: null,
      sampling: "analytic"
    };
    const prepared = prepareDgp(document.graph, document.simulation);
    const joint = buildPreparedLinearGaussianJointResult(prepared);

    expect(prepared.capabilities.linearGaussianJoint).toMatchObject({
      available: false,
      reasons: [{ code: "nonlinear_edge", nodeId: "Y" }]
    });
    expect(prepared.capabilities.analyticConditioning).toMatchObject({
      available: false,
      reasons: [{ backend: "analytic_conditioning", code: "nonlinear_edge", nodeId: "Y" }]
    });
    expect(joint).toMatchObject({ ok: false, reasons: [{ code: "nonlinear_edge" }] });

    const simulation = runSimulation(document.graph, document.simulation);
    expect(simulation.diagnostics).toContain(
      "Analytic inference is not available for the active conditioning filters: Node Y has a non-linear edge from X; using empirical inference."
    );
  });

  it("records condition-shape reasons separately for analytic and importance backends", () => {
    const document = parseModel(`dag { X Y }`).document;
    for (const id of ["X", "Y"]) {
      document.simulation.nodes[id] = normalizeNodeMechanism({
        distribution: { kind: "normal", mean: 0, sd: 1 },
        noise: { kind: "constant", value: 0 }
      });
    }
    document.simulation.selections.X = {
      operator: "one_of",
      value: 0,
      values: [0, 1],
      upper: null,
      valueRef: null,
      upperRef: null,
      sampling: "analytic"
    };
    document.simulation.selections.Y = {
      operator: "at_least",
      value: 0,
      upper: null,
      valueRef: null,
      upperRef: null,
      sampling: "analytic"
    };
    const prepared = prepareDgp(document.graph, document.simulation);

    expect(prepared.capabilities.linearGaussianJoint.available).toBe(true);
    expect(prepared.capabilities.analyticConditioning).toMatchObject({
      available: false,
      reasons: [{ code: "discrete_set", conditionId: "X" }]
    });
    expect(prepared.capabilities.linearGaussianImportance.available).toBe(false);
    expect(prepared.capabilities.linearGaussianImportance.reasons.map((reason) => reason.code)).toContain("condition_count");
  });

  it("reports numerical declines after static analytic capability succeeds", () => {
    const document = parseModel(`dag { X }`).document;
    document.simulation.nodes.X = normalizeNodeMechanism({
      distribution: { kind: "constant", value: 0 },
      noise: { kind: "constant", value: 0 }
    });
    document.simulation.selections.X = {
      operator: "at_least",
      value: 1,
      upper: null,
      valueRef: null,
      upperRef: null,
      sampling: "importance"
    };
    const prepared = prepareDgp(document.graph, document.simulation);
    const joint = buildPreparedLinearGaussianJointResult(prepared);
    if (!joint.ok) throw new Error("constant joint should be structurally supported");

    expect(prepared.capabilities.analyticConditioning.available).toBe(true);
    expect(prepared.capabilities.linearGaussianImportance.available).toBe(true);
    expect(conditionPreparedLinearGaussianJointResult(prepared, joint.value)).toMatchObject({
      ok: false,
      reasons: [{ code: "numerical_conditioning_failed" }]
    });
    expect(simulatePreparedLinearGaussianImportanceResult(
      prepared,
      10,
      createSeededRandomSource(1)
    )).toMatchObject({
      ok: false,
      reasons: [{ code: "numerical_proposal_failed" }]
    });
  });
});
