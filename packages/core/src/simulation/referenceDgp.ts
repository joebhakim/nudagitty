import { describeDatasetAsset } from "../data/assets";
import type { CovariateDataset } from "../data/dataset";
import { invalidateFitsUsingObservations } from "../model/commands";
import { modelFacetDocument, referenceDgpSignature } from "../model/modelFacets";
import { unspecifiedFactorParents } from "../model/statisticalModel";
import type { ModelDocument } from "../model/types";
import { compileProbabilisticModel } from "../probabilistic/compiler";
import { distributionExpressions } from "../probabilistic/distributions";
import { expressionParameterIds } from "../probabilistic/expression";
import { statisticalCompatibilitySignature } from "../probabilistic/graphDocument";
import { createRandomSource } from "../probabilistic/math";
import type { ProbabilisticModel } from "../probabilistic/types";

/** Only authored or compatible fitted values may stand in for known generator parameters. */
export function suppliedModelParameters(document: ModelDocument): Record<string, number[]> {
  const model = document.dgp.statisticalModel;
  const point: Record<string, number[]> = {};
  for (const p of model?.parameters ?? []) if (p.fixed !== undefined) point[p.id] = Array.isArray(p.fixed) ? p.fixed : [p.fixed];
  for (const binding of document.scenario.runBindings ?? []) {
    if (binding.point && binding.compatibilitySignature === statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds)) {
      Object.assign(point, binding.point);
    }
  }
  return point;
}

export function generateReferenceSample(document: ModelDocument, rows: number, seed: number): CovariateDataset {
  if (!document.referenceDgp) throw new Error("No generator has been supplied.");
  if (!Number.isInteger(rows) || rows < 1 || rows > 100_000) throw new Error("Choose between 1 and 100,000 rows.");
  if (!Number.isSafeInteger(seed)) throw new Error("The seed must be an integer.");
  const generator = modelFacetDocument(document, "dgp");
  if (generator.dgp.copulaBlocks.length || generator.graph.edges.some(edge => edge.kind !== "directed")) {
    throw new Error("Generating comparison observations with copulas or non-directed dependencies is not implemented. Use directed probability factors here.");
  }
  if (Object.keys(generator.scenario.overrides).length || Object.keys(generator.scenario.selections).length) {
    throw new Error("Interventions and selection conditions are not implemented for comparison sample generation.");
  }
  if (Object.values(generator.scenario.valueSources ?? {}).some(source => source.kind !== "statistical_model" && source.kind !== "fitted_model")) {
    throw new Error("Comparison sample generation requires probability factors for every variable; row replay and other source modes are not implemented here.");
  }
  const factors = Object.values(generator.dgp.statisticalModel?.factors ?? {});
  const point = suppliedModelParameters(generator);
  const used = new Set(factors.flatMap(f => distributionExpressions(f.distribution).flatMap(e => [...expressionParameterIds(e)])));
  if ([...used].some(id => !point[id])) throw new Error("Supply every generator parameter before generating observations. Starting values are not a fitted model.");
  const variables = generator.graph.nodes.map(node => {
    const factor = factors.find(f => f.nodeId === node.id);
    if (!factor) throw new Error(`Define a generator distribution for ${node.label || node.id}.`);
    const unspecified = unspecifiedFactorParents(generator, factor);
    if (unspecified.length) throw new Error(`${node.id}: specify generator contributions for ${unspecified.join(", ")} or remove their arrows.`);
    return { id: node.id, role: "generated" as const, distribution: factor.distribution, conditionalOn: factor.conditionalOn };
  });
  const model: ProbabilisticModel = {
    schemaVersion: 1, id: `${document.id}:generator`, title: `${document.title} generator`, defaultRows: rows, variables,
    parameters: generator.dgp.statisticalModel!.parameters.filter(p => used.has(p.id)).map(p => ({ ...p, fixed: p.size ? point[p.id] : point[p.id]![0] }))
  };
  const compiled = compileProbabilisticModel(model, {});
  const samples = compiled.simulate(point, createRandomSource(seed));
  const columns = generator.graph.nodes.filter(n => !n.roles.latent).map(n => n.id);
  const values = Array.from({ length: rows }, (_, i) => columns.map(id => samples[id]?.[i] ?? NaN));
  if (values.some(row => row.some(x => !Number.isFinite(x)))) throw new Error("The generator produced non-finite values. Check its distributions and parameters.");
  return { name: `${document.title} · observations`, source: `Explicit generator; seed ${seed}; ${rows} paired rows`, columns, rows: values,
    covariates: columns.filter(id => !generator.graph.edges.some(e => e.target === id)) };
}

/** Explicit replacement of this generator's sample only. Ordinary edits never call this. */
export function regenerateReferenceObservations(input: ModelDocument, rows: number, seed: number): ModelDocument {
  const dataset = generateReferenceSample(input, rows, seed);
  const document = structuredClone(input);
  const datasetId = document.referenceDgp!.sample?.datasetId ?? `dataset:${document.id}:generated`;
  const asset = describeDatasetAsset(datasetId, dataset);
  document.data.datasets[datasetId] = { ...asset, id: datasetId, name: dataset.name, storage: "carried", data: dataset };
  const columns = new Set(dataset.columns);
  const affected = new Set([...columns, ...document.data.attachments.filter(a => a.datasetId === datasetId).map(a => a.nodeId)]);
  document.data.attachments = document.data.attachments.filter(a => a.datasetId !== datasetId && !columns.has(a.nodeId));
  for (const column of dataset.columns) {
    document.data.attachments.push({ id: `attachment:${datasetId}:${column}`, datasetId, nodeId: column, column });
  }
  invalidateFitsUsingObservations(document, affected);
  document.scenario.valueSources ??= {};
  for (const nodeId of affected) {
    if (!columns.has(nodeId) && document.scenario.valueSources[nodeId]?.kind === "preserve_rows") document.scenario.valueSources[nodeId] = { kind: "unassigned" };
  }
  for (const a of document.data.attachments.filter(a => a.datasetId === datasetId)) {
    document.scenario.valueSources[a.nodeId] = { kind: "preserve_rows", attachmentId: a.id };
  }
  document.referenceDgp!.sample = { datasetId, rows, seed, signature: referenceDgpSignature(document.referenceDgp!) };
  document.updatedAt = new Date().toISOString();
  return document;
}
