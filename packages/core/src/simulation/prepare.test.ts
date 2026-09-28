import { describe, expect, it } from "vitest";
import { topologicalOrder } from "../analysis/graph";
import { lookupDataset } from "../data/registry";
import {
  defaultEdgeMechanism,
  directedParents,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  normalizeVariableModel
} from "../graph/index";
import { parseModel } from "../graph/parser";
import { copulaBlockStatuses } from "../model/sources/copulaPolicy";
import { createSeededRandomSource } from "../stats/distributions";
import type { GraphEdge } from "../graph/types";
import { buildLinearGaussianJoint } from "./analytic";
import { compileModel, runCompiledForward } from "./compiled";
import { activeSelectionConditions } from "./conditioning";
import { simulateEmpiricalDistributions } from "./empirical";
import { runInterpretedForward } from "./forward";
import { empiricalSampleSize } from "./math";
import { prepareLegacyDgp as prepareDgp } from "./prepare";

describe("prepareDgp", () => {
  it("shadows every legacy structural derivation before executors consume it", () => {
    const document = parseModel(`dag {
      Row
      A
      B
      C
      Row -> A
      Row -> B
      A -> C
    }`).document;
    const rowA = document.graph.edges.find((edge) => edge.target === "A")!;
    const rowB = document.graph.edges.find((edge) => edge.target === "B")!;
    const aC = document.graph.edges.find((edge) => edge.target === "C")!;
    document.simulation.edges[rowA.id] = { ...defaultEdgeMechanism("table_lookup"), dataset: "fixture", dataColumn: 0 };
    document.simulation.datasets = {
      fixture: { name: "fixture", source: "prepare test", columns: ["A"], rows: [[2]], covariates: ["A"] }
    };
    document.simulation.edges[rowB.id] = { ...defaultEdgeMechanism(), coefficient: 8, enabled: false };
    document.simulation.edges[aC.id] = defaultEdgeMechanism("absorbing");
    document.simulation.selections.C = {
      operator: "between",
      value: 1,
      upper: 4,
      valueRef: null,
      upperRef: null,
      sampling: "rejection"
    };

    // Independent expressions copied from the old entry points and sampling loops.
    const expectedActive = {
      ...document.graph,
      edges: document.graph.edges.filter(
        (edge) => edge.kind === "directed" && normalizeEdgeMechanism(document.simulation.edges[edge.id]).enabled
      )
    };
    const expectedOrder = topologicalOrder(expectedActive)!;
    const expectedNodes = new Map(expectedActive.nodes.map((node) => [node.id, node]));
    const prepared = prepareDgp(document.graph, document.simulation);

    expect(prepared.activeGraph.edges.map((edge) => edge.id)).toEqual(expectedActive.edges.map((edge) => edge.id));
    expect(prepared.order).toEqual(expectedOrder);
    expect([...prepared.indexById]).toEqual(expectedOrder.map((id, index) => [id, index]));
    expect(prepared.selectionConditions).toEqual(activeSelectionConditions(document.simulation, expectedActive));
    expect(prepared.sampleCount).toBe(empiricalSampleSize(expectedActive));
    expect(prepared.copulaStatuses).toEqual(copulaBlockStatuses(expectedActive, document.simulation));

    for (const [index, id] of expectedOrder.entries()) {
      const legacyParents = directedParents(expectedActive, id);
      const legacyEdges = legacyParents.map((parent) => expectedActive.edges.find(
        (edge) => edge.kind === "directed" && edge.source === parent && edge.target === id
      )!);
      const legacyMechanisms = legacyEdges.map((edge) => normalizeEdgeMechanism(document.simulation.edges[edge.id]));
      const mechanism = normalizeNodeMechanism(document.simulation.nodes[id]);
      const node = prepared.nodeById.get(id)!;

      expect(node.index).toBe(index);
      expect(node.node).toBe(expectedNodes.get(id));
      expect(node.variable).toEqual(normalizeVariableModel(expectedNodes.get(id)?.variable));
      expect(node.mechanism).toEqual(mechanism);
      expect(node.incoming.map((edge) => edge.edge)).toEqual(legacyEdges);
      expect(node.incoming.map((edge) => edge.mechanism)).toEqual(legacyMechanisms);
      expect(node.activeIncoming).toEqual(node.incoming);
      expect(node.incoming.map((edge) => edge.index)).toEqual(legacyEdges.map((edge) => expectedActive.edges.indexOf(edge)));
      expect(node.regularIncoming.map((edge) => edge.edge.id)).toEqual(
        legacyEdges.filter((_, edgeIndex) => legacyMechanisms[edgeIndex]?.kind !== "absorbing").map((edge) => edge.id)
      );
      expect(node.absorbingIncoming.map((edge) => edge.edge.id)).toEqual(
        legacyEdges.filter((_, edgeIndex) => legacyMechanisms[edgeIndex]?.kind === "absorbing").map((edge) => edge.id)
      );
      const legacyRawLookup = legacyMechanisms.some((edge) => edge.kind === "table_lookup") && mechanism.interactions.length === 0;
      expect(node.empiricalBlockId !== null).toBe(legacyRawLookup);
      expect(node.source).toBe(legacyRawLookup ? "empirical" : "equation");
    }
  });

  it("preserves disabled-parent shape for the existing low-level helper APIs", () => {
    const document = parseModel(`dag {
      X
      Y
      X -> Y
    }`).document;
    document.simulation.nodes.X = normalizeNodeMechanism({
      distribution: { kind: "constant", value: 2 },
      noise: { kind: "constant", value: 0 }
    });
    document.simulation.nodes.Y = normalizeNodeMechanism({
      distribution: { kind: "constant", value: 91 },
      intercept: 7,
      noise: { kind: "constant", value: 3 }
    });
    const edge = document.graph.edges[0]!;
    document.simulation.edges[edge.id] = { ...defaultEdgeMechanism(), coefficient: 100, enabled: false };
    const order = topologicalOrder(document.graph)!;

    const interpreted = runInterpretedForward(
      document.graph,
      document.simulation,
      order,
      createSeededRandomSource(1),
      2
    );
    const compiled = compileModel(document.graph, document.simulation, order)!;
    const optimized = runCompiledForward(compiled, document.simulation, createSeededRandomSource(1), 2);
    const joint = buildLinearGaussianJoint(document.graph, document.simulation, order)!;
    const empirical = simulateEmpiricalDistributions(document.graph, document.simulation, order);

    // The disabled edge contributes nothing, but legacy direct helpers classified Y as structural
    // before skipping it. Therefore Y uses intercept + noise (10), not its root distribution (91).
    expect(interpreted.samples.Y).toEqual([10, 10]);
    expect(optimized.samples.Y).toEqual([10, 10]);
    expect(joint.mean[joint.ids.indexOf("Y")]).toBe(10);
    expect(empirical.byNode.Y?.mean).toBe(10);
  });

  it("owns active-graph filtering, diagnostics, ordering, and dataset registration", () => {
    const document = parseModel(`mag {
      A
      B
      C
      A -> B
      B -> C
    }`).document;
    const disabled = document.graph.edges.find((edge) => edge.source === "B")!;
    document.simulation.edges[disabled.id] = { ...defaultEdgeMechanism(), enabled: false };
    document.graph.edges.push({ id: "ignored", source: "A", target: "C", kind: "bidirected" });
    document.simulation.edges.ignored = defaultEdgeMechanism();
    document.simulation.datasets = {
      fixture: {
        name: "fixture",
        source: "prepare test",
        columns: ["x"],
        rows: [[4]],
        covariates: ["x"]
      }
    };

    const prepared = prepareDgp(document.graph, document.simulation);

    expect(prepared.valid).toBe(true);
    expect(prepared.activeGraph.edges.map((edge) => edge.id)).toEqual([
      document.graph.edges.find((edge) => edge.source === "A" && edge.target === "B")!.id
    ]);
    expect(prepared.order).toEqual(["A", "C", "B"]);
    expect(prepared.disabledEdgeCount).toBe(1);
    expect(prepared.diagnostics).toEqual([
      "Simulation is only enabled for DAG-like graphs.",
      "Simulation ignores non-directed edges.",
      "1 disabled directed edge is omitted."
    ]);
    expect(lookupDataset("fixture")?.rows).toEqual([[4]]);
  });

  it("normalizes and classifies node inputs without changing replay semantics", () => {
    const document = parseModel(`dag {
      Row
      Guard
      Replay
      Mixed
      Row -> Replay
      Guard -> Replay
      Row -> Mixed
    }`).document;
    document.simulation.nodes.Mixed = normalizeNodeMechanism({
      interactions: [{ id: "mixed", kind: "product", left: "Row", right: "Row", coefficient: 1 }]
    });
    for (const edge of document.graph.edges) {
      document.simulation.edges[edge.id] = edge.source === "Row"
        ? { ...defaultEdgeMechanism("table_lookup"), dataset: "missing", dataColumn: 0 }
        : defaultEdgeMechanism("absorbing");
    }
    document.simulation.datasets = {
      missing: { name: "missing", source: "prepare test", columns: ["x"], rows: [[4]], covariates: ["x"] }
    };

    const prepared = prepareDgp(document.graph, document.simulation);
    const replay = prepared.nodeById.get("Replay")!;
    const mixed = prepared.nodeById.get("Mixed")!;

    expect(prepared.nodeById.get("Row")?.source).toBe("equation");
    expect(replay.source).toBe("empirical");
    expect(replay.empiricalBlockId).not.toBeNull();
    expect(replay.absorbingIncoming).toHaveLength(1);
    expect(mixed.source).toBe("equation");
    expect(mixed.empiricalBlockId).toBeNull();
  });

  it("preserves the legacy first-match behavior for parallel same-endpoint edges", () => {
    const document = parseModel(`dag {
      A
      B
      A -> B
    }`).document;
    const first = document.graph.edges[0]!;
    const parallel: GraphEdge = { ...first, id: "parallel" };
    document.graph.edges.push(parallel);
    document.simulation.edges[first.id] = { ...defaultEdgeMechanism(), coefficient: 2 };
    document.simulation.edges[parallel.id] = { ...defaultEdgeMechanism(), coefficient: 99 };

    const prepared = prepareDgp(document.graph, document.simulation);
    const incoming = prepared.nodeById.get("B")!.incoming;

    expect(incoming.map((edge) => edge.edge.id)).toEqual([first.id, first.id]);
    expect(incoming.map((edge) => edge.mechanism.coefficient)).toEqual([2, 2]);
  });

  it("reports enabled directed cycles while retaining an explicitly supplied low-level order", () => {
    const document = parseModel(`dag {
      A
      B
      A -> B
      B -> A
    }`).document;

    const ordinary = prepareDgp(document.graph, document.simulation);
    expect(ordinary.valid).toBe(false);
    expect(ordinary.order).toEqual([]);
    expect(ordinary.nodes).toEqual([]);
    expect(ordinary.diagnostics.at(-1)).toBe("Simulation disabled because the enabled directed graph contains a cycle.");

    const lowLevel = prepareDgp(document.graph, document.simulation, ["A", "B"]);
    expect(lowLevel.valid).toBe(false);
    expect(lowLevel.nodes.map((node) => node.id)).toEqual(["A", "B"]);
  });
});
