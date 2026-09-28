import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditableNumberField } from "./index";

describe("EditableNumberField", () => {
  it("renders a compact value affordance without sliders or nudge buttons", () => {
    const html = renderToStaticMarkup(
      <EditableNumberField label="mean" value={2.5} step={0.1} onChange={() => undefined} />
    );
    expect(html).toContain("mean: 2.5; edit");
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain("10%");
  });
});
