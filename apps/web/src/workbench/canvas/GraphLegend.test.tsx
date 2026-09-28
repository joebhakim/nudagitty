import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GraphLegend } from "./GraphLegend";

describe("GraphLegend", () => {
  it("renders the ordinary canvas roles as one accessible legend", () => {
    const html = renderToStaticMarkup(<GraphLegend showNoise={false} showProvenance={false} />);
    expect(html).toContain('aria-label="Graph legend"');
    expect(html).toContain("Roles and operations");
    expect(html).toContain("intervention");
    expect(html).not.toContain("Provenance overlay");
  });

  it("adds provenance to the same legend when its overlay is active", () => {
    const html = renderToStaticMarkup(<GraphLegend showNoise showProvenance />);
    expect(html).toContain("Roles and operations");
    expect(html).toContain("Provenance overlay");
    expect(html).toContain("observed column");
    expect(html).toContain("fitted");
    expect(html).toContain("disturbance");
    expect((html.match(/aria-label="Graph legend"/g) ?? [])).toHaveLength(1);
  });
});
