import { sampleDistribution } from "../probabilistic/distributions";
import { createRandomSource } from "../probabilistic/math";
import { expect, it } from "vitest";
import { createModelDocument } from "../model/document";
import { parseModel } from "../graph/parser";
import { defaultEstimandQuery } from "../model/estimand";
import type { EstimandQuery } from "../model/estimand";
import type { Expression } from "../probabilistic/types";
import { calculateEstimand } from "./estimands";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";

const c = (value: number): Expression => ({ kind: "constant", value });
const v = (variableId: string): Expression => ({ kind: "variable", variableId });
const mul = (...values: Expression[]): Expression => ({ kind: "multiply", values });
const add = (...values: Expression[]): Expression => ({ kind: "add", values });
export function tutoringModel(heterogeneous = false) {
  const doc = createModelDocument(parseModel("dag {\n D\n T\n Y\n D -> T\n D -> Y\n T -> Y\n}").document.graph, "Tutoring");
  doc.dgp.statisticalModel = { schemaVersion: 2, plates: [], parameters: [], relations: {}, factors: {
    D: { id: "D", nodeId: "D", conditionalOn: [], relationIds: [], distribution: { family: "normal", location: c(0), scale: c(1) } },
    T: { id: "T", nodeId: "T", conditionalOn: ["D"], relationIds: [], distribution: { family: "bernoulli", probability: { kind: "sigmoid", value: v("D") } } },
    Y: { id: "Y", nodeId: "Y", conditionalOn: ["D", "T"], relationIds: [], distribution: { family: "normal", location: add(c(70), mul(c(-10), v("D")), mul(heterogeneous ? add(c(5), mul(c(2), v("D"))) : c(5), v("T"))), scale: c(5) } }
  } };
  doc.scenario.valueSources = Object.fromEntries(["D", "T", "Y"].map(id => [id, { kind: "statistical_model", factorId: id }]));
  doc.scenario.seed = 182;
  return doc;
}
const query = (changes: Partial<EstimandQuery> = {}): EstimandQuery => ({ ...defaultEstimandQuery, ...changes });

it("matches exact Normal intervention moments and independent quadrature for confounded contrasts", () => {
  const doc = tutoringModel();
  for (const [kind, expected] of [["mean", 75], ["second_moment", 5750], ["variance", 125], ["quantile", 75]] as const) {
    const result = calculateEstimand(doc, "T", "Y", query({ kind, intervene: true }));
    expect(result.issue).toBeUndefined();
    expect(result.method).toBe("Analytic");
    expect(result.value).toBeCloseTo(expected, 9);
  }
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "ate" })).value).toBeCloseTo(5, 10);
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "probability", intervene: true, threshold: 70 })).value).toBeCloseTo(.32736042300928847, 7);
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "policy", policy: { nodeId: "D", threshold: 0 } })).value).toBeCloseTo(72.5, 7);
  const crude = calculateEstimand(doc, "T", "Y", query({ kind: "crude" }));
  expect(crude.method).toBe("Numerical integration");
  // scipy.integrate.quad of logistic-normal conditional means, independently reproduced in scripts/audit-live-estimands.py.
  expect(crude.value).toBeCloseTo(-3.2648385656762855, 7);
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "att" })).value).toBeCloseTo(5, 8);
  expect(calculateEstimand(tutoringModel(true), "T", "Y", query({ kind: "att" })).value).toBeCloseTo(5.826483856567629, 7);
});

it("keeps mixtures instead of substituting a Normal and refreshes after mechanism edits", () => {
  const doc = tutoringModel();
  const q = query({ kind: "mean", intervene: true });
  expect(calculateEstimand(doc, "D", "Y", q).value).toBeCloseTo(63.655292893150026, 9);
  expect(calculateEstimand(doc, "D", "Y", { ...q, kind: "variance" }).value).toBeCloseTo(29.915298331037047, 9);
  expect(calculateEstimand(doc, "D", "Y", { ...q, kind: "second_moment" }).value).toBeCloseTo(4081.911611643753, 8);
  const factor = doc.dgp.statisticalModel!.factors.Y!;
  if (factor.distribution.family === "normal") factor.distribution.location = add(c(80), mul(c(-10), v("D")), mul(c(5), v("T")));
  expect(calculateEstimand(doc, "T", "Y", q).value).toBeCloseTo(85, 9);
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "benefit" })).issue).toContain("joint potential-outcome");
});

it("summarizes actual rows and averages model expectations over paired recorded inputs", () => {
  const doc = documentFromDataFrameV3(parseCsvToDataFrame("D,T,Y\n0,0,70\n1,1,65\n2,1,55"));
  const result = calculateEstimand(doc, "T", "Y", query({ source: "recorded", kind: "crude" }));
  expect(result.value).toBe(-10);
  expect(result.n).toBe(3);
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "ate" })).value).toBeNull();
  doc.dgp.statisticalModel = tutoringModel().dgp.statisticalModel;
  doc.scenario.valueSources!.Y = { kind: "statistical_model", factorId: "Y" };
  const conditional = calculateEstimand(doc, "T", "Y", query());
  expect(conditional.issue).toBeUndefined();
  expect(conditional.method).toBe("Analytic");
  expect(conditional.value).toBeCloseTo(190 / 3, 10);
});

it("uses stable Monte Carlo for unsupported deterministic integration and respects natural ATT membership", () => {
  const doc = tutoringModel(true);
  // A bounded subgroup triggers rejection, avoiding a false exact continuous equality calculation.
  const q = query({ kind: "conditional_effect", condition: { nodeId: "D", lower: 0, upper: 2 }, integrationDraws: 50000 });
  const result = calculateEstimand(doc, "T", "Y", q);
  expect(result.issue).toBeUndefined();
  expect(result.method).toBe("Monte Carlo");
  expect(result.value).toBeGreaterThan(6.2);
  expect(result.value).toBeLessThan(6.7);
  expect(calculateEstimand(doc, "T", "Y", q)).toEqual(result);
});

it("uses known non-Gaussian moments without drawing outcomes", () => {
  const doc = tutoringModel();
  doc.dgp.statisticalModel!.factors.Y = { id: "Y", nodeId: "Y", conditionalOn: [], relationIds: [], distribution: { family: "gamma", shape: c(3), rate: c(2) } };
  const result = calculateEstimand(doc, "T", "Y", query({ kind: "second_moment" }));
  expect(result.method).toBe("Analytic");
  expect(result.value).toBe(3);
  doc.dgp.statisticalModel!.factors.Y!.distribution = { family: "normal", location: c(1e10), scale: c(2) };
  expect(calculateEstimand(doc, "T", "Y", query({ kind: "variance" })).value).toBe(4);
});

it("samples Poisson tails without the former rounded-Normal substitution", () => {
  const random = createRandomSource(891), count = 100000;
  let total = 0, second = 0, third = 0;
  for (let i = 0; i < count; i++) {
    const x = sampleDistribution({ family: "poisson", rate: c(50) }, { parameters: {}, variables: {} }, random);
    total += x; second += (x - 50) ** 2; third += (x - 50) ** 3;
  }
  expect(Math.abs(total / count - 50)).toBeLessThan(.15);
  expect(Math.abs(second / count - 50)).toBeLessThan(1);
  // Poisson's third central moment is lambda; a rounded symmetric Normal has approximately zero.
  expect(third / count).toBeGreaterThan(30);
  expect(third / count).toBeLessThan(70);
});
