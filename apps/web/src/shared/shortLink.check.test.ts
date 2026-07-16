import { describe, expect, it } from "vitest";
import { applyDgpCommand, exampleDocumentV3 } from "@nudagitty/core";
import { canonicalShareExampleId } from "../share/exportDocument";

describe("schema-v3 canonical example short links", () => {
  it("uses the example link for an unchanged current document", () => {
    const id = "lalonde-fit-recover-2part";
    expect(canonicalShareExampleId(exampleDocumentV3(id)!, id)).toBe(id);
  });

  it("drops to a payload after explicitly changing the imposed-effect story", () => {
    const id = "lalonde-fit-recover-2part";
    const document = exampleDocumentV3(id)!;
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
