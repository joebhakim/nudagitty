import { projectGraphDocumentV3ToV2 } from "../compatibility/computationDocument";
import { parseModel } from "../graph/parser";
import { edgeId } from "../graph/index";
import { createDefaultAnalysisPlan } from "../model/analysisPlan";
import { createModelDocument } from "../model/document";
import { captureDgp } from "../model/modelFacets";
import { materializeStatisticalModel } from "../model/statisticalModel";
import type { StatisticalModelIntent } from "../model/types";
import { regenerateReferenceObservations } from "../simulation/referenceDgp";
import type { ExampleDenouement, ExampleModel } from "./catalog";

export const DOUBLY_ROBUST_EXAMPLE: ExampleModel = {
  id: "doubly-robust-quadratic", title: "Doubly robust — two models", domain: "dgm",
  summary: "One confounder, binary treatment, continuous outcome. Fit linear or quadratic contributions in the two blue models; compare OR, IPW and AIPW on the same 5,000 observations.",
  code: `dag {
  severity [pos="0,1.8"]
  treatment [pos="-1.5,-0.5"]
  outcome [pos="1.5,-0.5"]
  severity -> treatment
  severity -> outcome
  treatment -> outcome
}`
};
export const DOUBLY_ROBUST_DENOUEMENT: ExampleDenouement = {
  module: "Two nuisance models", punchline: "AIPW needs either nuisance model to be correct, subject to identification, overlap and regularity conditions.",
  estimand: "Population average effect of treatment 1 versus 0; known generator ATE −2.",
  primaryOutput: "Outcome regression, raw IPW and AIPW use the displayed blue models.",
  validity: "Synthetic baseline example; fixed paired rows; no clipping, smoothing, penalties or cross-fitting. Finite-sample estimates vary around their population limits.",
  nextAction: "Fit analysis models. Change severity’s contribution to Quadratic in the treatment model, then the outcome model, refitting after each change.",
  sections: [{ title: "Four specifications", defaultOpen: true, items: [
    "Severity S ~ Uniform(0,1); treatment probability logistic(−2 + 4S²); outcome Y = 5 + 8S² − 2A + Normal(0,1).",
    "Start with both severity contributions Linear. Fit analysis models and inspect OR, IPW and AIPW.",
    "Make only the treatment contribution Quadratic and refit. Then make both Quadratic. Finally restore the treatment contribution to Linear and refit.",
    "The outcome response stays Normal; the treatment response stays Bernoulli/logit. Quadratic includes both S and S². Editing a contribution invalidates the fit; observations stay unchanged.",
    "Use the same 5,000 rows throughout. The generator mean contrast is exactly −2; no estimator uses the generator’s parameters."
  ] }]
};

export function doublyRobustDocument() {
  const graph = parseModel(DOUBLY_ROBUST_EXAMPLE.code).document.graph;
  const treatment = graph.nodes.find(n => n.id === "treatment")!;
  treatment.variable = { ...treatment.variable, valueType: "binary", categories: ["0", "1"] };
  const document = createModelDocument(graph, DOUBLY_ROBUST_EXAMPLE.title);
  document.id = "example:doubly-robust-quadratic";
  const build = (fixed: boolean): StatisticalModelIntent => {
    const c = (value: number) => ({ kind: "constant" as const, value });
    const model: StatisticalModelIntent = { schemaVersion: 2, plates: [], parameters: [], relations: {}, factors: {
      "factor:severity": { id: "factor:severity", nodeId: "severity", conditionalOn: [], relationIds: [], distribution: { family: "uniform", lower: c(0), upper: c(1) } }
    } };
    const parameter = (id: string, value: number, positive = false) => {
      model.parameters.push({ id, label: id, domain: { kind: positive ? "positive" : "real" }, ...(fixed ? { fixed: value } : { initial: positive ? 1 : 0 }) }); return id;
    };
    for (const id of ["treatment", "outcome"]) {
      const intercept = parameter(`${id}:intercept`, id === "treatment" ? -2 : 5);
      const sd = id === "outcome" ? parameter("outcome:sd", 1, true) : undefined;
      model.factors[`factor:${id}`] = { id: `factor:${id}`, nodeId: id, conditionalOn: [], relationIds: [],
        form: { kind: "linear_response", family: id === "treatment" ? "bernoulli_logit" : "normal", interceptParameterId: intercept, ...(sd ? { scaleParameterId: sd } : {}) },
        distribution: id === "treatment" ? { family: "bernoulli", probability: c(.5) } : { family: "normal", location: c(0), scale: c(1) } };
      for (const source of id === "treatment" ? ["severity"] : ["severity", "treatment"]) {
        const edge = edgeId(source, id, "directed");
        const coefficient = parameter(`${id}:${source}`, source === "treatment" ? -2 : id === "treatment" ? 4 : 8);
        model.relations![edge] = { edgeId: edge, factorId: `factor:${id}`, sourceNodeId: source, targetNodeId: id, target: "linear_predictor",
          basis: { kind: fixed && source === "severity" ? "square" : "linear", center: 0 }, coefficientParameterIds: [coefficient] };
      }
    }
    return materializeStatisticalModel(model);
  };
  document.dgp.statisticalModel = build(false);
  const generator = createModelDocument(graph, document.title);
  generator.dgp.statisticalModel = build(true);
  generator.scenario.valueSources = Object.fromEntries(graph.nodes.map(n => [n.id, { kind: "statistical_model" as const, factorId: `factor:${n.id}` }]));
  document.referenceDgp = captureDgp(generator);
  const question = { treatments: ["treatment"], outcome: "outcome" };
  document.analysis = { questionSpace: { exposureCandidates: ["treatment"], outcomeCandidates: ["outcome"] }, plans: [{
    ...createDefaultAnalysisPlan(graph, question, { kind: "adjusted", covariates: [{ nodeId: "severity", encoding: { kind: "native" } }] }),
    modelSource: "canvas", ipwNormalization: "horvitz_thompson"
  }] };
  const sampled = regenerateReferenceObservations(document, 5_000, 782);
  sampled.updatedAt = "1970-01-01T00:00:00.000Z";
  return sampled;
}
export function legacyDoublyRobustDocument() { return projectGraphDocumentV3ToV2(doublyRobustDocument()); }
