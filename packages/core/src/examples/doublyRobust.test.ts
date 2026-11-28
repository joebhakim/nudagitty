import { describe, expect, it } from "vitest";
import { doublyRobustDocument } from "./doublyRobust";
import { observedAnalysisSample } from "../analysis/observedSample";
import { cohortFromSimulationResult } from "../longitudinal/extract";
import { canvasEstimationModels } from "../longitudinal/estimation/canvasModels";
import { aipwEstimate } from "../longitudinal/estimation/estimators/aipw";
import { ipwEstimate } from "../longitudinal/estimation/estimators/ipw";
import { outcomeRegressionEstimate } from "../longitudinal/estimation/estimators/outcomeRegression";
import { applyModelFacetCommand } from "../model/modelFacets";
import { hydrateModelDocument } from "../model/lifecycle";
import { replaceStatisticalRelationBasis } from "../model/statisticalModel";
import { bindInferenceRun, compileGraphInference } from "../probabilistic/graphDocument";
import { runInference } from "../probabilistic/inference";

const base = doublyRobustDocument();
const cohort = cohortFromSimulationResult(observedAnalysisSample(base, ["severity", "treatment", "outcome"])!);
const strategy = (value: number) => ({ id: String(value), label: String(value), description: "", kind: "static" as const, assignments: [{ variable: "treatment", value }], rules: [] });
function fit(document: typeof base, id: string) {
  const request = compileGraphInference(document, [id]);
  const { run } = runInference({ ...request, plan: { id, method: "mle", seed: 1, predictive: { variableIds: [], draws: 0 } } });
  expect(run.diagnostics.converged).toBe(true);
  const bound = bindInferenceRun(document, run, request.selection, request.compatibilitySignature, "test");
  if (!bound.ok) throw new Error(bound.conflict);
  return bound.document;
}
const estimates = (document: typeof base, selected = ["severity"]) => {
  const config = { treatmentVariables: ["treatment"], timeVaryingCovariates: selected, outcome: "outcome", outcomeScale: "mean" as const,
    models: canvasEstimationModels(document, ["treatment"], "outcome"), ipwNormalization: "horvitz_thompson" as const };
  return [outcomeRegressionEstimate, ipwEstimate, aipwEstimate].map(fn => fn(cohort, config, strategy(1), strategy(0)).estimate);
};

describe("canvas nuisance models", () => {
  it("reports expression dependencies, including variance inputs, separately from missing or marginal models", () => {
    const doc = structuredClone(base);
    const factor = doc.dgp.statisticalModel!.factors["factor:outcome"]!;
    factor.distribution = { family: "normal", location: { kind: "constant", value: 0 }, scale: { kind: "variable", variableId: "severity" } };
    expect(canvasEstimationModels(doc, ["treatment"], "outcome").outcome.specification?.inputs).toEqual(["severity"]);
    factor.distribution = { family: "normal", location: { kind: "constant", value: 0 }, scale: { kind: "constant", value: 1 } };
    expect(canvasEstimationModels(doc, ["treatment"], "outcome").outcome.specification?.inputs).toEqual([]);
    delete doc.dgp.statisticalModel!.factors["factor:outcome"];
    expect(canvasEstimationModels(doc, ["treatment"], "outcome").outcome.specification).toBeUndefined();
  });
  it("matches independent NumPy/SciPy unpenalized coefficients and all four effect comparisons", () => {
    // docs/doubly-robust-workshop.md records versions, full specification and reproduction.
    const reference = [
      [-1.6453643420344402, -1.3154602702098221, -1.752890996754862],
      [-1.9358606454964629, -1.3154602702098221, -1.9836870900244628],
      [-1.6453643420344402, -1.9592861064825153, -1.9537521920213636],
      [-1.9358606454964629, -1.9592861064825153, -1.9538102978671463]
    ];
    let index = 0;
    for (const p of ["linear", "quadratic"] as const) for (const y of ["linear", "quadratic"] as const) {
      let doc = structuredClone(base);
      doc.dgp.statisticalModel = replaceStatisticalRelationBasis(doc.dgp.statisticalModel!, "directed:severity->treatment", p);
      doc.dgp.statisticalModel = replaceStatisticalRelationBasis(doc.dgp.statisticalModel!, "directed:severity->outcome", y);
      doc = fit(fit(doc, "treatment"), "outcome");
      const point = Object.assign({}, ...doc.scenario.runBindings!.map(b => b.point));
      expect(point["treatment:intercept"][0]).toBeCloseTo(p === "linear" ? -2.932058324014907 : -1.853519705700565, 8);
      expect(point["treatment:severity"][0]).toBeCloseTo(p === "linear" ? 4.324133038020697 : -1.1175457300786276, 8);
      expect(point["outcome:sd"][0]).toBeCloseTo(y === "linear" ? 1.1460176888916267 : .9990569643829799, 9);
      estimates(doc).forEach((value, i) => expect(value).toBeCloseTo(reference[index]![i]!, 8));
      expect(doc.data).toEqual(base.data);
      expect(doc.referenceDgp).toEqual(base.referenceDgp);
      index++;
    }
  });

  it("never uses starting values, preserves the unrelated fit on edits, and persists model ownership", () => {
    const inputs = canvasEstimationModels(base, ["treatment"], "outcome");
    expect(inputs.outcome.ok).toBe(false);
    expect(inputs.outcome.specification).toEqual({ nodeId: "outcome", inputs: ["severity", "treatment"] });
    expect(inputs.propensity.specification).toEqual({ nodeId: "treatment", inputs: ["severity"] });
    expect(estimates(base)).toEqual([null, null, null]);
    const fitted = fit(fit(base, "treatment"), "outcome");
    // The selected graph adjustment set must not fit private substitute models.
    expect(estimates(fitted, [])).toEqual(estimates(fitted));
    const change = applyModelFacetCommand(fitted, "analyst", { kind: "set_statistical_model",
      model: replaceStatisticalRelationBasis(fitted.dgp.statisticalModel!, "directed:severity->treatment", "quadratic") });
    if (!change.ok) throw new Error(change.conflict.message);
    const values = estimates(change.document);
    expect(values[0]).toBeCloseTo(-1.6453643420344402, 8);
    expect(values.slice(1)).toEqual([null, null]);
    const refitted = fit(change.document, "treatment");
    expect(estimates(refitted)[2]).toBeCloseTo(-1.9537521920213636, 8);
    const restored = hydrateModelDocument(JSON.parse(JSON.stringify(refitted)))!.document;
    expect(restored.analysis.plans[0]!.modelSource).toBe("canvas");
    expect(estimates(restored)).toEqual(estimates(refitted));
    expect(restored.data).toEqual(base.data);
  });
});
