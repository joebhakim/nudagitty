import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { legacyComputationDocument } from "../compatibility/computationDocument";
import { migrateGraphDocumentV2 } from "../compatibility/migrateV2";
import { EXAMPLES } from "../examples/index";
import { normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import { hydrateModelDocument } from "../model/lifecycle";
import { runResolvedSimulation, runSimulation } from "../simulation/core";
import { lowerResolvedDgp } from "./lowerResolvedDgp";

describe("internal ResolvedDgp execution lowering", () => {
  it("projects canonical response laws and equation mechanisms for every curated example", () => {
    for (const example of EXAMPLES) {
      const original = legacyExampleFixture(example.id)!;
      const hydrated = hydrateModelDocument(migrateGraphDocumentV2(original).document);
      if (!hydrated) throw new Error(`${example.id}: migration could not be hydrated`);
      const { document: migrated, resolution } = hydrated;
      if (!resolution.execution.ok) throw new Error(`${example.id}: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`);
      const lowered = lowerResolvedDgp(resolution.execution.dgp, migrated.scenario);
      for (const node of migrated.graph.nodes) {
        expect(normalizeNodeMechanism(lowered.spec.nodes[node.id]).response, `${example.id}:${node.id}`)
          .toEqual(resolution.execution.dgp.nodeMechanisms[node.id]?.response);
      }
      for (const edge of migrated.graph.edges) {
        if (migrated.dgp.edgeRealizations[edge.id]?.kind !== "equation") continue;
        const realization = resolution.execution.dgp.edgeRealizations[edge.id];
        if (realization?.kind !== "equation") throw new Error(`${example.id}:${edge.id}: equation did not resolve`);
        expect(normalizeEdgeMechanism(lowered.spec.edges[edge.id]), `${example.id}:${edge.id}`)
          .toEqual(realization.mechanism);
      }
    }
  }, 60000);

  it("retains seeded large-array hashes through the legacy computation projection", () => {
    for (const id of [
      "confounder-joint-copula",
      "lalonde-recover-rct",
      "lalonde-fit-recover",
      "lalonde-fit-recover-2part",
      "fit-joint-perturb",
      "case-control-selection"
    ]) {
      const original = legacyExampleFixture(id)!;
      const hydrated = hydrateModelDocument(migrateGraphDocumentV2(original).document);
      if (!hydrated) throw new Error(`${id}: migration could not be hydrated`);
      const { document: migrated, resolution } = hydrated;
      if (!resolution.execution.ok) throw new Error(`${id}: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`);
      const compatibility = legacyComputationDocument(migrated);
      const projected = runSimulation(compatibility.graph, compatibility.simulation);
      const direct = runResolvedSimulation(resolution.execution, migrated.scenario);
      expect(sampleHash(direct), id).toBe(sampleHash(projected));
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
