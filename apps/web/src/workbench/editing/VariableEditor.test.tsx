import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CausalQuestionStrip } from "./VariableEditor";

describe("CausalQuestionStrip", () => {
  it("presents exposure and outcome as independent choices and observation as one switch", () => {
    const html = renderToStaticMarkup(<CausalQuestionStrip
      nodeId="X"
      exposureCandidate
      outcomeCandidate={false}
      observed
      onToggleRole={() => undefined}
    />);
    expect(html).toContain("Causal question");
    expect(html).toContain(">exposure<");
    expect(html).toContain(">outcome<");
    expect(html).toContain('role="switch"');
    expect(html.match(/aria-label="Observed"/g)).toHaveLength(1);
  });

  it("disables endpoint choices when the variable is unobserved", () => {
    const html = renderToStaticMarkup(<CausalQuestionStrip
      nodeId="U"
      exposureCandidate={false}
      outcomeCandidate={false}
      observed={false}
      onToggleRole={() => undefined}
    />);
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).not.toContain('role="switch" aria-label="Observed" checked=""');
  });
});
