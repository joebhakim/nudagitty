import { OLD_FAITHFUL_DATASET } from "../data/old-faithful";
import { probabilisticModelToGraphDocument } from "../probabilistic/graphDocument";
import { stepManualEm } from "../probabilistic/manualEm";
import type { Expression, ProbabilisticModel } from "../probabilistic/types";
import type { ExampleDenouement, ExampleModel } from "./catalog";

export const FAITHFUL_EM_EXAMPLE: ExampleModel = {
  id: "old-faithful-em", title: "Old Faithful · manual EM", domain: "ml",
  summary: "272 recorded eruption durations. Infer soft membership in two Normal components, then update their parameters, one E/M step at a time.",
  code: `dag { Z [latent,label="component",pos="-1.6,0"] eruptions [pos="1.6,0"] Z -> eruptions }`
};

export const FAITHFUL_EM_DENOUEMENT: ExampleDenouement = {
  module: "Manual EM", punchline: "Specify the model, infer memberships with E, and fit parameters with M. The DGP uses the current parameters; observations stay recorded.",
  estimand: "A two-component Normal mixture fitted by maximum likelihood.",
  primaryOutput: "The canvas shows probabilities at Z and the component and mixture densities at eruptions.",
  validity: "A local unregularized solution, not a guarantee of the global maximum. Component membership is inferred, not observed.",
  nextAction: "In Fit · EM, click E: infer memberships, inspect Z, then M: fit parameters. Starting values become estimates; the model PDFs update. Repeat.",
  sections: [{ title: "Numerical checkpoints", items: [
    "Initial weights 0.5/0.5; means 2/4.5 minutes; SDs 1/1. Log likelihood −434.648969154826.",
    "First E-step: effective memberships 109.049259834 and 162.950740166.",
    "First M-step: weight 0.400916396448; means 2.328197586045/4.263796382800; SDs 0.749067520854/0.537579301152.",
    "After 29 iterations: means 2.018607898368/4.273343498440; SDs 0.235621901094/0.437063030035; log likelihood −276.360040495755."
  ] }]
};

export function faithfulEmDocument() {
  const c = (value: number): Expression => ({ kind: "constant", value });
  const p = (parameterId: string, index: Expression): Expression => ({ kind: "parameter", parameterId, index });
  const z: Expression = { kind: "variable", variableId: "Z" };
  const model: ProbabilisticModel = {
    schemaVersion: 1, id: "old-faithful-em", title: FAITHFUL_EM_EXAMPLE.title, defaultDatasetId: "faithful-eruptions", defaultRows: 272,
    parameters: [
      { id: "mixture:weights", label: "Component weights", domain: { kind: "simplex" }, size: 2, initial: [.5, .5] },
      { id: "mixture:means", label: "Component means", domain: { kind: "real" }, size: 2, initial: [2, 4.5] },
      { id: "mixture:sds", label: "Component SDs", domain: { kind: "positive" }, size: 2, initial: [1, 1] }
    ],
    variables: [
      { id: "Z", label: "component", role: "latent", distribution: { family: "categorical", probabilities: [p("mixture:weights", c(0)), p("mixture:weights", c(1))] } },
      { id: "eruptions", role: "observed", observation: { datasetId: "faithful-eruptions", column: "eruptions" }, conditionalOn: ["Z"],
        distribution: { family: "normal", location: p("mixture:means", z), scale: p("mixture:sds", z) } }
    ]
  };
  const dataset = { name: "Old Faithful · eruption durations", source: OLD_FAITHFUL_DATASET.source,
    columns: ["eruptions"], rows: OLD_FAITHFUL_DATASET.rows.map(row => [row[0]!]), covariates: [] };
  const document = probabilisticModelToGraphDocument(model, { "faithful-eruptions": dataset });
  document.graph.nodes[0]!.variable.categories = ["1", "2"];
  document.graph.nodes[0]!.position = { x: -180, y: 0 };
  document.graph.nodes[1]!.position = { x: 180, y: 0 };
  document.graph.nodes[1]!.variable.unit = "minutes";
  document.scenario.valueSources!.eruptions = { kind: "preserve_rows", attachmentId: document.data.attachments[0]!.id };
  return stepManualEm(document, ["Z", "eruptions"], "initialize");
}
