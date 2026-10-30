import { projectGraphDocumentV3ToV2 } from "../compatibility/computationDocument";
import { describeDatasetAsset } from "../data/assets";
import { THERMOMETERS_DATASET, THERMOMETERS_ROWS, THERMOMETERS_SEED } from "../data/two-thermometers";
import { addEdge, addNode, normalizeVariableModel } from "../graph/index";
import { parseModel } from "../graph/parser";
import { applyDgpCommand } from "../model/commands";
import { createModelDocument } from "../model/document";
import type { ExampleDenouement, ExampleModel } from "./catalog";

export const THERMOMETERS_EXAMPLE: ExampleModel = {
  id: "two-thermometers",
  title: "Two thermometers — latent model workshop",
  domain: "ml",
  summary: "Two imported columns, one proposed latent common cause, two arrows. Start after drawing the graph, before choosing probability laws or calibration assumptions. 160 fictional paired readings in °C.",
  code: `dag {
  temperature [latent,label="room temperature",pos="0,1.4"]
  thermometer_A [label="thermometer A",pos="-1.6,-1.2"]
  thermometer_B [label="thermometer B",pos="1.6,-1.2"]
  temperature -> thermometer_A
  temperature -> thermometer_B
}`
};

export const THERMOMETERS_DENOUEMENT: ExampleDenouement = {
  module: "Latent model workshop",
  punchline: "Two thermometers move together. You have proposed a shared, unobserved room temperature; the arrows alone do not specify how either instrument measures it.",
  estimand: "Estimate shared temperature variation and each instrument's measurement noise, then infer temperature from paired readings under explicit calibration assumptions.",
  primaryOutput: "Two observed histograms, an empty latent node, and two unestimated arrows. This checkpoint contains data and graph structure, with no chosen probability laws.",
  validity: "Fictional paired measurements. A latent common-cause model is a proposed explanation, not something established by correlation. Two unrestricted loadings and two noise variances are not jointly identified from two observed variables even after fixing the latent scale.",
  nextAction: "Open Fit model. Review calibration and Normal-error assumptions, choose Use these assumptions, then Run MLE. Inspect estimates and inferred temperatures before choosing Use for simulation.",
  sections: [
    {
      title: "You have already imported and drawn this",
      defaultOpen: true,
      items: [
        "160 rows with thermometer_A and thermometer_B in °C. Each row records the same occasion on both instruments; neither column causes the other in this proposed graph.",
        "You added room temperature as a latent common cause and drew its two outgoing arrows. Temperature has no observed column and no assumed distribution.",
        "The ? labels mean no coefficient has been supplied. There are no fitted laws, inferred temperatures, priors, or synthetic truth values installed in this workspace.",
        "Reopen the example to return to this checkpoint with exactly the same readings."
      ]
    },
    {
      title: "The first model decision: calibration",
      defaultOpen: true,
      items: [
        "A simple candidate is A = T + error A and B = T + error B. This assumes unit sensitivity, no systematic offset, and errors independent of T and each other.",
        "Accepting calibration fixes both slopes at 1 and both intercepts at 0. Unlike fixing one loading to choose latent units, fixing the second loading too is a substantive calibration assumption.",
        "A Normal law for T and Normal measurement errors are additional choices. The temperature mean, temperature SD, and the two error SDs can then be estimated jointly from the paired readings.",
        "Allowing both slopes, offsets and noise levels to vary freely requires more information or restrictions. A successful optimizer or posterior sampler would not establish identification."
      ]
    },
    {
      title: "Walk the states",
      items: [
        "Specify the measurement assumptions; fit both readings together; inspect parameter estimates; activate model output; infer each occasion's temperature.",
        "Then edit an assumption, undo, refit and reload. Neither the readings nor their row pairing may change.",
        "Fit model collects these decisions in one place. MLE integrates out temperature and fits the paired readings jointly. Row-temperature intervals condition on fitted parameters, excluding parameter uncertainty.",
        "The canvas model curves show new population draws. The inferred latent values table describes the recorded occasions. These are different questions, and neither replaces the observations.",
        "Edit assumptions to change laws or calibration. Freeing a sensitivity disables this quick MLE path; two unrestricted measurement models need more information. Undo restores the previous fit."
      ]
    },
    {
      title: "Synthetic reference — reveal after making assumptions",
      items: [
        "T ~ Normal(20, 2); A = T + Normal(0, 0.8); B = T + Normal(0, 1.2), with independent errors. Normal arguments are mean and SD; all values are in °C.",
        "Population covariance is 4 °C²; the two variances are 4.64 and 5.44 °C². Finite-sample estimates will differ.",
        "The generator retains true temperatures separately for validation. They are never imported or used as observed predictors."
      ]
    }
  ]
};

/** Build the same checkpoint as attaching two columns, then adding a latent and its arrows. */
export function thermometersDocument() {
  const graph = parseModel(THERMOMETERS_EXAMPLE.code).document.graph;
  let document = createModelDocument({ ...graph, nodes: graph.nodes.filter(n => n.id !== "temperature"), edges: [] }, THERMOMETERS_EXAMPLE.title);
  const datasetId = "dataset:two-thermometers";
  const data = structuredClone(THERMOMETERS_DATASET);
  const identity = describeDatasetAsset(datasetId, data);
  document.data.datasets[datasetId] = { ...identity, id: datasetId, name: data.name, storage: "carried", data };
  document.data.attachments = data.columns.map(column => ({ id: `attachment:two-thermometers:${column}`, nodeId: column, datasetId, column }));
  document.scenario.valueSources = Object.fromEntries(document.data.attachments.map(a => [a.nodeId, { kind: "preserve_rows" as const, attachmentId: a.id }]));
  const latent = graph.nodes.find(n => n.id === "temperature")!;
  let editedGraph = addNode(document.graph, latent);
  for (const column of data.columns) editedGraph = addEdge(editedGraph, latent.id, column, "directed");
  const result = applyDgpCommand(document, { kind: "replace_graph", graph: editedGraph });
  if (!result.ok) throw new Error(result.conflict.message);
  document = result.document;
  for (const node of document.graph.nodes) {
    node.variable = normalizeVariableModel({ ...node.variable, unit: "°C", description: node.id === "temperature"
      ? "Proposed shared room temperature. No observed column or probability law; infer it only after specifying a measurement model."
      : "One of two paired thermometer readings. Preserve these recorded values while specifying and fitting a measurement model." });
  }
  document.id = `example:${THERMOMETERS_EXAMPLE.id}`;
  document.updatedAt = "1970-01-01T00:00:00.000Z";
  document.scenario.seed = THERMOMETERS_SEED;
  document.scenario.generatedRows = THERMOMETERS_ROWS;
  return document;
}

export function legacyThermometersDocument() {
  return projectGraphDocumentV3ToV2(thermometersDocument());
}
