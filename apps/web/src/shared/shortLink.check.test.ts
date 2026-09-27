import { applyDgpCommand, exampleModelDocument } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { canonicalShareExampleId } from "../share/exportDocument";

describe("schema-v3 canonical example short links", () => {
  it("uses the example link for an unchanged current document", () => {
    const id = "lalonde-fit-recover-2part";
    expect(canonicalShareExampleId(exampleModelDocument(id)!, id)).toBe(id);
  });

  it("drops to a payload after explicitly changing the imposed-effect story", () => {
    const id = "lalonde-fit-recover-2part";
    const document = exampleModelDocument(id)!;
    const constraint = document.dgp.constraints[0]!;
    const changed = applyDgpCommand(document, {
      kind: "update_imposed_effect",
      constraintId: constraint.id,
      patch: { extensiveShare: 0.2 }
    });
    expect(changed.ok).toBe(true);
    if (changed.ok) expect(canonicalShareExampleId(changed.document, id)).toBeNull();
  });
});
