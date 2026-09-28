import { describe, expect, it } from "vitest";
import { parseCsvToDataFrame } from "../data/frame";
import { documentFromDataFrame, setPlasmodeJointMode } from "../data/import";
import { normalizeNodeMechanism } from "../graph/index";
import { createSeededRandomSource } from "../stats/distributions";
import { compilePreparedModel, runPreparedCompiledForward } from "./compiled";
import { runPreparedCanonicalForward } from "./forward";
import { prepareLegacyDgp as prepareDgp } from "./prepare";

const CSV = "x,y\n10,101\n20,202\n30,303\n40,404\n";

function imported(name: string) {
  return documentFromDataFrame(parseCsvToDataFrame(CSV), { datasetName: name });
}

describe("prepared empirical source blocks", () => {
  it("preserves joint rows and breaks them only when independent rows are requested", () => {
    const shared = imported("empirical-source-joint");
    const sharedPrepared = prepareDgp(shared.graph, shared.simulation);
    expect(sharedPrepared.valid).toBe(true);
    expect(sharedPrepared.empiricalBlocks).toHaveLength(1);
    expect(sharedPrepared.empiricalBlocks[0]).toMatchObject({ sampling: "joint_rows" });
    const joint = runPreparedCanonicalForward(sharedPrepared, createSeededRandomSource(41), 256);
    const realPairs = new Set(["10:101", "20:202", "30:303", "40:404"]);
    expect(joint.samples.x!.every((x, index) => realPairs.has(`${x}:${joint.samples.y![index]}`))).toBe(true);

    const independent = setPlasmodeJointMode(shared, "empirical-source-joint", "independent");
    const independentPrepared = prepareDgp(independent.graph, independent.simulation);
    expect(independentPrepared.valid).toBe(true);
    expect(independentPrepared.empiricalBlocks).toHaveLength(2);
    expect(independentPrepared.empiricalBlocks.every((block) => block.sampling === "independent_rows")).toBe(true);
    const shuffled = runPreparedCanonicalForward(independentPrepared, createSeededRandomSource(41), 256);
    expect(shuffled.samples.x!.some((x, index) => !realPairs.has(`${x}:${shuffled.samples.y![index]}`))).toBe(true);
  });

  it("bypasses every equation component and does so identically in both forward engines", () => {
    const document = imported("empirical-source-bypass");
    const prepared = prepareDgp(document.graph, document.simulation);
    const sourceId = document.graph.nodes.find((node) => node.roles.latent)!.id;
    const node = prepared.nodeById.get("x")!;
    const impossibleEquation = normalizeNodeMechanism({
      intercept: 1_000_000,
      noise: { kind: "normal", mean: 1_000_000, sd: 50_000 },
      combiner: "bounded_logistic",
      gate: { intercept: -1_000, coefficients: { [sourceId]: 500 } },
      interactions: [{ id: "would-dominate", kind: "product", left: sourceId, right: sourceId, coefficient: 1_000_000 }]
    });
    node.mechanism = impossibleEquation;

    const slow = runPreparedCanonicalForward(prepared, createSeededRandomSource(91), 128);
    const compiled = compilePreparedModel(prepared)!;
    const fast = runPreparedCompiledForward(compiled, prepared.spec, createSeededRandomSource(91), 128);
    expect(fast.samples).toEqual(slow.samples);
    expect(slow.samples.x!.every((value) => [10, 20, 30, 40].includes(value))).toBe(true);
    for (let index = 0; index < slow.samples.x!.length; index += 1) {
      const source = slow.samples[sourceId]![index]!;
      const row = ((Math.floor(source) % 4) + 4) % 4;
      expect(slow.samples.x![index]).toBe([10, 20, 30, 40][row]);
    }
  });

  it("keeps dynamic interventions above hard overrides and hard overrides above empirical rows", () => {
    const document = imported("empirical-source-precedence");
    document.simulation.overrides.x = 777;
    const prepared = prepareDgp(document.graph, document.simulation);
    const dynamic = ({ nodeId }: { nodeId: string }) => nodeId === "x" ? 888 : undefined;
    const dynamicRows = runPreparedCanonicalForward(prepared, createSeededRandomSource(13), 8, { intervention: dynamic });
    expect(dynamicRows.samples.x).toEqual(new Array(8).fill(888));
    const hardRows = runPreparedCanonicalForward(prepared, createSeededRandomSource(13), 8);
    expect(hardRows.samples.x).toEqual(new Array(8).fill(777));
  });

  it("rejects a multi-member joint block without its visible latent common source", () => {
    const document = imported("empirical-source-visible-latent");
    document.graph.nodes.find((node) => node.roles.latent)!.roles.latent = false;
    const prepared = prepareDgp(document.graph, document.simulation);
    expect(prepared.valid).toBe(false);
    expect(prepared.diagnostics).toContainEqual(expect.stringContaining("requires a visible latent source"));
  });

  it("projects legacy lookup plus interaction to an equation source with an explicit warning", () => {
    const document = imported("empirical-source-legacy-interaction");
    const sourceId = document.graph.nodes.find((node) => node.roles.latent)!.id;
    document.simulation.nodes.x = normalizeNodeMechanism({
      intercept: 3,
      noise: { kind: "constant", value: 0 },
      interactions: [{ id: "legacy", kind: "product", left: sourceId, right: sourceId, coefficient: 1 }]
    });
    const prepared = prepareDgp(document.graph, document.simulation);
    expect(prepared.nodeById.get("x")?.source).toBe("equation");
    expect(prepared.nodeById.get("x")?.empiricalBlockId).toBeNull();
    expect(prepared.diagnostics).toContainEqual(expect.stringContaining("lookup plus interactions"));
    const rows = runPreparedCanonicalForward(prepared, createSeededRandomSource(72), 16);
    for (let index = 0; index < rows.samples.x!.length; index += 1) {
      const source = rows.samples[sourceId]![index]!;
      const row = ((Math.floor(source) % 4) + 4) % 4;
      expect(rows.samples.x![index]).toBe(3 + [10, 20, 30, 40][row]! + source * source);
    }
  });
});
