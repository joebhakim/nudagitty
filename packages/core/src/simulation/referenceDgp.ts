import { modelParameterPoint as suppliedModelParameters } from "../model/workingModel";
import { describeDatasetAsset } from "../data/assets";
import type { CovariateDataset } from "../data/dataset";
import { invalidateFitsUsingObservations } from "../model/commands";
import { captureDgp, modelFacetDocument, referenceDgpSignature } from "../model/modelFacets";
import { unspecifiedFactorParents } from "../model/statisticalModel";
import type { ModelDocument } from "../model/types";
import { compileProbabilisticModel } from "../probabilistic/compiler";
import { distributionExpressions } from "../probabilistic/distributions";
import { expressionParameterIds } from "../probabilistic/expression";
import { statisticalCompatibilitySignature } from "../probabilistic/graphDocument";
import { createRandomSource } from "../probabilistic/math";
import type { ProbabilisticModel } from "../probabilistic/types";

/** The reference and working specifications resolve supplied values in the same way. */
export { modelParameterPoint as suppliedModelParameters } from "../model/workingModel";

/** A supplied generator owns numerical values independently of the model's training attachments. */
export function generatorFromModel(document: ModelDocument) {
  const reference = captureDgp(document);
  const point = suppliedModelParameters(document);
  if (reference.dgp.statisticalModel) reference.dgp.statisticalModel.parameters = reference.dgp.statisticalModel.parameters.map(p =>
    point[p.id] ? { ...p, fixed: p.size ? point[p.id] : point[p.id]![0] } : p);
  reference.scenario.runBindings = [];
  reference.scenario.valueSources = Object.fromEntries(Object.values(reference.dgp.statisticalModel?.factors ?? {}).map(f =>
    [f.nodeId, { kind: "statistical_model" as const, factorId: f.id }]));
  return reference;
}

/** Recorded outputs are selected explicitly; ancestors are simulation inputs only. */
export function referenceGenerationScope(document: ModelDocument, selectedNodeIds?: string[]) {
  const generator = modelFacetDocument(document, "dgp");
  const recordIds = (selectedNodeIds ?? generator.graph.nodes.map(node => node.id)).filter(id => {
    const node = generator.graph.nodes.find(node => node.id === id) ?? document.graph.nodes.find(node => node.id === id);
    return node && !node.roles.latent;
  });
  const required = new Set<string>();
  const visit = (id: string) => {
    if (required.has(id)) return;
    required.add(id);
    const factor = Object.values(generator.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === id);
    if (!factor?.omitParents) generator.graph.edges.filter(edge => edge.target === id).forEach(edge => visit(edge.source));
    factor?.conditionalOn.forEach(visit);
  };
  recordIds.forEach(visit);
  // Preserve graph order for deterministic seeded generation.
  const requiredIds = [...generator.graph.nodes.filter(node => required.has(node.id)).map(node => node.id),
    ...[...required].filter(id => !generator.graph.nodes.some(node => node.id === id))];
  return { recordIds: [...new Set(recordIds)], requiredIds };
}

function scopedGenerator(document: ModelDocument, selectedNodeIds?: string[]) {
  const generator = structuredClone(modelFacetDocument(document, "dgp"));
  if (!selectedNodeIds) return generator;
  const { requiredIds } = referenceGenerationScope(document, selectedNodeIds);
  const required = new Set(requiredIds);
  generator.graph.nodes = generator.graph.nodes.filter(node => required.has(node.id));
  generator.graph.edges = generator.graph.edges.filter(edge => required.has(edge.source) && required.has(edge.target));
  if (generator.dgp.statisticalModel) generator.dgp.statisticalModel.factors = Object.fromEntries(
    Object.entries(generator.dgp.statisticalModel.factors).filter(([, factor]) => required.has(factor.nodeId)));
  generator.dgp.copulaBlocks = generator.dgp.copulaBlocks.filter(block => block.nodes.some(id => required.has(id)));
  generator.scenario.valueSources = Object.fromEntries(Object.entries(generator.scenario.valueSources ?? {}).filter(([id]) => required.has(id)));
  return generator;
}

/** Shared by the generation button and execution; starting values never make a generator ready. */
export function referenceGenerationIssue(document: ModelDocument, selectedNodeIds?: string[]): string | null {
  if (!document.referenceDgp) return "No generator has been supplied.";
  const scope = referenceGenerationScope(document, selectedNodeIds);
  const generator = scopedGenerator(document, selectedNodeIds);
  if (!scope.recordIds.length) return "Select observed variables to record.";
  const missing = scope.requiredIds.find(id => !generator.graph.nodes.some(node => node.id === id));
  if (missing) return `${missing}: generator distribution missing.`;
  if (!generator.graph.nodes.some(node => !node.roles.latent)) return "Add an observed variable to the generator before recording observations.";
  if (generator.dgp.copulaBlocks.length || generator.graph.edges.some(edge => edge.kind !== "directed")) {
    return "Generating comparison observations with copulas or non-directed dependencies is not implemented. Use directed probability factors here.";
  }
  if (Object.keys(generator.scenario.overrides).length || Object.keys(generator.scenario.selections).length) {
    return "Interventions and selection conditions are not implemented for comparison sample generation.";
  }
  const factors = Object.values(generator.dgp.statisticalModel?.factors ?? {});
  for (const node of generator.graph.nodes) {
    const factor = factors.find(f => f.nodeId === node.id);
    if (!factor) return `Define a generator distribution for ${node.label || node.id}.`;
    const unspecified = unspecifiedFactorParents(generator, factor);
    if (unspecified.length) return `${node.id}: specify generator contributions for ${unspecified.join(", ")} or remove their arrows.`;
  }
  if (Object.values(generator.scenario.valueSources ?? {}).some(source => source.kind !== "statistical_model" && source.kind !== "fitted_model")) {
    return "Comparison sample generation requires probability factors for every variable; row replay and other source modes are not implemented here.";
  }
  const point = suppliedModelParameters(generator);
  const used = new Set(factors.flatMap(f => distributionExpressions(f.distribution).flatMap(e => [...expressionParameterIds(e)])));
  if ([...used].some(id => !point[id] || point[id]!.length !== (generator.dgp.statisticalModel?.parameters.find(p => p.id === id)?.size ?? 1) || !point[id]!.every(Number.isFinite))) {
    return "Specify all generator parameter values before generating observations.";
  }
  return null;
}

export function generateReferenceSample(document: ModelDocument, rows: number, seed: number, selectedNodeIds?: string[]): CovariateDataset {
  const issue = referenceGenerationIssue(document, selectedNodeIds);
  if (issue) throw new Error(issue);
  if (!Number.isInteger(rows) || rows < 1 || rows > 100_000) throw new Error("Choose between 1 and 100,000 rows.");
  if (!Number.isSafeInteger(seed)) throw new Error("The seed must be an integer.");
  const generator = scopedGenerator(document, selectedNodeIds);
  const factors = Object.values(generator.dgp.statisticalModel?.factors ?? {});
  const point = suppliedModelParameters(generator);
  const used = new Set(factors.flatMap(f => distributionExpressions(f.distribution).flatMap(e => [...expressionParameterIds(e)])));
  const variables = generator.graph.nodes.map(node => {
    const factor = factors.find(f => f.nodeId === node.id)!;
    return { id: node.id, role: "generated" as const, distribution: factor.distribution, conditionalOn: factor.conditionalOn };
  });
  const model: ProbabilisticModel = {
    schemaVersion: 1, id: `${document.id}:generator`, title: `${document.title} generator`, defaultRows: rows, variables,
    parameters: generator.dgp.statisticalModel!.parameters.filter(p => used.has(p.id)).map(p => ({ ...p, fixed: p.size ? point[p.id] : point[p.id]![0] }))
  };
  const compiled = compileProbabilisticModel(model, {});
  const samples = compiled.simulate(point, createRandomSource(seed));
  const columns = referenceGenerationScope(document, selectedNodeIds).recordIds;
  const values = Array.from({ length: rows }, (_, i) => columns.map(id => samples[id]?.[i] ?? NaN));
  if (values.some(row => row.some(x => !Number.isFinite(x)))) throw new Error("The generator produced non-finite values. Check its distributions and parameters.");
  return { name: `${document.title} · observations`, source: `Explicit generator; seed ${seed}; ${rows} paired rows`, columns, rows: values,
    covariates: columns.filter(id => !generator.graph.edges.some(e => e.target === id)) };
}

/** Select a recorded table without regenerating it or discarding any previous table. */
export function useObservationDataset(input: ModelDocument, datasetId: string): ModelDocument {
  const document = structuredClone(input);
  if (!document.data.datasets[datasetId]) throw new Error("The recorded dataset is unavailable.");
  const selected = document.data.attachments.filter(a => a.datasetId === datasetId);
  if (!selected.length) throw new Error("This table has no attached variables.");
  const affected = new Set(selected.map(a => a.nodeId));
  for (const source of Object.values(document.scenario.distributionSources ?? {})) {
    const active = source.members.some(m => { const s = document.scenario.valueSources?.[m.nodeId]; return s?.kind === "distribution_source" && s.sourceId === source.id; });
    if (active && source.members.some(m => affected.has(m.nodeId)) && !source.members.every(m => affected.has(m.nodeId)))
      throw new Error(`This table covers only part of the active joint source. Select Data for all its members before replacing their fitting tables.`);
  }
  document.data.attachments = [...selected, ...document.data.attachments.filter(a => a.datasetId !== datasetId)];
  invalidateFitsUsingObservations(document, affected);
  document.scenario.valueSources ??= {};
  for (const a of selected) document.scenario.valueSources[a.nodeId] = { kind: "preserve_rows", attachmentId: a.id };
  document.updatedAt = new Date().toISOString();
  return document;
}

/** Explicit sampling creates a recorded table. Ordinary model edits never call this. */
export function regenerateReferenceObservations(input: ModelDocument, rows: number, seed: number, selectedNodeIds?: string[]): ModelDocument {
  const dataset = generateReferenceSample(input, rows, seed, selectedNodeIds);
  const document = structuredClone(input);
  const prefix = `dataset:${document.id}:generated`;
  let index = 1;
  while (document.data.datasets[`${prefix}:${index}`]) index++;
  const datasetId = `${prefix}:${index}`;
  const asset = describeDatasetAsset(datasetId, dataset);
  document.data.datasets[datasetId] = { ...asset, id: datasetId, name: `${dataset.name} · ${index}`, storage: "carried", data: dataset,
    generatedFrom: { rows, seed, signature: referenceDgpSignature(document.referenceDgp!), generator: captureDgp(modelFacetDocument(document, "dgp")) } };
  for (const column of dataset.columns) {
    document.data.attachments.push({ id: `attachment:${datasetId}:${column}`, datasetId, nodeId: column, column });
  }
  document.referenceDgp!.sample = { datasetId, rows, seed, signature: referenceDgpSignature(document.referenceDgp!) };
  document.updatedAt = new Date().toISOString();
  return useObservationDataset(document, datasetId);
}
