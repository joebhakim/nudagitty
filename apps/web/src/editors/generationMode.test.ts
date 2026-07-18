import { describe, expect, it } from "vitest";
import { defaultEdgeMechanism, type GraphDocumentV3 } from "@nudagitty/core";
import { nodeGenerationMode } from "./generationMode";

function documentWith(
  source: GraphDocumentV3["dgp"]["nodeSources"][string],
  realization?: GraphDocumentV3["dgp"]["edgeRealizations"][string]
): GraphDocumentV3 {
  return {
    graph: { nodes: [], edges: realization ? [{ id: "e", source: "X", target: "Y", kind: "directed" }] : [] },
    dgp: {
      nodeSources: { Y: source },
      edgeRealizations: realization ? { e: realization } : {}
    }
  } as unknown as GraphDocumentV3;
}

describe("node generation mode", () => {
  it("distinguishes independent and conditional equations by equation-realized parents", () => {
    expect(nodeGenerationMode(documentWith({ kind: "equation" }), "Y")).toBe("independent");
    expect(nodeGenerationMode(documentWith({ kind: "equation" }, {
      kind: "equation",
      edgeId: "e",
      template: defaultEdgeMechanism("linear")
    }), "Y")).toBe("conditional");
  });

  it("does not mistake a copula source relation for a conditional equation", () => {
    const document = documentWith({ kind: "copula", blockId: "joint" }, {
      kind: "source_relation",
      edgeId: "e",
      blockKind: "copula",
      blockId: "joint"
    });
    expect(nodeGenerationMode(document, "Y")).toBe("copula");
  });

  it("gives empirical replay precedence over incoming structural arrows", () => {
    const document = documentWith({ kind: "empirical", blockId: "rows" }, {
      kind: "equation",
      edgeId: "e",
      template: defaultEdgeMechanism("linear")
    });
    expect(nodeGenerationMode(document, "Y")).toBe("empirical");
  });
});
