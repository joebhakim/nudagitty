import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { migrateGraphDocumentV2 } from "../compatibility/migrateV2";
import { describeDatasetAsset, documentDatasetAssets } from "../data/assets";
import { parseCsvToDataFrame } from "../data/frame";
import { documentFromDataFrameV3 } from "../data/import";
import { exampleModelDocument } from "../examples/documents";

import { addEdge, addNode, createNode, normalizeEdgeMechanism } from "../graph/index";
import { simpleEdge } from "../stats/copula/vine";
import { runGraphDocumentSimulation } from "../simulation/index";
import { applyDgpCommand } from "./commands";
import { createModelDocument } from "./document";
import { nodeDgpAxes } from "./provenance";
import { causalGraphProjection, relationSemantics } from "./semantics";
import { parameterRefKey } from "./types";

describe("schema-v3 authoring commands", () => {
  it("can turn an identification-only literature arrow into an authored equation explicitly", () => {
    const document = exampleModelDocument("wip-literature-fisher-tea")!;
    const edge = document.graph.edges[0]!;
    expect(document.dgp.edgeRealizations[edge.id]?.kind).toBe("structural_only");
    const result = applyDgpCommand(document, {
      kind: "set_edge_equation",
      edgeId: edge.id,
      template: normalizeEdgeMechanism({ kind: "linear", coefficient: 2, enabled: true }),
      authorCoefficient: true
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.dgp.edgeRealizations[edge.id]?.kind).toBe("equation");
    expect(authority(result.document, { kind: "edge_coefficient", edgeId: edge.id })).toEqual({ kind: "authored", value: 2 });
  });

  it("keeps a hand-built graph executable when its first arrow is drawn", () => {
    const document = createModelDocument({
      kind: "dag",
      nodes: [createNode("A", { x: 0, y: 0 }), createNode("B", { x: 160, y: 0 })],
      edges: []
    });
    const graph = addEdge(document.graph, "A", "B", "directed");
    const edge = graph.edges[0]!;
    const result = applyDgpCommand(document, { kind: "replace_graph", graph });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolution.execution.ok).toBe(true);
    expect(authority(result.document, { kind: "edge_coefficient", edgeId: edge.id }))
      .toEqual({ kind: "authored", value: 1 });
    expect(result.document.metadata.causal.edgeAssertions[edge.id]).toMatchObject({
      origin: "user_authored",
      support: "none",
      certainty: "asserted"
    });
  });

  it("lets one canvas relation be statistical, causal, or both without conflating the layers", () => {
    const document = createModelDocument({
      kind: "dag",
      nodes: [createNode("A", { x: 0, y: 0 }), createNode("B", { x: 160, y: 0 })],
      edges: []
    });
    document.scenario.overrides = { A: 2 };
    const added = applyDgpCommand(document, {
      kind: "replace_graph",
      graph: addEdge(document.graph, "A", "B", "directed")
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const edge = added.document.graph.edges[0]!;
    const scaled = applyDgpCommand(added.document, {
      kind: "set_edge_equation",
      edgeId: edge.id,
      template: normalizeEdgeMechanism({ kind: "linear", coefficient: 3, enabled: true }),
      authorCoefficient: true
    });
    expect(scaled.ok).toBe(true);
    if (!scaled.ok) return;
    const statistical = applyDgpCommand(scaled.document, {
      kind: "set_relation_semantics",
      edgeId: edge.id,
      statistical: true,
      causal: false
    });
    expect(statistical.ok).toBe(true);
    if (!statistical.ok) return;
    expect(statistical.document.dgp.edgeRealizations[edge.id]?.kind).toBe("equation");
    expect(causalGraphProjection(statistical.document).edges).toHaveLength(0);
    expect(relationSemantics(statistical.document, edge.id)).toEqual({ statistical: true, causal: false });
    const generated = runGraphDocumentSimulation(statistical.document);
    expect(generated.contributions[edge.id]).toBe(6);

    const causal = applyDgpCommand(statistical.document, {
      kind: "set_relation_semantics",
      edgeId: edge.id,
      statistical: false,
      causal: true
    });
    expect(causal.ok).toBe(true);
    if (!causal.ok) return;
    expect(causal.document.dgp.edgeRealizations[edge.id]?.kind).toBe("structural_only");
    expect(causalGraphProjection(causal.document).edges.map((candidate) => candidate.id)).toEqual([edge.id]);
    expect(relationSemantics(causal.document, edge.id)).toEqual({ statistical: false, causal: true });
    const diagram = runGraphDocumentSimulation(causal.document);
    expect(diagram.contributions[edge.id] ?? 0).toBe(0);
    expect(generated.nodeStates.B!.empirical.mean! - diagram.nodeStates.B!.empirical.mean!).toBeCloseTo(6, 10);

    const both = applyDgpCommand(causal.document, {
      kind: "set_relation_semantics",
      edgeId: edge.id,
      statistical: true,
      causal: true
    });
    expect(both.ok).toBe(true);
    if (!both.ok) return;
    expect(both.document.dgp.edgeRealizations[edge.id]?.kind).toBe("equation");
    expect(causalGraphProjection(both.document).edges).toHaveLength(1);
    expect(relationSemantics(both.document, edge.id)).toEqual({ statistical: true, causal: true });
    expect(runGraphDocumentSimulation(both.document).contributions[edge.id]).toBe(2);
  });

  it("adopts causal completeness only for an explicit question and invalidates it after a graph edit", () => {
    const document = createModelDocument({
      kind: "dag",
      nodes: [createNode("A", { x: 0, y: 0 }), createNode("B", { x: 160, y: 0 })],
      edges: []
    });
    const adopted = applyDgpCommand(document, {
      kind: "set_causal_model",
      causal: {
        ...document.metadata.causal,
        status: "working_complete",
        completeFor: [{ treatments: ["A"], outcomes: ["B"] }]
      }
    });
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;
    expect(adopted.document.metadata.causal).toMatchObject({
      status: "working_complete",
      completeFor: [{ treatments: ["A"], outcomes: ["B"] }]
    });

    const edited = applyDgpCommand(adopted.document, {
      kind: "replace_graph",
      graph: addEdge(adopted.document.graph, "A", "B", "directed")
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.document.metadata.causal.status).toBe("partial");
    expect(edited.document.metadata.causal.completeFor).toEqual([]);
  });

  it("keeps observed-row simulation executable while a new arrow waits to be fitted", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame("x\n1\n2\n3\n"), { datasetName: "new-parent" });
    const withParent = applyDgpCommand(document, {
      kind: "replace_graph",
      graph: addNode(document.graph, createNode("A", { x: 0, y: 0 }))
    });
    expect(withParent.ok).toBe(true);
    if (!withParent.ok) return;
    const graph = addEdge(withParent.document.graph, "A", "x", "directed");
    const edge = graph.edges.find((candidate) => candidate.source === "A" && candidate.target === "x")!;
    const result = applyDgpCommand(withParent.document, { kind: "replace_graph", graph });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolution.execution.ok).toBe(true);
    expect(authority(result.document, { kind: "edge_coefficient", edgeId: edge.id }))
      .toEqual({ kind: "unset" });
    const equation = applyDgpCommand(result.document, {
      kind: "set_scenario_value_source", nodeId: "x", source: { kind: "equation" }
    });
    expect(equation.ok).toBe(true);
    if (equation.ok) expect(equation.resolution.execution.ok).toBe(false);
  });

  it("authors only one edited fitted slot and preserves sibling ownership and mechanism form", () => {
    const document = migrated("lalonde-fit-recover");
    const fit = document.dgp.fits.find((candidate) => candidate.kind === "equation" && candidate.outputs.length > 1);
    if (!fit || fit.kind !== "equation") throw new Error("fixture has no multi-output equation fit");
    const edited = fit.outputs.find((ref) => ref.kind === "edge_coefficient") ?? fit.outputs[0]!;
    const sibling = fit.outputs.find((ref) => parameterRefKey(ref) !== parameterRefKey(edited))!;
    const originalRealization = edited.kind === "edge_coefficient"
      ? document.dgp.edgeRealizations[edited.edgeId]
      : undefined;
    const form = originalRealization?.kind === "equation"
      ? normalizeEdgeMechanism(originalRealization.template).kind
      : null;

    const result = applyDgpCommand(document, { kind: "set_parameter", ref: edited, value: 17.25 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(authority(result.document, edited)).toEqual({ kind: "authored", value: 17.25 });
    expect(authority(result.document, sibling)).toEqual({ kind: "fitted", fitId: fit.id });
    const remaining = result.document.dgp.fits.find((candidate) => candidate.id === fit.id);
    expect(remaining?.kind === "equation" ? remaining.outputs.map(parameterRefKey) : []).not.toContain(parameterRefKey(edited));
    if (edited.kind === "edge_coefficient") {
      const realization = result.document.dgp.edgeRealizations[edited.edgeId];
      expect(realization?.kind === "equation" ? normalizeEdgeMechanism(realization.template).kind : null).toBe(form);
    }
  });

  it("marks a changed fitted mechanism stale and preserves that form when refitted", () => {
    const document = exampleModelDocument("lalonde-fit-recover")!;
    const fit = document.dgp.fits.find((candidate) => candidate.kind === "equation" && candidate.nodeId === "Earnings_78");
    if (!fit || fit.kind !== "equation") throw new Error("fixture has no outcome fit");
    const edgeId = fit.predictors.flatMap((predictor) => predictor.edgeIds)
      .find((id) => document.graph.edges.find((edge) => edge.id === id)?.source === "Age")!;
    const realization = document.dgp.edgeRealizations[edgeId];
    if (!realization || realization.kind !== "equation") throw new Error("fixture predictor is not an equation");

    const changed = applyDgpCommand(document, {
      kind: "set_edge_equation",
      edgeId,
      template: { ...normalizeEdgeMechanism(realization.template), kind: "log_linear", offset: 1 }
    });
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(changed.document.materialization.fits[fit.id]?.status).toBe("stale");

    const refitted = applyDgpCommand(changed.document, { kind: "fit_parameters", fit });
    expect(refitted.ok).toBe(true);
    if (!refitted.ok) return;
    expect(refitted.resolution.execution.ok).toBe(true);
    const after = refitted.document.dgp.edgeRealizations[edgeId];
    expect(after?.kind === "equation" ? after.template.kind : null).toBe("log_linear");
    expect(authority(refitted.document, { kind: "edge_coefficient", edgeId })).toEqual({ kind: "fitted", fitId: fit.id });
  }, 60000);

  it("rejects fitting a derived slot without changing the document", () => {
    const document = migrated("lalonde-fit-recover");
    const constraint = document.dgp.constraints[0];
    const template = document.dgp.fits.find((candidate) => candidate.kind === "equation");
    if (!constraint || !template || template.kind !== "equation") throw new Error("fixture lacks fit/constraint");
    const before = JSON.stringify(document);
    const result = applyDgpCommand(document, {
      kind: "fit_parameters",
      fit: { ...template, id: "conflicting-fit", outputs: [constraint.outputs[0]!] }
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.conflict.code).toBe("ownership_conflict");
    expect(JSON.stringify(result.document)).toBe(before);
  });

  it("reports observation, generation, authority, and resolution independently", () => {
    const document = migrated("lalonde-fit-recover");
    const fit = document.dgp.fits.find((candidate) => candidate.kind === "equation");
    if (!fit || fit.kind !== "equation") throw new Error("fixture has no equation fit");
    const axes = nodeDgpAxes(document, fit.nodeId);
    expect(axes.observed.length).toBeGreaterThan(0);
    expect(axes.source).toEqual({ kind: "equation" });
    expect(axes.parameters.some((parameter) => parameter.authority.kind === "fitted")).toBe(true);
    expect(["current", "detached"]).toContain(axes.resolution);
  });

  it("compares both admitted imposed-effect patch fields", () => {
    const document = migrated("lalonde-fit-recover");
    const constraint = document.dgp.constraints[0];
    if (!constraint) throw new Error("fixture has no constraint");
    const same = applyDgpCommand(document, {
      kind: "update_imposed_effect",
      constraintId: constraint.id,
      patch: { target: constraint.target, extensiveShare: constraint.extensiveShare ?? null }
    });
    expect(same.ok && same.changed).toBe(false);
    const changed = applyDgpCommand(document, {
      kind: "update_imposed_effect",
      constraintId: constraint.id,
      patch: { target: constraint.target + 1 }
    });
    expect(changed.ok && changed.changed).toBe(true);
  });

  it("requires explicit rebinding for a same-name replacement and leaves dependents stale", () => {
    const document = migrated("lalonde-fit-recover");
    const descriptor = Object.values(document.data.datasets)[0]!;
    const attachment = document.data.attachments.find((item) => item.datasetId === descriptor.id)!;
    const source = descriptor.data ?? documentDatasetAssets(document).resolve(descriptor.id)?.dataset;
    if (!source) throw new Error("fixture dataset is not carried");
    const replacement = structuredClone(source);
    replacement.rows[0]![0] = (replacement.rows[0]![0] ?? 0) + 1;
    const identity = describeDatasetAsset(descriptor.id, replacement);
    const nextDescriptor = {
      ...descriptor,
      data: replacement,
      fingerprint: identity.fingerprint,
      rowOrderFingerprint: identity.rowOrderFingerprint,
      columnFingerprints: identity.columnFingerprints
    };
    const refused = applyDgpCommand(document, {
      kind: "attach_observed_data",
      dataset: nextDescriptor,
      attachment
    });
    expect(refused.ok).toBe(false);
    const rebound = applyDgpCommand(document, {
      kind: "attach_observed_data",
      dataset: nextDescriptor,
      attachment,
      rebind: true
    });
    expect(rebound.ok).toBe(true);
    if (rebound.ok) expect(Object.values(rebound.document.materialization.fits).some((unit) => unit.status === "stale")).toBe(true);
  });

  it("switches empirical rows to an equation without leaving two active generators", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame("x\n1\n2\n3\n"), { datasetName: "source-switch-v3" });
    const block = Object.values(document.dgp.empiricalBlocks)[0]!;
    const relationEdgeIds = document.graph.edges.filter((edge) => edge.target === "x").map((edge) => edge.id);
    const equation = applyDgpCommand(document, { kind: "use_equation", nodeId: "x", sourceRelationEdgeIds: relationEdgeIds });
    expect(equation.ok).toBe(true);
    if (!equation.ok) return;
    expect(equation.document.dgp.nodeSources.x).toEqual({ kind: "equation" });
    expect(Object.values(equation.document.dgp.empiricalBlocks).every((item) =>
      item.members.every((member) => member.nodeId !== "x"))).toBe(true);
    expect(Object.values(equation.document.dgp.edgeRealizations).some((item) => item.kind === "legacy_noop")).toBe(false);
    expect(equation.document.graph.edges.some((edge) => relationEdgeIds.includes(edge.id))).toBe(false);
    expect(equation.resolution.execution.ok).toBe(true);

    const restoredBlock = { ...block, sourceFingerprint: null };
    const rows = applyDgpCommand(equation.document, {
      kind: "use_observed_rows",
      block: restoredBlock,
      relationEdgeIds
    });
    expect(rows.ok).toBe(true);
    if (rows.ok) {
      expect(rows.document.dgp.nodeSources.x).toEqual({ kind: "empirical", blockId: block.id });
      expect(rows.document.graph.edges.some((edge) => relationEdgeIds.includes(edge.id))).toBe(true);
      expect(rows.resolution.execution.ok).toBe(true);
    }
  });

  it("authors a copula together with its visible structural source", () => {
    const document = createModelDocument({
      kind: "dag",
      nodes: [createNode("a", { x: 0, y: 100 }), createNode("b", { x: 200, y: 100 })],
      edges: []
    });
    const result = applyDgpCommand(document, {
      kind: "set_copula_block",
      block: {
        id: "ab",
        nodes: ["a", "b"],
        order: [0, 1],
        depth: 1,
        edges: [[simpleEdge("gaussian", 0.4)]]
      }
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const block = result.document.dgp.copulaBlocks[0]!;
    expect(block.source).toBe("joint:ab");
    expect(block.authority.kind).toBe("authored");
    expect(result.document.graph.nodes.find((node) => node.id === block.source)?.roles.latent).toBe(true);
    for (const nodeId of block.nodes) {
      const edge = result.document.graph.edges.find((candidate) => candidate.source === block.source && candidate.target === nodeId);
      expect(edge && result.document.dgp.edgeRealizations[edge.id]).toMatchObject({
        kind: "source_relation",
        blockKind: "copula",
        blockId: "ab"
      });
    }
    expect(result.resolution.execution.ok).toBe(true);
  });

  it("turns a manually edited fitted copula into an authored block", () => {
    const document = exampleModelDocument("fit-joint-perturb")!;
    const intent = document.dgp.copulaBlocks[0]!;
    if (intent.authority.kind !== "fitted") throw new Error("fixture copula is not fitted");
    const fitId = intent.authority.fitId;
    const artifact = document.materialization.artifacts.find((candidate) => candidate.ref.kind === "copula_block")?.value;
    if (!artifact) throw new Error("fixture has no fitted copula artifact");
    const result = applyDgpCommand(document, { kind: "set_copula_block", block: artifact });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.dgp.fits.some((fit) => fit.id === fitId)).toBe(false);
    expect(result.document.dgp.copulaBlocks[0]?.authority.kind).toBe("authored");
    expect(result.document.materialization.fits[fitId]).toBeUndefined();
    expect(result.resolution.execution.ok).toBe(true);
  });

  it("changes empirical joint sampling without rebuilding through schema v2", () => {
    const shared = documentFromDataFrameV3(parseCsvToDataFrame("x,y\n1,10\n2,20\n3,30\n"), {
      datasetName: "sampling-command-v3"
    });
    const datasetId = Object.keys(shared.data.datasets)[0]!;
    const oldSource = Object.values(shared.dgp.empiricalBlocks)[0]?.sourceNodeId;
    const independent = applyDgpCommand(shared, {
      kind: "set_empirical_sampling",
      datasetId,
      sampling: "independent_rows"
    });
    expect(independent.ok).toBe(true);
    if (!independent.ok) return;
    const independentBlock = Object.values(independent.document.dgp.empiricalBlocks)[0]!;
    expect(independentBlock.sampling).toBe("independent_rows");
    expect(independentBlock.sourceNodeId).toBeUndefined();
    expect(independent.document.graph.nodes.some((node) => node.id === oldSource)).toBe(false);
    expect(independent.resolution.execution.ok).toBe(true);

    const restored = applyDgpCommand(independent.document, {
      kind: "set_empirical_sampling",
      datasetId,
      sampling: "joint_rows"
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    const restoredBlock = Object.values(restored.document.dgp.empiricalBlocks)[0]!;
    expect(restoredBlock.sampling).toBe("joint_rows");
    expect(restoredBlock.sourceNodeId).toBeTruthy();
    expect(restored.document.graph.edges.filter((edge) => edge.source === restoredBlock.sourceNodeId)).toHaveLength(2);
    expect(restored.resolution.execution.ok).toBe(true);
  });

  it("rejects a copula source that overlaps an empirical generator", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame("x,y\n1,10\n2,20\n"), {
      datasetName: "source-overlap-v3"
    });
    const before = JSON.stringify(document);
    const result = applyDgpCommand(document, {
      kind: "set_copula_block",
      block: {
        id: "xy",
        nodes: ["x", "y"],
        order: [0, 1],
        depth: 1,
        edges: [[simpleEdge("gaussian", 0.2)]]
      }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.conflict.code).toBe("ownership_conflict");
    expect(JSON.stringify(result.document)).toBe(before);
  });

  it("normalizes legacy estimator-shaped analysis intent without putting flags back on authoring nodes", () => {
    const document = createModelDocument({
      nodes: [
        createNode("X", { x: 0, y: 0 }, { exposure: true }),
        createNode("C", { x: 50, y: 0 }),
        createNode("Y", { x: 100, y: 0 }, { outcome: true })
      ]
    });
    const result = applyDgpCommand(document, {
      kind: "update_analysis",
      analysis: ({
        ...document.analysis,
        plans: [{
          treatments: ["X"],
          outcome: "Y",
          view: {
            kind: "adjusted",
            covariates: [{ nodeId: "C", encoding: { kind: "native" } }],
            estimator: { covariateBasis: "linear", outcomeModel: "ols" }
          }
        }]
      } as unknown as typeof document.analysis)
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.analysis.plans[0]?.view.kind).toBe("adjusted");
    expect(result.document.analysis.plans[0]?.outcomeModelSpec.terms.some((term) => term.predictor.id === "C")).toBe(true);
    expect(result.document.graph.nodes.some((node) => node.roles.exposure || node.roles.outcome || node.roles.adjusted)).toBe(false);
  });
});

function migrated(id: string) {
  const legacy = legacyExampleFixture(id);
  if (!legacy) throw new Error(`missing example ${id}`);
  return migrateGraphDocumentV2(legacy).document;
}

function authority(document: ReturnType<typeof migrated>, ref: Parameters<typeof parameterRefKey>[0]) {
  return document.dgp.parameters.find((candidate) => parameterRefKey(candidate.ref) === parameterRefKey(ref))?.authority;
}
