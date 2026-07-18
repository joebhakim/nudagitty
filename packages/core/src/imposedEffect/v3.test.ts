import { describe, expect, it } from "vitest";
import { applyDgpCommand } from "../resolution/commandsV3";
import { exampleDocumentV3 } from "../resolution/examplesV3";
import { parameterAuthorityForRef } from "../resolution/provenanceV3";
import {
  dataImpliedEffectV3,
  imposableEffectV3,
  imposedEffectContextV3,
  imposedEffectEdgeV3,
  suggestImposedShareV3
} from "./v3";

const EXPOSURE = "In_program";
const OUTCOME = "Earnings_78";

describe("native schema-v3 imposed-effect queries", () => {
  it("reads the active constraint and its derived owners without v2 metadata", () => {
    const document = exampleDocumentV3("lalonde-fit-recover-2part")!;
    const active = imposedEffectEdgeV3(document)!;
    expect(active.exposure).toBe(EXPOSURE);
    expect(active.outcome).toBe(OUTCOME);
    expect(active.constraint.target).toBe(1794);
    expect(parameterAuthorityForRef(document, { kind: "edge_coefficient", edgeId: active.edgeId }))
      .toEqual({ kind: "derived", constraintId: active.constraint.id });
    const context = imposedEffectContextV3(document)!;
    const solution = context.solve(active.constraint.extensiveShare ?? 0);
    expect(solution.extensive + solution.intensive).toBeCloseTo(1794, 4);
  });

  it("derives the data-based shape suggestion from attachments and exact assets", () => {
    const document = exampleDocumentV3("lalonde-fit-recover-2part")!;
    const implied = dataImpliedEffectV3(document, EXPOSURE, OUTCOME)!;
    expect(implied.gamma).toBeGreaterThan(0);
    expect(implied.delta).toBeLessThan(-0.3);
    const suggestion = suggestImposedShareV3(document, EXPOSURE, OUTCOME, 1794, implied);
    expect(suggestion.basis).toBe("gate-only");
    expect(suggestion.share).toBeCloseTo(0.635, 2);
  });

  it("offers the effect edge after its constraint is explicitly cleared", () => {
    const document = exampleDocumentV3("lalonde-fit-recover-2part")!;
    const active = imposedEffectEdgeV3(document)!;
    const cleared = applyDgpCommand(document, { kind: "clear_constraint", constraintId: active.constraint.id });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(imposableEffectV3(cleared.document, active.edgeId)).toEqual({
      exposure: EXPOSURE,
      outcome: OUTCOME,
      family: "two_part"
    });
  });
});
