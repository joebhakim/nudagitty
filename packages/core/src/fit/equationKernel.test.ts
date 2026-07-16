import { describe, expect, it } from "vitest";
import { defaultEdgeMechanism, normalizeNodeMechanism } from "../graph";
import { parameterRefKey } from "../resolution/schemaV3";
import { solveEquationFit } from "./equationKernel";
import { fitLinearModel } from "./regression";

describe("explicit equation fit kernel", () => {
  it("holds an authored intercept fixed when fitting only an edge coefficient", () => {
    const rows = Array.from({ length: 12 }, (_, index) => {
      const x = index - 3;
      return [x, 7 + 2 * x];
    });
    const edgeId = "edge:X->Y";
    const result = solveEquationFit({
      nodeId: "Y",
      family: "continuous_identity",
      rows,
      outcomeColumn: 1,
      mechanism: normalizeNodeMechanism({ intercept: 5, noise: { kind: "normal", mean: 0, sd: 1 } }),
      predictors: [{
        nodeId: "X",
        column: 0,
        edges: [{ edgeId, mechanism: defaultEdgeMechanism("linear") }]
      }],
      interactionColumns: { X: 0 },
      outputs: [{ kind: "edge_coefficient", edgeId }]
    });
    if (!result.ok) throw new Error(result.diagnostic);
    const expected = rows.reduce((sum, [x, y]) => sum + x! * (y! - 5), 0) /
      rows.reduce((sum, [x]) => sum + x! * x!, 0);
    expect(result.assignments.get(parameterRefKey({ kind: "edge_coefficient", edgeId }))).toBeCloseTo(expected, 12);
  });

  it("uses authored gate coefficients as offsets when fitting only the gate intercept", () => {
    const rows = [
      [-2, 0], [-2, 0], [-1, 0], [-1, 1], [0, 0], [0, 1],
      [1, 1], [1, 1], [2, 1], [2, 1], [3, 1], [3, 1]
    ];
    const coefficient = 1.25;
    const mechanism = normalizeNodeMechanism({
      intercept: 4,
      noise: { kind: "gamma", shape: 2, scale: 0.5 },
      combiner: "positive_softplus",
      gate: { intercept: -0.5, coefficients: { X: coefficient } }
    });
    const result = solveEquationFit({
      nodeId: "Y",
      family: "two_part_identity",
      rows,
      outcomeColumn: 1,
      mechanism,
      predictors: [{
        nodeId: "X",
        column: 0,
        edges: [{ edgeId: "edge:X->Y", mechanism: defaultEdgeMechanism("linear") }]
      }],
      interactionColumns: { X: 0 },
      outputs: [{ kind: "gate_intercept", nodeId: "Y" }]
    });
    if (!result.ok) throw new Error(result.diagnostic);
    const expected = fitLinearModel(
      rows.map((row) => row[1]! > 0 ? 1 : 0),
      rows.map(() => []),
      rows.map((row) => coefficient * row[0]!),
      true,
      true
    )!;
    expect(result.assignments.get(parameterRefKey({ kind: "gate_intercept", nodeId: "Y" })))
      .toBeCloseTo(expected.intercept, 12);
  });
});
