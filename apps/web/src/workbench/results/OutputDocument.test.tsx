import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { outputBlocksForMode, type OutputBlock } from "./OutputDocument";
import { renderHuhOutput } from "./modules/components";

const blocks: OutputBlock[] = [
  { id: "methods", role: "methods", content: "methods", modes: ["normal"] },
  { id: "evidence", role: "evidence", content: "evidence" },
  { id: "primary", role: "primary", content: "primary" },
  { id: "target", role: "target", content: "target", modes: ["normal"] }
];

describe("outputBlocksForMode", () => {
  it("keeps demo short and evidence-first", () => {
    expect(outputBlocksForMode(blocks, "demo").map((block) => block.id)).toEqual(["evidence", "primary"]);
  });

  it("uses the complete normal layout", () => {
    expect(outputBlocksForMode(blocks, "normal").map((block) => block.id)).toEqual(["evidence", "target", "primary", "methods"]);
  });

  it("keeps simulated truth out of demo module output", () => {
    const markup = renderToStaticMarkup(renderHuhOutput({
      badge: "not identified",
      conclusion: "Effect not identified.",
      metrics: [
        { label: "crude contrast", value: "+1.07", detail: "observed" },
        { label: "simulated do() benchmark", value: "-0.60", detail: "DGP oracle" }
      ],
      bullets: [{ label: "Estimand", text: "P(Y | X)" }]
    }, { mode: "demo" }));
    expect(markup).toContain("crude contrast");
    expect(markup).not.toContain("simulated do");
    expect(markup).not.toContain("DGP oracle");
    expect(markup).not.toContain("Estimand");
  });
});
