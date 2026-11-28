import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { GMethodsComparison, GMethodEstimate } from "@nudagitty/core";
import { EffectByArmGraph } from "./components";

it.each(["mean", "risk"] as const)("keeps observed intervals but omits unsupported %s estimator intervals and retains means", outcomeScale => {
  const strategy = (value: number) => ({ id: String(value), label: String(value), description: "", kind: "static" as const,
    assignments: [{ variable: "A", value }], rules: [] });
  const strategies: GMethodsComparison["strategies"] = [strategy(1), strategy(0)];
  const arm = (value: number) => ({ strategyId: String(value), label: String(value), mean: value ? .6 : .4,
    sampleSize: 10, effectiveSampleSize: 10,
    // Constant within-arm predictions used to produce spurious zero-width confidence bars.
    points: Array.from({ length: 10 }, () => ({ y: value ? .6 : .4, weight: 1 })) });
  const ids: GMethodEstimate["id"][] = ["naive", "stratified", "outcome_regression", "ipw", "matching", "aipw", "g_formula"];
  const comparison: GMethodsComparison = { modelSource: "canvas", treatmentVariables: ["A"], timeVaryingCovariates: ["L"], outcome: "Y", outcomeScale,
    strategies, strategyEvaluations: [] as unknown as GMethodsComparison["strategyEvaluations"],
    support: [], cohort: { sampleSize: 20, effectiveSampleSize: 20 }, diagnostics: [],
    estimates: ids.map(id => ({ id, label: id, estimate: .2, diagnostics: [], arms: [arm(1), arm(0)] })) };
  const points = Array.from({ length: 20 }, (_, i) => ({ x: Number(i >= 10), y: i % 2, weight: 1, index: i }));
  const observed = renderToStaticMarkup(<EffectByArmGraph comparison={comparison} outcomeScale={outcomeScale} selectedId="naive" points={points} show={["observed"]} />);
  expect(observed).toContain('class="plot-interval"');
  for (const selectedId of ids.filter(id => id !== "naive")) {
    const html = renderToStaticMarkup(<EffectByArmGraph comparison={comparison} outcomeScale={outcomeScale} selectedId={selectedId} points={points} show={[selectedId === "g_formula" ? "truth" : "selected"]} />);
    expect(html).not.toContain('class="plot-interval"');
    expect(html).toContain("Point estimates · intervals not implemented");
    expect(html).toContain("<circle");
    if (outcomeScale === "mean") expect(html).toContain("category-outcome-observation");
    expect(html).toContain(outcomeScale === "mean" ? "0.60" : "60%");
  }
});
