import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OutcomeModelLadder } from "./OutcomeModelLadder";

describe("OutcomeModelLadder analysis scope", () => {
  it("names the active treatment and outcome instead of presenting a global setting", () => {
    const html = renderToStaticMarkup(
      <OutcomeModelLadder
        value="ols"
        onChange={() => undefined}
        treatmentLabel="program participation"
        outcomeLabel="earnings '78"
      />
    );

    expect(html).toContain("Outcome model for <b>earnings &#x27;78</b>");
    expect(html).toContain("program participation → earnings &#x27;78");
    expect(html).toContain("aria-label=\"Outcome model for earnings &#x27;78 in program participation to earnings &#x27;78\"");
    expect(html).not.toContain("Estimator setting — outcome model");
  });
});
