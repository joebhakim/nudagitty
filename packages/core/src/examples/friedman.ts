import { projectGraphDocumentV3ToV2 } from "../compatibility/computationDocument";
import { parseModel } from "../graph/parser";
import { edgeId } from "../graph/index";
import { createModelDocument } from "../model/document";
import { captureDgp } from "../model/modelFacets";
import { materializeStatisticalModel } from "../model/statisticalModel";
import type { ModelDocument, StatisticalModelIntent } from "../model/types";
import { regenerateReferenceObservations } from "../simulation/referenceDgp";
import type { ExampleDenouement, ExampleModel } from "./catalog";

export const FRIEDMAN_EXAMPLE: ExampleModel = {
  id: "friedman-1", title: "Friedman #1 — generator vs analyst", domain: "ml",
  summary: "A known nonlinear generator, a linear analyst model, and 500 fixed observations. Compare missing arrows, an irrelevant predictor, curvature, and a two-parent interaction.",
  code: `dag {
  X1 [pos="-2.3,1.5"]
  X2 [pos="-0.8,2.8"]
  X3 [pos="0.8,2.8"]
  X4 [pos="2.3,1.5"]
  X5 [pos="-2.3,-0.5"]
  X6 [pos="2.3,-0.5"]
  Y [pos="0,-1.9"]
  X1 -> Y
  X2 -> Y
  X3 -> Y
  X4 -> Y
  X6 -> Y
}`
};

export const FRIEDMAN_DENOUEMENT: ExampleDenouement = {
  module: "Generator and analyst", punchline: "The same arrow can carry different functions in two models.",
  estimand: "Predict Y from observed inputs; compare the fitted conditional mean with a known synthetic generator.",
  primaryOutput: "Amber generator, blue analyst, neutral observations. Alternating arrows belong to both specifications.",
  validity: "Friedman's regression benchmark, used here as an explicitly constructed causal SEM. This is not an empirical claim about a real system. Our seeded sample is reproducible but is not scikit-learn's random-number stream.",
  nextAction: "Select Y and fit the blue model. Add X5, remove X6, change X3 to a centered square, and combine X1 and X2 at the input junction. Refit after each change.",
  sections: [
    { title: "Known generator", defaultOpen: true, items: [
      "X1,…,X6 are independent Uniform(0,1). Y = 10 sin(π X1 X2) + 20(X3 − 0.5)² + 10X4 + 5X5 + ε; ε ~ Normal(0,1). X6 is irrelevant.",
      "500 paired observations; seed 1991. Edits preserve these rows. Generate observations explicitly to replace them.",
      "Reference: Friedman (1991), Multivariate Adaptive Regression Splines. Formula: scikit-learn make_friedman1 documentation."
    ] },
    { title: "Dogfood the differences", items: [
      "First fit the additive Normal model using X1, X2, X3, X4 and X6. A shared arrow does not mean its coefficient or function agrees.",
      "Add the missing X5 arrow and remove X6. Then change X3's contribution to Square, centered at 0.5.",
      "At Y's input junction add sin(π × product) for X1 and X2. Remove their separate additive contributions without removing the shared dependency arrows.",
      "Fit again. The residual SD should approach 1; coefficients approach 10, 20, 10 and 5, with finite-sample variation.",
      "Change the amber coefficient or noise SD. The blue model and recorded data stay unchanged. Undo, export, reload, and regenerate to test each state transition."
    ] }
  ]
};

function responseModel(sources: string[], fixed: boolean): StatisticalModelIntent {
  const c = (value: number) => ({ kind: "constant" as const, value });
  const model: StatisticalModelIntent = {
    schemaVersion: 2, plates: [], parameters: [
      { id: "Y:intercept", label: "Y intercept", domain: { kind: "real" }, ...(fixed ? { fixed: 0 } : { initial: 0 }) },
      { id: "Y:sd", label: "Y residual SD", domain: { kind: "positive" }, ...(fixed ? { fixed: 1 } : { initial: 1 }) }
    ], relations: {}, factors: {
      "factor:Y": { id: "factor:Y", nodeId: "Y", conditionalOn: [], relationIds: [],
        form: { kind: "linear_response", family: "normal", interceptParameterId: "Y:intercept", scaleParameterId: "Y:sd" },
        distribution: { family: "normal", location: c(0), scale: c(1) } }
    }
  };
  for (const source of sources) {
    const id = edgeId(source, "Y", "directed"), coefficient = `Y:${source}`;
    const value = source === "X3" ? 20 : source === "X5" ? 5 : 10;
    model.parameters.push({ id: coefficient, label: `${source} coefficient`, domain: { kind: "real" }, ...(fixed ? { fixed: value } : { initial: 0 }) });
    model.relations![id] = { edgeId: id, factorId: "factor:Y", sourceNodeId: source, targetNodeId: "Y", target: "linear_predictor",
      basis: { kind: fixed && source === "X3" ? "square" : "linear", center: fixed && source === "X3" ? 0.5 : 0 }, coefficientParameterIds: [coefficient] };
  }
  return model;
}

export function friedmanDocument(): ModelDocument {
  const graph = parseModel(FRIEDMAN_EXAMPLE.code).document.graph;
  const document = createModelDocument(graph, FRIEDMAN_EXAMPLE.title);
  document.id = "example:friedman-1";
  document.dgp.statisticalModel = materializeStatisticalModel(responseModel(["X1", "X2", "X3", "X4", "X6"], false));
  const generator = createModelDocument({ ...graph, edges: ["X1", "X2", "X3", "X4", "X5"].map(source => ({
    id: edgeId(source, "Y", "directed"), source, target: "Y", kind: "directed" as const
  })) }, document.title);
  const model = responseModel(["X3", "X4", "X5"], true);
  model.parameters.push({ id: "Y:X1:X2", label: "X1 × X2 coefficient", domain: { kind: "real" }, fixed: 10 });
  model.factors["factor:Y"]!.jointTerms = [{ id: "X1:X2", sourceNodeIds: ["X1", "X2"], form: "sine_product", coefficientParameterId: "Y:X1:X2" }];
  for (const node of graph.nodes.filter(n => n.id !== "Y")) model.factors[`factor:${node.id}`] = {
    id: `factor:${node.id}`, nodeId: node.id, conditionalOn: [], relationIds: [],
    distribution: { family: "uniform", lower: { kind: "constant", value: 0 }, upper: { kind: "constant", value: 1 } }
  };
  generator.dgp.statisticalModel = materializeStatisticalModel(model);
  generator.scenario.valueSources = Object.fromEntries(graph.nodes.map(n => [n.id, { kind: "statistical_model" as const, factorId: `factor:${n.id}` }]));
  document.referenceDgp = captureDgp(generator);
  document.scenario.generatedRows = 500;
  const sampled = regenerateReferenceObservations(document, 500, 1991);
  sampled.updatedAt = "1970-01-01T00:00:00.000Z";
  return sampled;
}

export function legacyFriedmanDocument() { return projectGraphDocumentV3ToV2(friedmanDocument()); }
