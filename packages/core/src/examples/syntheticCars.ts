import { projectGraphDocumentV3ToV2 } from "../compatibility/computationDocument";
import { describeDatasetAsset } from "../data/assets";
import { SYNTHETIC_CARS_DATASET, SYNTHETIC_CARS_ROWS, SYNTHETIC_CARS_SEED } from "../data/synthetic-cars";
import { normalizeVariableModel } from "../graph/index";
import { parseModel } from "../graph/parser";
import { createModelDocument } from "../model/document";
import type { ExampleDenouement, ExampleModel } from "./catalog";

export const SYNTHETIC_CARS_EXAMPLE: ExampleModel = {
  id: "synthetic-cars",
  title: "Synthetic cars — model workshop",
  domain: "ml",
  summary: "240 fictional cars, five observed columns and latent engine condition. A repeatable workshop for marginal and joint laws, regression, copulas, latent inference, and changing an existing model. Starts with recorded rows and no fits.",
  code: `dag {
  weight [label="weight",pos="-3.4,1.5"]
  horsepower [label="horsepower",pos="-1,1.5"]
  engine [latent,label="engine condition",pos="2.5,1.5"]
  mpg [label="mpg",pos="-2.8,-1.6"]
  test_A [label="test A",pos="1.6,-1.6"]
  test_B [label="test B",pos="4.4,-1.6"]
  weight -> mpg
  horsepower -> mpg
  engine -> mpg
  engine -> test_A
  engine -> test_B
}`
};

export const SYNTHETIC_CARS_DENOUEMENT: ExampleDenouement = {
  module: "Model workshop",
  punchline: "Keep the same recorded cars while changing the model: a new law, fit, cloud, or arrow must not erase the observations it is meant to explain.",
  estimand: "Predict MPG from recorded inputs, generate new cars, and infer engine condition from noisy measurements. These are different calculations over the same graph.",
  primaryOutput: "Observed/model node plots, fitted parameters, and latent summaries. No fitted model is installed at the start.",
  validity: "Entirely synthetic data. The graph is a modeling scaffold; the dependence of weight and horsepower still needs a joint law. Existing workflow limitations are intentionally exposed.",
  nextAction: "Start with observed regression: remove engine condition → mpg, add a Normal probability law to mpg, then fit it using weight and horsepower. Later restore the arrow and add the measurement laws.",
  sections: [
    {
      title: "Starting state",
      defaultOpen: true,
      items: [
        "240 aligned rows: weight (1,000 lb), horsepower (100 hp), mpg, test A and test B. Engine condition has no observed column.",
        "Observed variables replay their recorded values. The latent node has the app's ordinary working Normal law; its draws are not inferred engine conditions.",
        "No advanced probability factors, fitted parameters, copula, or fitted joint cloud. Dotted arrows with ? have unestimated coefficients; they do not override the recorded rows.",
        "Reopen this example to reset to exactly the same observations. The generator seed is 20261002."
      ]
    },
    {
      title: "Walk through the model states",
      defaultOpen: true,
      items: [
        "Regression loop: remove engine → mpg; define and fit mpg given weight and horsepower; activate, refit, change a coefficient or arrow, then undo and redo.",
        "Source loop: fit separate root marginals; replace them with a joint Gaussian or two-component mixture; attempt a partial replacement; restore the previous sources. Try the copula route separately.",
        "Latent loop: restore engine → mpg; add Normal laws for engine, mpg, test A and test B. Fix engine mean to 0 and the engine → test A loading to +1 to anchor the latent scale.",
        "Select mpg, test A and test B together for posterior inference. Selecting mpg alone does not automatically include the two measurement likelihoods. The current backend blocks latent MLE/MAP.",
        "Persistence loop: download, reload, reopen the snapshot, restore an earlier source, and undo. Check that the observed histograms still describe the same 240 cars."
      ]
    },
    {
      title: "Synthetic reference — reveal when checking results",
      items: [
        "Weight and horsepower come from a 60/40 two-Gaussian mixture: means (2.4, 0.9) and (3.7, 1.65); SDs (0.25, 0.12) and (0.35, 0.20); within-component correlations 0.45 and 0.55.",
        "Engine condition U ~ Normal(0, 1), independent of the root pair. Test A = U + Normal(0, 0.35); test B = 0.4 + 0.8 U + Normal(0, 0.5). Normal arguments here are mean and SD.",
        "MPG = 30 − 4(weight − 3) − 3(horsepower − 1.2) + 2U + Normal(0, 1). Measurement and MPG errors are mutually independent.",
        "True row-level U and mixture labels are withheld from attachments. The reproducible generator also provides 80 independent holdout cases (seed 20261003), outside this workspace.",
        "Holdout scoring is not yet an app operation. When evaluating MPG later, infer engine condition from the tests without feeding the held-out MPG answer into that inference."
      ]
    }
  ]
};

/** Native document: no legacy generated fixture and no fitted answers disguised as observations. */
export function syntheticCarsDocument() {
  const document = createModelDocument(parseModel(SYNTHETIC_CARS_EXAMPLE.code).document.graph, SYNTHETIC_CARS_EXAMPLE.title);
  document.id = `example:${SYNTHETIC_CARS_EXAMPLE.id}`;
  document.updatedAt = "1970-01-01T00:00:00.000Z";
  document.scenario.seed = SYNTHETIC_CARS_SEED;
  document.scenario.generatedRows = SYNTHETIC_CARS_ROWS;
  for (const parameter of document.dgp.parameters) {
    if (parameter.ref.kind === "edge_coefficient") parameter.authority = { kind: "unset" };
  }
  const descriptions: Record<string, [string, string]> = {
    weight: ["1,000 lb", "Recorded vehicle weight. Jointly distributed with horsepower; no joint model is fitted yet."],
    horsepower: ["100 hp", "Recorded engine power. Jointly distributed with weight; no joint model is fitted yet."],
    mpg: ["mpg", "Recorded fuel economy. Preserve these observations when fitting or changing its conditional law."],
    engine: ["latent units", "Unobserved engine condition. Has no attached column; working draws are not inferred row-level values."],
    test_A: ["score", "First noisy measurement of engine condition. Its loading can anchor the latent scale at +1."],
    test_B: ["score", "Second noisy measurement of engine condition, with its own intercept, loading and measurement error."]
  };
  for (const node of document.graph.nodes) {
    const [unit, description] = descriptions[node.id]!;
    node.variable = normalizeVariableModel({ ...node.variable, valueType: "continuous", unit, description });
  }
  const datasetId = "dataset:synthetic-cars";
  const data = structuredClone(SYNTHETIC_CARS_DATASET);
  const identity = describeDatasetAsset(datasetId, data);
  document.data.datasets[datasetId] = {
    id: datasetId, name: data.name, storage: "carried", data,
    fingerprint: identity.fingerprint,
    rowOrderFingerprint: identity.rowOrderFingerprint,
    columnFingerprints: identity.columnFingerprints
  };
  document.data.attachments = data.columns.map((column) => ({
    id: `attachment:synthetic-cars:${column}`, nodeId: column, datasetId, column
  }));
  document.scenario.valueSources = Object.fromEntries(document.data.attachments.map((attachment) => [
    attachment.nodeId, { kind: "preserve_rows" as const, attachmentId: attachment.id }
  ]));
  return document;
}

export function legacySyntheticCarsDocument() {
  return projectGraphDocumentV3ToV2(syntheticCarsDocument());
}
