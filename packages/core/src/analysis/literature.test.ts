import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { DATASETS } from "../data/registry";
import { exampleModelDocument } from "../examples/documents";

import { computeLiteratureStudy } from "./literature";
import { assessIdentification, METHOD_CAPABILITIES } from "./runtime";

describe("literature analysis runtime", () => {
  it("keeps design identification separate from DAG completeness", () => {
    expect(assessIdentification({
      route: "randomized_design",
      assumptions: [{ id: "randomized", label: "randomized", status: "verified", detail: "known design" }]
    }).claim).toBe("causal_under_assumptions");
    expect(assessIdentification({
      route: "dag_adjustment",
      graphStatus: "partial",
      assumptions: [{ id: "exchangeability", label: "exchangeability", status: "accepted", detail: "assumed" }]
    }).claim).toBe("adjusted_association");
  });

  it("declares the broad capability ledger without pretending every family is implemented", () => {
    expect(METHOD_CAPABILITIES.find((item) => item.id === "aipw")?.status).toBe("implemented");
    expect(METHOD_CAPABILITIES.find((item) => item.id === "event_study")?.status).toBe("planned");
  });

  it("embeds the exact new literature assets", () => {
    expect(DATASETS["lalonde-original"]?.rows).toHaveLength(722);
    expect(DATASETS["lalonde-original"]?.rows.filter((row) => row[0] === 1)).toHaveLength(297);
    expect(DATASETS["lalonde-psid1"]?.rows).toHaveLength(2787);
    expect(DATASETS["card-krueger"]?.rows).toHaveLength(410);
    expect(DATASETS["card-krueger-analysis"]?.rows).toHaveLength(410);
    expect(DATASETS["card-krueger-analysis"]?.columns.slice(-3)).toEqual(["fte1", "fte2", "fte_change"]);
    expect(DATASETS["card-krueger-analysis"]?.rows[0]?.slice(-3)).toEqual([40.5, 24, -16.5]);
    expect(DATASETS.nhefs?.rows).toHaveLength(1566);
    expect(DATASETS.nhefs?.treatment).toBe("qsmk");
    expect(DATASETS.nhefs?.outcome).toBe("wt82_71");
  });

  it("reproduces Fisher exactly", () => {
    const study = computeLiteratureStudy("fisher-1935-tea")!;
    expect(study.faithful[0]?.estimate).toBeCloseTo(1 / 70, 12);
    expect(study.exploratory).toEqual([]);
    expect(study.faithful[0]?.identification.claim).toBe("design_test");
    expect(study.designSummary?.kind).toBe("exact_randomization");
    if (study.designSummary?.kind !== "exact_randomization") throw new Error("missing Fisher design summary");
    expect(study.designSummary.support.reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(1, 12);
    expect(study.designSummary.support.find((item) => item.value === 8)?.probability).toBeCloseTo(1 / 70, 12);
    expect(study.designSummary.highlightedValue).toBe(8);
  });

  it("groups every literature estimate exactly once", () => {
    const ids = ["fisher-1935-tea", "lalonde-1986-male", "card-krueger-1994-fast-food", "connors-1996-support-rhc", "hernan-robins-nhefs-ch12"] as const;
    for (const id of ids) {
      const study = computeLiteratureStudy(id)!;
      const estimates = [...study.faithful, ...study.exploratory].map((item) => item.id).sort();
      const grouped = study.evidenceGroups.flatMap((group) => group.estimateIds).sort();
      expect(grouped, id).toEqual(estimates);
      expect(new Set(grouped).size, id).toBe(grouped.length);
    }
  });

  it("reproduces the original LaLonde experiment and PSID regression", () => {
    const study = computeLiteratureStudy("lalonde-1986-male")!;
    expect(study.faithful.find((item) => item.id === "lalonde-rct-computed")?.estimate).toBeCloseTo(886.3, 0);
    expect(study.faithful.find((item) => item.id === "lalonde-psid-ols-computed")?.estimate).toBeCloseTo(-2118.6, 0);
    expect(study.faithful.find((item) => item.id === "lalonde-psid-ols-computed")?.uncertainty?.standardError).toBeCloseTo(745.8, 0);
    expect(study.exploratory.every((item) => item.scale === "mean_difference")).toBe(true);
  });

  it("reproduces the Card-Krueger balanced DiD", () => {
    const study = computeLiteratureStudy("card-krueger-1994-fast-food")!;
    const computed = study.faithful.find((item) => item.id === "card-balanced-did-computed")!;
    expect(computed.estimate).toBeCloseTo(2.75, 8);
    expect(computed.uncertainty?.standardError).toBeCloseTo(1.34234, 4);
    expect(computed.identification.claim).toBe("adjusted_association");
    if (study.designSummary?.kind !== "two_period_comparison") throw new Error("missing Card-Krueger design summary");
    const [pa, nj] = study.designSummary.groups;
    expect((nj!.means[1] - nj!.means[0]) - (pa!.means[1] - pa!.means[0])).toBeCloseTo(study.designSummary.contrast, 10);
    expect(study.designSummary.contrast).toBeCloseTo(computed.estimate!, 10);
  });

  it("keeps SUPPORT's published odds ratio off the exploratory risk-difference scale", () => {
    const study = computeLiteratureStudy("connors-1996-support-rhc")!;
    const reconstruction = study.faithful.find((item) => item.id === "support-match-reconstruction");
    expect(reconstruction?.origin).toBe("computed");
    expect(reconstruction?.estimate).toBeNull();
    expect(reconstruction?.diagnostics.join(" ")).toContain("Not computed");
    expect(study.faithful.find((item) => item.id === "support-match-reference")?.scale).toBe("odds_ratio");
    expect(study.exploratory.every((item) => item.scale === "risk_difference")).toBe(true);
    expect(study.exploratory.every((item) => item.identification.claim === "adjusted_association")).toBe(true);
    if (study.designSummary?.kind !== "arm_outcomes") throw new Error("missing SUPPORT arm summary");
    const unmatched = study.designSummary.comparisons.find((item) => item.id === "unmatched")!;
    const crude = study.faithful.find((item) => item.id === "support-crude-computed")!;
    expect(unmatched.values[1] - unmatched.values[0]).toBeCloseTo(crude.estimate!, 12);
    expect(study.designSummary.comparisons.find((item) => item.id === "matched")?.origin).toBe("published_reference");
  });

  it("keeps causal-arrow basis separate from fitted parameter provenance", () => {
    const legacy = legacyExampleFixture("wip-support-rhc")!;
    const canonical = exampleModelDocument("wip-support-rhc")!;
    expect(legacy.metadata.causal.status).toBe("partial");
    expect(canonical.metadata.causal.status).toBe("partial");
    const causalEdges = legacy.graph.edges.filter((edge) => edge.source !== "Row_source");
    expect(causalEdges.every((edge) => legacy.metadata.causal.edgeAssertions[edge.id]?.origin === "analyst_authored")).toBe(true);
    const dnr = causalEdges.find((edge) => edge.source === "DNR_day1" || edge.target === "DNR_day1");
    expect(dnr && legacy.metadata.causal.edgeAssertions[dnr.id]?.certainty).toBe("timing_uncertain");
  });

  it("keeps literature arrows structural without inventing numerical coefficients", () => {
    const expectations = {
      "wip-literature-fisher-tea": { attachments: 0, members: 0 },
      "wip-literature-lalonde-1986": { attachments: 9, members: 9 },
      "wip-literature-card-krueger": { attachments: 3, members: 3 },
      "wip-literature-nhefs-ch12": { attachments: 11, members: 11 },
      "wip-support-rhc": { attachments: 12, members: 12 }
    } as const;
    for (const [id, expected] of Object.entries(expectations)) {
      const document = exampleModelDocument(id)!;
      expect(document.graph.nodes.some((node) => node.id === "Row_source"), id).toBe(false);
      expect(document.data.attachments, id).toHaveLength(expected.attachments);
      expect(Object.values(document.dgp.empiricalBlocks).flatMap((block) => block.members), id).toHaveLength(expected.members);
      expect(document.graph.edges.every((edge) => document.dgp.edgeRealizations[edge.id]?.kind === "structural_only"), id).toBe(true);
      expect(document.dgp.parameters.some((parameter) => parameter.ref.kind === "edge_coefficient"), id).toBe(false);
    }
  });

  it("uses the actual NHEFS analysis columns rather than composite or post-outcome placeholders", () => {
    const document = exampleModelDocument("wip-literature-nhefs-ch12")!;
    const ids = document.graph.nodes.map((node) => node.id);
    expect(ids).not.toContain("Followup_response");
    expect(ids).not.toContain("Baseline_health");
    expect(ids).toEqual(expect.arrayContaining([
      "Sex", "Age", "Race", "Education", "Smoking_intensity", "Years_smoking", "Activity", "Exercise",
      "Baseline_weight", "Smoking_cessation", "Weight_gain"
    ]));
    expect(document.graph.nodes.find((node) => node.id === "Education")?.variable.valueType).toBe("continuous");
    expect(document.data.attachments.map((attachment) => attachment.column).sort()).toEqual([...DATASETS.nhefs!.columns].sort());
  });

  it("reproduces the NHEFS cohort, crude contrast, and stabilized IPW neighborhood", () => {
    const study = computeLiteratureStudy("hernan-robins-nhefs-ch12")!;
    expect(study.faithful.find((item) => item.id === "nhefs-crude-computed")?.estimate).toBeCloseTo(2.54, 1);
    const ipw = study.faithful.find((item) => item.id === "nhefs-ipw-computed")!;
    expect(ipw.estimate).not.toBeNull();
    expect(ipw.estimate!).toBeGreaterThan(3.2);
    expect(ipw.estimate!).toBeLessThan(3.7);
    expect(ipw.identification.claim).toBe("adjusted_association");
  });
});
