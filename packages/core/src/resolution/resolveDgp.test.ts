import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { migrateGraphDocumentV2 } from "../compatibility/migrateV2";
import { describeDatasetAsset, documentDatasetAssets } from "../data/assets";
import { lookupDataset } from "../data/registry";
import { EXAMPLES } from "../examples/index";
import { cloneDocument, normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import { parameterRefKey, type CopulaFitSpec, type EquationFitSpec } from "../model/types";
import { resolveDgp } from "./resolveDgp";

const NO_ASSETS = { resolve: () => null };

describe("schema-v3 DGP resolution", () => {
  it("validates every migrated curated example into an executable concrete DGP", () => {
    const failures: string[] = [];
    for (const example of EXAMPLES) {
      const migrated = migrateGraphDocumentV2(legacyExampleFixture(example.id)!).document;
      const before = JSON.stringify(migrated);
      const result = resolveDgp(migrated);
      if (!result.execution.ok) {
        failures.push(`${example.id}: ${result.execution.diagnostics.map((diagnostic) => `${diagnostic.code}:${diagnostic.message}`).join(" | ")}`);
      }
      expect(JSON.stringify(migrated), example.id).toBe(before);
    }
    expect(failures).toEqual([]);
  }, 60000);

  it("recomputes the known equation-fit/imposed-effect component without document mutation", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover-2part")!).document;
    const empty = { status: "unresolved" as const, parameters: [], artifacts: [], fits: {}, constraints: {} };
    const before = JSON.stringify(migrated);
    const result = resolveDgp(migrated, undefined, empty, { mode: "recompute" });
    const repeated = resolveDgp(migrated, undefined, empty, { mode: "recompute" });
    expect(result.execution.ok, result.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toBe(true);
    expect(JSON.stringify(migrated)).toBe(before);
    expect(result.materialization.status).toBe("current");
    expect(result.materialization).toEqual(repeated.materialization);
    expect(result.materialization.parameters.every((parameter) => Number.isFinite(parameter.value))).toBe(true);
  }, 60000);

  it("marks a parent/recipe mismatch stale instead of rewriting the recipe", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    const fit = migrated.dgp.fits.find((candidate) => candidate.kind === "equation" && candidate.nodeId === "Earnings_78")!;
    if (fit.kind !== "equation") throw new Error("expected equation fit");
    fit.predictors = fit.predictors.slice(1);
    const result = resolveDgp(migrated);
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "fit_parent_mismatch", unitId: fit.id }));
    expect(result.materialization.fits[fit.id]?.status).not.toBe("current");
  });

  it("rejects duplicate parameter authority rather than choosing one", () => {
    const migrated = migrateGraphDocumentV2(cloneDocument(legacyExampleFixture("confounder-joint-copula")!)).document;
    migrated.dgp.parameters.push(structuredClone(migrated.dgp.parameters[0]!));
    const result = resolveDgp(migrated);
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "duplicate_authority")).toBe(true);
  });

  it("rejects fitted/derived ownership overlap rather than choosing a producer", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    const derived = migrated.dgp.parameters.find((parameter) => parameter.authority.kind === "derived")!;
    const fit = migrated.dgp.fits.find((candidate): candidate is EquationFitSpec =>
      candidate.kind === "equation" && candidate.nodeId === "Earnings_78")!;
    migrated.dgp.parameters.push({ ref: structuredClone(derived.ref), authority: { kind: "fitted", fitId: fit.id } });
    const result = resolveDgp(migrated);
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "duplicate_authority",
      parameter: parameterRefKey(derived.ref)
    }));
  });

  it("executes a detached fitted equation snapshot when fitting rows are absent", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    for (const block of Object.values(migrated.dgp.empiricalBlocks)) {
      for (const member of block.members) migrated.dgp.nodeSources[member.nodeId] = { kind: "equation" };
    }
    migrated.dgp.empiricalBlocks = {};
    for (const [edgeId, realization] of Object.entries(migrated.dgp.edgeRealizations)) {
      if (realization.kind === "source_relation" && realization.blockKind === "empirical") {
        migrated.dgp.edgeRealizations[edgeId] = { kind: "legacy_noop", edgeId, reason: "attachment_only" };
      }
    }

    const current = resolveDgp(migrated);
    const detached = resolveDgp(migrated, NO_ASSETS);
    expect(current.execution.ok, current.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toBe(true);
    expect(detached.execution.ok, detached.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toBe(true);
    if (!current.execution.ok || !detached.execution.ok) throw new Error("expected executable current and detached models");
    expect(detached.execution.dgp).toEqual(current.execution.dgp);
    expect(detached.materialization.status).toBe("detached");
    expect(Object.values(detached.materialization.fits).every((fit) => fit.status === "detached")).toBe(true);
    expect(detached.diagnostics).toContainEqual(expect.objectContaining({ code: "missing_asset", severity: "warning" }));
  });

  it("does not confuse detached fit availability with missing empirical source rows", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    const result = resolveDgp(migrated, NO_ASSETS);
    expect(result.execution.ok).toBe(false);
    expect(result.materialization.status).toBe("detached");
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "missing_asset",
      blockId: expect.any(String)
    }));
  });

  it("diagnoses a missing migration-only observed term asset instead of reaching lowering", () => {
    const input = cloneDocument(legacyExampleFixture("lalonde-recover-rct")!);
    const lookup = input.graph.edges.find((edge) => normalizeEdgeMechanism(input.simulation.edges[edge.id]).kind === "table_lookup")!;
    input.simulation.nodes[lookup.target] = {
      ...normalizeNodeMechanism(input.simulation.nodes[lookup.target]),
      interactions: [{ id: "legacy-observed-interaction", kind: "product", left: lookup.target, right: lookup.target, coefficient: 0.5 }]
    };
    const migrated = migrateGraphDocumentV2(input).document;
    expect(Object.values(migrated.dgp.edgeRealizations)).toContainEqual(expect.objectContaining({ kind: "legacy_observed_term" }));
    const result = resolveDgp(migrated, NO_ASSETS);
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "missing_asset", edgeId: lookup.id }));
  });

  it("marks a saved fit stale when a located asset has the wrong fingerprint", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    const fit = migrated.dgp.fits.find((candidate): candidate is EquationFitSpec =>
      candidate.kind === "equation" && candidate.nodeId === "Earnings_78")!;
    const defaults = documentDatasetAssets(migrated);
    const original = defaults.resolve(fit.datasetId)!;
    const changed = structuredClone(original.dataset);
    changed.rows[0]![0] = (changed.rows[0]![0] ?? 0) + 0.25;
    const assets = {
      resolve(datasetId: string) {
        return datasetId === fit.datasetId ? describeDatasetAsset(datasetId, changed) : defaults.resolve(datasetId);
      }
    };

    const result = resolveDgp(migrated, assets);
    expect(result.execution.ok).toBe(false);
    expect(result.materialization.fits[fit.id]?.status).toBe("stale");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "asset_fingerprint_mismatch")).toBe(true);
  });

  it("reports missing unit materialization as unresolved in validation mode", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    const empty = { status: "unresolved" as const, parameters: [], artifacts: [], fits: {}, constraints: {} };
    const result = resolveDgp(migrated, undefined, empty);
    expect(result.execution.ok).toBe(false);
    expect(result.materialization.status).toBe("unresolved");
    expect(Object.values(result.materialization.fits)).toContainEqual(expect.objectContaining({ status: "unresolved" }));
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "missing_materialization" }));
  });

  it("recomputes a native copula recipe into a current artifact", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("fit-joint-perturb")!).document;
    const block = migrated.dgp.copulaBlocks[0]!;
    const authority = block.authority;
    if (authority.kind !== "fitted") throw new Error("expected fitted block");
    const frozen = migrated.dgp.fits.find((candidate) => candidate.id === authority.fitId)!;
    if (frozen.kind !== "legacy_frozen") throw new Error("expected frozen fit");
    const datasetId = "dataset:test:lalonde-obs";
    const dataset = structuredClone(lookupDataset("lalonde-obs")!);
    const asset = describeDatasetAsset(datasetId, dataset);
    migrated.data.datasets[datasetId] = {
      id: datasetId,
      name: dataset.name,
      legacyName: "lalonde-obs",
      storage: "builtin",
      fingerprint: asset.fingerprint,
      rowOrderFingerprint: asset.rowOrderFingerprint,
      columnFingerprints: asset.columnFingerprints
    };
    const members = block.nodes.map((nodeId, index) => {
      const attachment = { id: `attachment:test:${nodeId}`, nodeId, datasetId, column: index === 0 ? "age" : "education" };
      migrated.data.attachments.push(attachment);
      return { nodeId, attachmentId: attachment.id };
    });
    const fit: CopulaFitSpec = {
      kind: "copula",
      id: frozen.id,
      blockId: block.id,
      datasetId,
      members,
      algorithm: { kind: "gaussian_vine", pairwiseCap: 1500 }
    };
    migrated.dgp.fits = migrated.dgp.fits.map((candidate) => candidate.id === frozen.id ? fit : candidate);
    const empty = { status: "unresolved" as const, parameters: [], artifacts: [], fits: {}, constraints: {} };
    const defaults = documentDatasetAssets(migrated);
    const result = resolveDgp(migrated, {
      resolve(id: string) { return id === datasetId ? asset : defaults.resolve(id); }
    }, empty, { mode: "recompute" });
    expect(result.execution.ok, result.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toBe(true);
    expect(result.materialization.fits[fit.id]?.status).toBe("current");
    expect(result.materialization.artifacts).toContainEqual(expect.objectContaining({
      ref: { kind: "copula_block", blockId: block.id }
    }));
  });

  it("keeps an unset structural coefficient unresolved instead of using its template default", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("tutoring-scores")!).document;
    const parameter = migrated.dgp.parameters.find((candidate) => candidate.ref.kind === "edge_coefficient")!;
    parameter.authority = { kind: "unset" };
    const result = resolveDgp(migrated);
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "unresolved_parameter",
      parameter: parameterRefKey(parameter.ref)
    }));
  });

  it("rejects unknown resolution cycles with every member named", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    const original = migrated.dgp.fits.find((candidate): candidate is EquationFitSpec =>
      candidate.kind === "equation" && candidate.nodeId === "In_program")!;
    const split = Math.ceil(original.outputs.length / 2);
    const first: EquationFitSpec = { ...structuredClone(original), id: `${original.id}:a`, outputs: original.outputs.slice(0, split) };
    const second: EquationFitSpec = { ...structuredClone(original), id: `${original.id}:b`, outputs: original.outputs.slice(split) };
    migrated.dgp.fits = migrated.dgp.fits.flatMap((fit) => fit.id === original.id ? [first, second] : [fit]);
    const firstKeys = new Set(first.outputs.map(parameterRefKey));
    for (const parameter of migrated.dgp.parameters) {
      if (parameter.authority.kind !== "fitted" || parameter.authority.fitId !== original.id) continue;
      parameter.authority = { kind: "fitted", fitId: firstKeys.has(parameterRefKey(parameter.ref)) ? first.id : second.id };
    }
    const empty = { status: "unresolved" as const, parameters: [], artifacts: [], fits: {}, constraints: {} };
    const result = resolveDgp(migrated, undefined, empty, { mode: "recompute" });
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.code === "unknown_dependency_cycle").map((diagnostic) => diagnostic.unitId).sort())
      .toEqual([first.id, second.id].sort());
    expect(result.materialization.fits[first.id]?.status).toBe("failed");
    expect(result.materialization.fits[second.id]?.status).toBe("failed");
  });

  it("records bounded known-component nonconvergence as failed", () => {
    const migrated = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover-2part")!).document;
    migrated.dgp.constraints[0]!.target += 500;
    const empty = { status: "unresolved" as const, parameters: [], artifacts: [], fits: {}, constraints: {} };
    const result = resolveDgp(migrated, undefined, empty, { mode: "recompute", maxIterations: 1 });
    expect(result.execution.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "convergence_failed" }));
    expect(Object.values(result.materialization.constraints)).toContainEqual(expect.objectContaining({ status: "failed" }));
  }, 60000);
});
