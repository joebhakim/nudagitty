import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EXAMPLES, exampleDocument } from "../examples";
import { normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph";
import { runSimulation } from "../simulation/core";
import { lowerResolvedDgp } from "./lowerResolvedDgp";
import { migrateGraphDocumentV2 } from "./migrateV2";
import { resolveDgp } from "./resolveDgp";

describe("internal ResolvedDgp execution lowering", () => {
  it("materializes byte-equivalent equation mechanisms for every curated example", () => {
    for (const example of EXAMPLES) {
      const original = exampleDocument(example.id)!;
      const migrated = migrateGraphDocumentV2(original).document;
      const resolution = resolveDgp(migrated);
      if (!resolution.execution.ok) throw new Error(`${example.id}: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`);
      const lowered = lowerResolvedDgp(resolution.execution.dgp, migrated.scenario);
      for (const node of original.graph.nodes) {
        expect(normalizeNodeMechanism(lowered.spec.nodes[node.id]), `${example.id}:${node.id}`)
          .toEqual(normalizeNodeMechanism(original.simulation.nodes[node.id]));
      }
      for (const edge of original.graph.edges) {
        if (migrated.dgp.edgeRealizations[edge.id]?.kind !== "equation") continue;
        expect(normalizeEdgeMechanism(lowered.spec.edges[edge.id]), `${example.id}:${edge.id}`)
          .toEqual(normalizeEdgeMechanism(original.simulation.edges[edge.id]));
      }
    }
  }, 60000);

  it("retains seeded large-array hashes across equation, replay, fit, copula, and selection examples", () => {
    for (const id of [
      "confounder-joint-copula",
      "lalonde-recover-rct",
      "lalonde-fit-recover",
      "lalonde-fit-recover-2part",
      "fit-joint-perturb",
      "case-control-selection"
    ]) {
      const original = exampleDocument(id)!;
      const migrated = migrateGraphDocumentV2(original).document;
      const resolution = resolveDgp(migrated);
      if (!resolution.execution.ok) throw new Error(`${id}: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`);
      const lowered = lowerResolvedDgp(resolution.execution.dgp, migrated.scenario);
      const before = runSimulation(original.graph, original.simulation);
      const after = runSimulation(lowered.graph, lowered.spec);
      expect(sampleHash(after), id).toBe(sampleHash(before));
    }
  }, 120000);
});

function sampleHash(result: ReturnType<typeof runSimulation>): string {
  const hash = createHash("sha256");
  hash.update("nudagitty-resolved-lowering-v1\0");
  for (const id of Object.keys(result.nodeStates).sort()) {
    hash.update(id);
    const values = result.nodeStates[id]?.empirical.samples ?? [];
    const bytes = Buffer.allocUnsafe(values.length * 8);
    values.forEach((value, index) => bytes.writeDoubleLE(value, index * 8));
    hash.update(bytes);
  }
  return hash.digest("hex");
}
