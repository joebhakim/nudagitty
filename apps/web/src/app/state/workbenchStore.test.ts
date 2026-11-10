import { applyDgpCommand, exampleModelDocument, modelFacetDocument } from "@nudagitty/core";
import { beforeEach, describe, expect, it } from "vitest";
import { useWorkbenchStore } from "./workbenchStore";
import { modelComputationInputs, withGraphLayout } from "../workers/graphSignatures";

describe("schema-v3 workbench history", () => {
  beforeEach(() => {
    const document = exampleModelDocument("lalonde-fit-recover")!;
    useWorkbenchStore.setState({
      document,
      activeExampleId: "lalonde-fit-recover",
      workspaceModified: false,
      restoredWorkspace: false,
      history: [],
      future: []
    });
  });

  it("stores one history entry for a command regardless of resolver work", () => {
    const before = structuredClone(useWorkbenchStore.getState().document);
    const constraint = before.dgp.constraints[0]!;
    const result = applyDgpCommand(before, {
      kind: "update_imposed_effect",
      constraintId: constraint.id,
      patch: { target: constraint.target + 10 }
    });
    if (!result.ok) throw new Error(result.conflict.message);
    useWorkbenchStore.getState().commit(result.document);
    expect(useWorkbenchStore.getState().history).toHaveLength(1);
    useWorkbenchStore.getState().undo();
    expect(useWorkbenchStore.getState().document).toEqual(before);
    useWorkbenchStore.getState().redo();
    expect(useWorkbenchStore.getState().document).toEqual(result.document);
  });

  it("does not refit or flash changes during an ordinary validated commit", () => {
    const document = structuredClone(useWorkbenchStore.getState().document);
    const parameter = document.materialization.parameters[0]!;
    parameter.value += 99;
    useWorkbenchStore.getState().commit(document);
    expect(useWorkbenchStore.getState().document.materialization.parameters[0]?.value).toBe(parameter.value);
  });

  it("keeps example provenance while tracking edits and undoing back to pristine", () => {
    const pristine = useWorkbenchStore.getState().document;
    const edited = structuredClone(pristine);
    edited.graph.nodes[0]!.label = "Edited label";

    useWorkbenchStore.getState().commit(edited);
    expect(useWorkbenchStore.getState()).toMatchObject({
      activeExampleId: "lalonde-fit-recover",
      workspaceModified: true
    });

    useWorkbenchStore.getState().undo();
    expect(useWorkbenchStore.getState()).toMatchObject({
      activeExampleId: "lalonde-fit-recover",
      workspaceModified: false
    });
  });

  it("moves shared layout without changing scientific inputs and preserves that through undo/redo", () => {
    useWorkbenchStore.getState().openDocument(exampleModelDocument("doubly-robust-quadratic")!, "doubly-robust-quadratic", false);
    const before = useWorkbenchStore.getState().document;
    const inputs = modelComputationInputs(before);
    const original = structuredClone(before);
    const id = "outcome", position = { x: 123, y: 456 };
    useWorkbenchStore.getState().moveNode(id, position);
    const moved = useWorkbenchStore.getState().document;
    expect(moved.graph.nodes.find(node => node.id === id)?.position).toEqual(position);
    expect(modelFacetDocument(moved, "dgp").graph.nodes.find(node => node.id === id)?.position).toEqual(position);
    expect(modelComputationInputs(moved).every((input, index) => Object.is(input, inputs[index]))).toBe(true);
    expect(before).toEqual(original);
    expect(useWorkbenchStore.getState()).toMatchObject({ workspaceModified: true, history: [before], future: [] });
    useWorkbenchStore.getState().moveNode(id, position);
    expect(useWorkbenchStore.getState().history).toHaveLength(1);
    useWorkbenchStore.getState().undo();
    expect(useWorkbenchStore.getState().document).toBe(before);
    expect(useWorkbenchStore.getState().workspaceModified).toBe(false);
    useWorkbenchStore.getState().redo();
    expect(useWorkbenchStore.getState().document).toBe(moved);
    expect(modelComputationInputs(useWorkbenchStore.getState().document).every((input, index) => Object.is(input, inputs[index]))).toBe(true);
  });

  it("refreshes computation inputs for scientific edits while retaining projected roles in the layout view", () => {
    const document = useWorkbenchStore.getState().document;
    const inputs = modelComputationInputs(document);
    for (const field of ["data", "dgp", "scenario", "analysis", "materialization", "metadata", "referenceDgp"] as const) {
      const edited = { ...document, [field]: structuredClone(document[field] ?? {}) };
      expect(modelComputationInputs(edited).every((input, index) => Object.is(input, inputs[index])), field).toBe(false);
    }
    for (const change of ["variable", "label", "roles", "edges"] as const) {
      const graph = structuredClone(document.graph);
      if (change === "variable") graph.nodes[0]!.variable.unit = "new unit";
      if (change === "label") graph.nodes[0]!.label = "renamed";
      if (change === "roles") graph.nodes[0]!.roles.latent = !graph.nodes[0]!.roles.latent;
      if (change === "edges") graph.edges.pop();
      expect(modelComputationInputs({ ...document, graph }).every((input, index) => Object.is(input, inputs[index])), change).toBe(false);
    }
    const projected = structuredClone(document.graph);
    projected.nodes[0]!.roles.adjusted = !document.graph.nodes[0]!.roles.adjusted;
    const layout = structuredClone(document.graph);
    layout.nodes[0]!.position = { x: 42, y: 91 };
    const view = withGraphLayout(projected, layout);
    expect(view.nodes[0]!.position).toEqual({ x: 42, y: 91 });
    expect(view.nodes[0]!.roles).toBe(projected.nodes[0]!.roles);
    expect(view.nodes[0]!.variable).toBe(projected.nodes[0]!.variable);
  });
});
