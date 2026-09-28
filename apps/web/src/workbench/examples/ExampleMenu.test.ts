import { EXAMPLES } from "@nudagitty/core";
import { describe, expect, it } from "vitest";
import { searchExamples } from "./ExampleMenu";

describe("example search", () => {
  it("finds the continuous-dose example without knowing its category", () => {
    const results = searchExamples(EXAMPLES.slice(), "continuous dose");
    expect(results.map((example) => example.id)).toContain("continuous-dose-response");
  });

  it("searches summaries and graph variable labels", () => {
    const results = searchExamples(EXAMPLES.slice(), "drug recovery");
    expect(results.map((example) => example.id)).toContain("continuous-dose-response");
  });

  it("normalizes punctuation and requires every search term", () => {
    expect(searchExamples(EXAMPLES.slice(), "dose-response").length).toBeGreaterThan(0);
    expect(searchExamples(EXAMPLES.slice(), "dose definitelynotanexample")).toEqual([]);
  });
});
