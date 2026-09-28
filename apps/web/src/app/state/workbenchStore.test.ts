import { applyDgpCommand, exampleModelDocument } from "@nudagitty/core";
import { beforeEach, describe, expect, it } from "vitest";
import { useWorkbenchStore } from "./workbenchStore";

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
});
