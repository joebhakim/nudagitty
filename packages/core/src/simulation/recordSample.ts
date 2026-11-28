import { runGraphDocumentSimulation } from "./core";
import { describeDatasetAsset, documentDatasetAssets } from "../data/assets";
import { captureDgp, referenceDgpSignature } from "../model/modelFacets";
import type { ModelDocument } from "../model/types";
import type { SimulationResult } from "./types";
import { currentRowPlan } from "./rowSources";

/** Freeze exactly the inspected finite sample. This does not change fit inputs or sources. */
export function recordCurrentSample(input: ModelDocument, sample: SimulationResult) {
  const plan = currentRowPlan(input);
  if (plan.issue) throw new Error(plan.issue);
  const nodes = input.graph.nodes.filter(n => !n.roles.latent && sample.nodeStates[n.id]?.empirical.samples.length);
  const columns = nodes.map(n => n.id);
  if (!columns.length) throw new Error("There are no sampled observations to record.");
  const current = runGraphDocumentSimulation(input);
  if (current.seed !== sample.seed || columns.some(id => {
    const now = current.nodeStates[id]?.empirical.samples, shown = sample.nodeStates[id]!.empirical.samples;
    return !now || now.length !== shown.length || now.some((value, i) => !Object.is(value, shown[i]));
  })) throw new Error("The displayed sample is still updating. Wait for the current sources before keeping it.");
  const first = sample.nodeStates[columns[0]!]!.empirical;
  if (sample.conditioning.empiricalMethod === "importance") throw new Error("This is a weighted integration sample. Choose rejection sampling before recording observations.");
  const rows = first.samples.map((_, i) => columns.map(id => sample.nodeStates[id]!.empirical.samples[i] ?? NaN));
  if (rows.some(row => row.some(x => !Number.isFinite(x)))) throw new Error("The sample has missing values. Resolve its unavailable inputs before recording.");
  const document = structuredClone(input);
  let index = 1;
  while (document.data.datasets[`recorded:${document.id}:${index}`]) index++;
  const datasetId = `recorded:${document.id}:${index}`;
  const dataset = { name: `${document.title} · sample ${index}`, columns, rows, covariates: [],
    source: `Recorded current sample · seed ${sample.seed} · ${plan.description}` };
  const generator = captureDgp(input);
  // Carry input assets, stripping their own provenance to avoid recursive snapshot growth.
  generator.data = { ...structuredClone(input.data), datasets: Object.fromEntries(Object.entries(input.data.datasets).map(([id, descriptor]) => {
    const { generatedFrom: _, ...rest } = descriptor;
    const data = documentDatasetAssets(input).resolve(id)?.dataset;
    return [id, { ...rest, ...(data ? { data: structuredClone(data), storage: "carried" as const } : {}) }];
  })) };
  document.data.datasets[datasetId] = { ...describeDatasetAsset(datasetId, dataset), id: datasetId, name: dataset.name, storage: "carried", data: dataset,
    generatedFrom: { rows: rows.length, seed: sample.seed, signature: referenceDgpSignature(generator), generator } };
  // Appending preserves the selected fitting attachments; selecting a table is a separate action.
  for (const column of columns) document.data.attachments.push({ id: `attachment:${datasetId}:${column}`, datasetId, nodeId: column, column });
  document.updatedAt = new Date().toISOString();
  return { document, datasetId };
}
