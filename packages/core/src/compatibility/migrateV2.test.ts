import { legacyExampleFixture } from "./fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { parseCsvToDataFrame } from "../data/frame";
import { documentFromDataFrame, setPlasmodeJointMode } from "../data/import";
import { lookupDataset } from "../data/registry";
import { EXAMPLES } from "../examples/index";
import { cloneDocument, normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import { parameterRefKey } from "../model/types";
import { resolveDgp } from "../resolution/resolveDgp";
import type { LegacyGraphDocument } from "./types";
import { addCategoryDummies, addPointMassIndicator } from "./derivedNodes";
import { migrateGraphDocumentV2 } from "./migrateV2";

describe("schema-v2 migration", () => {
  it("is pure, deterministic, and keeps the public v2 document untouched", () => {
    const input = legacyExampleFixture("lalonde-fit-recover")!;
    const before = JSON.stringify(input);
    const first = migrateGraphDocumentV2(input);
    const second = migrateGraphDocumentV2(input);

    expect(JSON.stringify(input)).toBe(before);
    expect(first).toEqual(second);
    expect(first.document.schemaVersion).toBe(3);
    expect(first.document).not.toHaveProperty("simulation");
    expect(first.document.metadata).not.toHaveProperty("pins");
    expect(first.document.metadata).not.toHaveProperty("authored");
    expect(first.document.metadata).not.toHaveProperty("imposedEffect");
  });

  it("structurally inspects every curated example", () => {
    const unexpected: string[] = [];
    for (const example of EXAMPLES) {
      const input = legacyExampleFixture(example.id)!;
      const { document, warnings } = migrateGraphDocumentV2(input);
      const parameterKeys = document.dgp.parameters.map((parameter) => parameterRefKey(parameter.ref));

      for (const warning of warnings) {
        if ([
          "missing_dataset_asset",
          "missing_dataset_column",
          "orphan_fit_parameter",
          "unsupported_pinned_parameter",
          "unresolved_imposed_effect"
        ].includes(warning.code)) unexpected.push(`${example.id}:${warning.code}:${warning.message}`);
      }

      expect(document.id, example.id).toBe(input.id);
      expect(Object.keys(document.dgp.nodeSources).sort(), example.id)
        .toEqual(input.graph.nodes.map((node) => node.id).sort());
      expect(new Set(parameterKeys).size, example.id).toBe(parameterKeys.length);
      expect(document.data.attachments.length, example.id).toBe(countLegacyLookups(input));

      for (const attachment of document.data.attachments) {
        expect(document.data.datasets[attachment.datasetId], `${example.id}:${attachment.id}`).toBeDefined();
      }
      for (const block of Object.values(document.dgp.empiricalBlocks)) {
        expect(document.data.datasets[block.datasetId], `${example.id}:${block.id}`).toBeDefined();
        expect(block.members.length, `${example.id}:${block.id}`).toBeGreaterThan(0);
        for (const member of block.members) {
          expect(document.data.attachments.some((attachment) => attachment.id === member.attachmentId),
            `${example.id}:${member.attachmentId}`).toBe(true);
        }
      }
      for (const fit of document.dgp.fits) {
        if (fit.kind !== "equation") continue;
        for (const ref of fit.outputs) {
          expect(document.dgp.parameters.some((parameter) => parameterRefKey(parameter.ref) === parameterRefKey(ref)),
            `${example.id}:${fit.id}:${parameterRefKey(ref)}`).toBe(true);
        }
      }
      for (const constraint of document.dgp.constraints) {
        for (const ref of constraint.outputs) {
          expect(document.dgp.parameters.some((parameter) => parameterRefKey(parameter.ref) === parameterRefKey(ref)),
            `${example.id}:${constraint.id}:${parameterRefKey(ref)}`).toBe(true);
        }
      }
    }
    expect(unexpected).toEqual([]);
  });

  it("separates observed attachments, empirical sources, fits, and imposed constraints", () => {
    const replay = migrateGraphDocumentV2(legacyExampleFixture("lalonde-recover-rct")!).document;
    expect(replay.data.attachments.length).toBeGreaterThan(0);
    expect(Object.values(replay.dgp.empiricalBlocks).some((block) =>
      block.sampling === "joint_rows" && block.members.length > 1)).toBe(true);

    const fitted = migrateGraphDocumentV2(legacyExampleFixture("lalonde-fit-recover")!).document;
    expect(fitted.data.attachments.some((attachment) => attachment.nodeId === "Earnings_78")).toBe(true);
    expect(fitted.dgp.nodeSources.Earnings_78).toEqual({ kind: "equation" });
    expect(fitted.dgp.fits.some((fit) => fit.kind === "equation" && fit.nodeId === "Earnings_78")).toBe(true);
    expect(fitted.dgp.constraints).toHaveLength(1);
    const effect = fitted.dgp.constraints[0]!;
    expect(effect.kind).toBe("imposed_effect");
    for (const ref of effect.outputs) {
      expect(fitted.dgp.parameters.find((parameter) => parameterRefKey(parameter.ref) === parameterRefKey(ref))?.authority.kind)
        .toBe("derived");
    }
  });

  it("turns legacy copula membership into an explicit node source", () => {
    const input = legacyExampleFixture("confounder-joint-copula")!;
    const migrated = migrateGraphDocumentV2(input).document;
    const legacyBlock = input.simulation.copulaBlocks?.[0];
    expect(legacyBlock).toBeDefined();
    expect(migrated.dgp.copulaBlocks[0]?.authority).toEqual({ kind: "authored", value: legacyBlock });
    expect(migrated.dgp.copulaBlocks[0]?.authority.kind === "authored" && migrated.dgp.copulaBlocks[0].authority.value)
      .not.toBe(legacyBlock);
    for (const nodeId of legacyBlock!.nodes) {
      expect(migrated.dgp.nodeSources[nodeId]).toEqual({ kind: "copula", blockId: legacyBlock!.id });
    }
  });

  it("retains a legacy fitted copula as an explicit detached artifact instead of inventing a recipe", () => {
    const { document, warnings } = migrateGraphDocumentV2(legacyExampleFixture("fit-joint-perturb")!);
    const block = document.dgp.copulaBlocks[0]!;
    expect(block.authority.kind).toBe("fitted");
    const authority = block.authority;
    if (authority.kind !== "fitted") throw new Error("expected fitted copula authority");
    const fit = document.dgp.fits.find((candidate) => candidate.id === authority.fitId)!;
    expect(fit).toMatchObject({ kind: "legacy_frozen", artifact: { kind: "copula_block", blockId: block.id } });
    expect(document.materialization.fits[fit.id]?.status).toBe("detached");
    expect(document.materialization.artifacts).toContainEqual(expect.objectContaining({
      ref: { kind: "copula_block", blockId: block.id }
    }));
    expect(warnings).toContainEqual(expect.objectContaining({ code: "legacy_fitted_copula_frozen", blockId: block.id }));

    const resolution = resolveDgp(document);
    expect(resolution.execution.ok, resolution.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toBe(true);
    expect(resolution.materialization.fits[fit.id]?.status).toBe("detached");
  });

  it("reconstructs carried imports as joint or independent empirical row blocks", () => {
    const imported = documentFromDataFrame(parseCsvToDataFrame(
      "age,region,outcome\n20,A,1\n30,B,2\n40,C,3\n50,A,4\n"
    ), { datasetName: "v3-shadow-import" });
    const shared = migrateGraphDocumentV2(imported).document;
    const descriptor = Object.values(shared.data.datasets)[0]!;
    expect(descriptor.storage).toBe("carried");
    expect(descriptor.data?.rows).toHaveLength(4);
    expect(Object.values(shared.dgp.empiricalBlocks)).toHaveLength(1);
    expect(Object.values(shared.dgp.empiricalBlocks)[0]).toMatchObject({ sampling: "joint_rows" });

    const independent = migrateGraphDocumentV2(
      setPlasmodeJointMode(imported, "v3-shadow-import", "independent")
    ).document;
    expect(Object.values(independent.dgp.empiricalBlocks)).toHaveLength(3);
    expect(Object.values(independent.dgp.empiricalBlocks).every((block) => block.sampling === "independent_rows"))
      .toBe(true);
  });

  it("recovers point-mass and categorical dummy lineage from v2 lookup plumbing", () => {
    const pointMass = migrateGraphDocumentV2(
      addPointMassIndicator(legacyExampleFixture("lalonde-fit-recover")!, "Earnings_74")
    ).document;
    expect(pointMass.data.derivations).toContainEqual(expect.objectContaining({
      kind: "point_mass_indicator",
      sourceNodeId: "Earnings_74",
      sourceColumn: "re74",
      nodeId: "Earnings_74_is_zero",
      outputColumn: "u74",
      at: 0
    }));
    const originalBlock = Object.values(pointMass.dgp.empiricalBlocks).find((block) =>
      block.members.some((member) => member.nodeId === "Earnings_74"));
    const derivedBlock = Object.values(pointMass.dgp.empiricalBlocks).find((block) =>
      block.members.some((member) => member.nodeId === "Earnings_74_is_zero"));
    expect(derivedBlock?.id).toBe(originalBlock?.id);
    expect(derivedBlock?.sourceNodeId).toBe(originalBlock?.sourceNodeId);

    const imported = documentFromDataFrame(parseCsvToDataFrame(
      "region,y\nNorth,1\nSouth,2\nWest,3\nNorth,4\nSouth,5\nWest,6\n"
    ), { datasetName: "v3-shadow-dummies" });
    const withDummies = addCategoryDummies(imported, "region");
    const migrated = migrateGraphDocumentV2(withDummies).document;
    expect(migrated.data.derivations.filter((derivation) => derivation.kind === "category_indicator"))
      .toHaveLength(2);
  });

  it("keys fit materialization to selected columns rather than unrelated dataset columns", () => {
    const input = legacyExampleFixture("lalonde-fit-recover")!;
    const baseline = migrateGraphDocumentV2(input).document;
    const extended = cloneDocument(input);
    const source = lookupDataset("lalonde-obs")!;
    extended.simulation.datasets = {
      "lalonde-obs": {
        ...source,
        columns: [...source.columns, "irrelevant_shadow_test"],
        rows: source.rows.map((row, index) => [...row, index % 2])
      }
    };
    const changed = migrateGraphDocumentV2(extended).document;
    const baselineDescriptor = Object.values(baseline.data.datasets).find((dataset) => dataset.legacyName === "lalonde-obs")!;
    const changedDescriptor = Object.values(changed.data.datasets).find((dataset) => dataset.legacyName === "lalonde-obs")!;
    const baselineFit = baseline.dgp.fits.find((fit) => fit.kind === "equation" && fit.nodeId === "Earnings_78")!;
    const changedFit = changed.dgp.fits.find((fit) => fit.kind === "equation" && fit.nodeId === "Earnings_78")!;
    const baselineSource = Object.values(baseline.dgp.empiricalBlocks).find((block) => block.datasetId === baselineDescriptor.id)!;
    const changedSource = Object.values(changed.dgp.empiricalBlocks).find((block) => block.datasetId === changedDescriptor.id)!;

    expect(changedDescriptor.fingerprint).not.toBe(baselineDescriptor.fingerprint);
    expect(changedDescriptor.rowOrderFingerprint).not.toBe(baselineDescriptor.rowOrderFingerprint);
    expect(changedDescriptor.columnFingerprints.re78).toBe(baselineDescriptor.columnFingerprints.re78);
    expect(changedSource.sourceFingerprint).toBe(baselineSource.sourceFingerprint);
    expect(changed.materialization.fits[changedFit.id]!.dependencySignature)
      .toBe(baseline.materialization.fits[baselineFit.id]!.dependencySignature);
  });

  it("warns rather than guessing across the known v2 ambiguities", () => {
    const interaction = cloneDocument(legacyExampleFixture("lalonde-recover-rct")!);
    const replayEdge = interaction.graph.edges.find((edge) =>
      normalizeEdgeMechanism(interaction.simulation.edges[edge.id]).kind === "table_lookup")!;
    interaction.simulation.nodes[replayEdge.target] = {
      ...normalizeNodeMechanism(interaction.simulation.nodes[replayEdge.target]),
      interactions: [{ id: "legacy-interaction", kind: "product", left: replayEdge.target, right: replayEdge.target, coefficient: 0.5 }]
    };
    const interactionResult = migrateGraphDocumentV2(interaction);
    expect(interactionResult.document.dgp.nodeSources[replayEdge.target]).toEqual({ kind: "equation" });
    expect(interactionResult.warnings).toContainEqual(expect.objectContaining({
      code: "lookup_interaction_equation",
      nodeId: replayEdge.target
    }));

    const multiple = cloneDocument(legacyExampleFixture("lalonde-recover-rct")!);
    const duplicate = { ...replayEdge, id: `${replayEdge.id}-duplicate` };
    multiple.graph.edges.push(duplicate);
    multiple.simulation.edges[duplicate.id] = { ...normalizeEdgeMechanism(multiple.simulation.edges[replayEdge.id]) };
    const multipleResult = migrateGraphDocumentV2(multiple);
    expect(multipleResult.warnings).toContainEqual(expect.objectContaining({
      code: "ambiguous_lookup_bindings",
      nodeId: replayEdge.target
    }));
    expect(multipleResult.document.data.attachments.filter((attachment) => attachment.nodeId === replayEdge.target))
      .toHaveLength(2);

    const missing = missingDatasetFixture();
    const missingResult = migrateGraphDocumentV2(missing);
    expect(missingResult.warnings).toContainEqual(expect.objectContaining({
      code: "missing_dataset_asset",
      dataset: "v3-shadow-definitely-missing"
    }));
    expect(missingResult.warnings).toContainEqual(expect.objectContaining({
      code: "legacy_materialization_without_fingerprint",
      nodeId: "Earnings_78"
    }));
    expect(missingResult.document.materialization.status).toBe("detached");
  });
});

function countLegacyLookups(document: LegacyGraphDocument): number {
  return document.graph.edges.filter((edge) =>
    normalizeEdgeMechanism(document.simulation.edges[edge.id]).kind === "table_lookup"
  ).length;
}

function missingDatasetFixture(): LegacyGraphDocument {
  const document = cloneDocument(legacyExampleFixture("lalonde-fit-recover")!);
  delete document.simulation.datasets;
  for (const edge of document.graph.edges) {
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    if (mechanism.kind === "table_lookup") {
      document.simulation.edges[edge.id] = { ...mechanism, dataset: "v3-shadow-definitely-missing" };
    }
  }
  return document;
}
