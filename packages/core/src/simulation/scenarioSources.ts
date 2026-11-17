import type { ModelDocument, ScenarioRunBinding } from "../model/types";
import { sampleDistribution } from "../probabilistic/distributions";
import { datasetFor, statisticalCompatibilitySignature } from "../probabilistic/graphDocument";
import { createRandomSource } from "../probabilistic/math";
import type { InferenceRunArtifact, ParameterSpec } from "../probabilistic/types";
import { createDistributionSourceProvider } from "./distributionSources";
import type { RootValueProvider } from "./evaluator";

function valuesOf(value: number | number[] | undefined, size: number, fallback: number): number[] {
  if (Array.isArray(value)) return value.slice();
  return Array.from({ length: size }, () => value ?? fallback);
}


export function workingParameters(parameters: ParameterSpec[]): Record<string, number[]> {
  return Object.fromEntries(parameters.map((parameter) => {
    const size = Math.max(1, Math.round(parameter.size ?? 1));
    const fallback = parameter.domain.kind === "unit_interval" ? 0.5
      : parameter.domain.kind === "positive" ? (parameter.domain.lower ?? 0) + 1
        : parameter.domain.kind === "bounded" ? (parameter.domain.lower + parameter.domain.upper) / 2
          : parameter.domain.kind === "simplex" ? 1 / size : 0;
    return [parameter.id, valuesOf(parameter.fixed ?? parameter.initial, size, fallback)];
  }));
}


export interface ScenarioProviderResult {
  provider?: RootValueProvider;
  diagnostics: string[];
  activeNodeIds: string[];
  blocked: boolean;
}


/** Build one coherent factor sampler for the current scenario. */
export function createScenarioValueProvider(
  document: ModelDocument,
  artifacts: Readonly<Record<string, InferenceRunArtifact>> = {}
): ScenarioProviderResult {
  const model = document.dgp.statisticalModel;
  const sources = { ...document.scenario.valueSources };
  // Switching one imported column to Data must not mix replay with legacy block
  // resampling for its untouched partners. Preserve explicitly selected sources,
  // and leave wholly legacy blocks (including independent sampling) unchanged.
  const replayingBlocks = new Set(Object.values(document.dgp.empiricalBlocks)
    .filter(block => block.members.some(member => sources[member.nodeId]?.kind === "preserve_rows"))
    .map(block => block.id));
  for (const attachment of document.data.attachments) {
    const original = document.dgp.nodeSources[attachment.nodeId];
    if (!sources[attachment.nodeId] && original?.kind === "empirical" && replayingBlocks.has(original.blockId)) {
      sources[attachment.nodeId] = { kind: "preserve_rows", attachmentId: attachment.id };
    }
  }
  const joint = createDistributionSourceProvider(document);
  if (Object.keys(sources).length === 0) return { ...joint, activeNodeIds: [] };
  const diagnostics: string[] = [...joint.diagnostics];
  const factors = model?.factors ?? {};
  const bindings = document.scenario.runBindings ?? [];
  const valueRandom = createRandomSource((document.scenario.seed || 1) ^ 0x51f15e);
  const parameterRandom = createRandomSource((document.scenario.seed || 1) ^ 0x9e3779b9);
  const rowRandom = createRandomSource((document.scenario.seed || 1) ^ 0x7f4a7c15);
  const defaults = workingParameters(model?.parameters ?? []);
  const rowCache = new Map<string, Map<number, Record<string, number[]>>>();
  const datasetCache = new Map<string, Record<string, number[]>>();
  const missing = new Set<string>();
  const artifactFor = (binding: ScenarioRunBinding): InferenceRunArtifact | undefined =>
    artifacts[binding.artifactHash] ?? artifacts[binding.runId];

  for (const [nodeId, source] of Object.entries(sources)) {
    if ((source.kind === "statistical_model" || source.kind === "fitted_model") &&
        (!factors[source.factorId] || factors[source.factorId]!.nodeId !== nodeId)) {
      diagnostics.push(`Scenario source ${source.factorId} does not define variable ${nodeId}.`);
      missing.add(`factor:${source.factorId}`);
      continue;
    }
    if (source.kind !== "fitted_model") continue;
    const binding = bindings.find((candidate) => candidate.factorIds.includes(source.factorId));
    if (!binding) {
      diagnostics.push(`Fitted factor ${source.factorId} for ${nodeId} has no active run binding.`);
      missing.add(`factor:${source.factorId}`);
      continue;
    }
    const artifact = artifactFor(binding);
    if (!binding.point && !artifact) {
      diagnostics.push(`Run artifact ${binding.runId} is unavailable; its fitted factors were not generated.`);
      missing.add(binding.runId);
      continue;
    }
    const currentSignature = statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds);
    if (currentSignature !== binding.compatibilitySignature) {
      diagnostics.push(`Run ${binding.runId} is incompatible with the current factor or parameter definitions.`);
      missing.add(binding.runId);
    }
  }

  const parametersFor = (binding: ScenarioRunBinding, row: number) => {
    if (binding.point) return binding.point;
    const artifact = artifactFor(binding);
    if (!artifact) {
      if (!missing.has(binding.runId)) {
        diagnostics.push(`Run artifact ${binding.runId} is unavailable; its fitted factors were not generated.`);
        missing.add(binding.runId);
      }
      return undefined;
    }
    const currentSignature = statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds);
    if (currentSignature !== binding.compatibilitySignature) {
      if (!missing.has(binding.runId)) {
        diagnostics.push(`Run ${binding.runId} is incompatible with the current factor or parameter definitions.`);
        missing.add(binding.runId);
      }
      return undefined;
    }
    const draws = artifact.run.draws;
    if (binding.realization === "point" || draws.length === 0) return artifact.run.point;
    if (binding.realization === "posterior_draw_per_dataset") {
      const known = datasetCache.get(binding.id);
      if (known) return known;
      const chosen = draws[Math.floor(parameterRandom.uniform() * draws.length)]!.values;
      datasetCache.set(binding.id, chosen);
      return chosen;
    }
    let rows = rowCache.get(binding.id);
    if (!rows) { rows = new Map(); rowCache.set(binding.id, rows); }
    const known = rows.get(row);
    if (known) return known;
    const chosen = draws[Math.floor(parameterRandom.uniform() * draws.length)]!.values;
    rows.set(row, chosen);
    return chosen;
  };

  const activeNodeIds = Object.entries(sources).flatMap(([nodeId, source]) =>
    source.kind === "equation" ? [] : [nodeId]);
  const preserved = new Map<string, { values: number[] }>();
  const resampled = new Map<string, { members: Map<string, number[]>; indexes: Map<number, number> }>();
  for (const [nodeId, source] of Object.entries(sources)) {
    if (source.kind === "preserve_rows") {
      const attachment = document.data.attachments.find((candidate) => candidate.id === source.attachmentId && candidate.nodeId === nodeId);
      const dataset = attachment ? datasetFor(document, attachment.datasetId) : undefined;
      const column = attachment && dataset ? dataset.columns.indexOf(attachment.column) : -1;
      if (!attachment || !dataset || column < 0) {
        diagnostics.push(`Preserved-row source for ${nodeId} has no available attached column.`);
        missing.add(`rows:${nodeId}`);
      } else {
        const values = dataset.rows.map((row) => row[column]!);
        if (!values.some(Number.isFinite)) {
          diagnostics.push(`Preserved-row source for ${nodeId} has no finite values.`);
          missing.add(`rows:${nodeId}`);
        } else preserved.set(nodeId, { values });
      }
    }
    if (source.kind === "resample_rows" && !resampled.has(source.blockId)) {
      const block = document.dgp.empiricalBlocks[source.blockId];
      const dataset = block ? datasetFor(document, block.datasetId) : undefined;
      const members = new Map<string, number[]>();
      if (block && dataset) {
        for (const member of block.members) {
          const column = dataset.columns.indexOf(member.column);
          if (column >= 0) members.set(member.nodeId, dataset.rows.map((row) => row[column]!));
        }
      }
      if (!block || !dataset || members.size === 0) {
        diagnostics.push(`Resampled-row block ${source.blockId} is unavailable.`);
        missing.add(`rows:${source.blockId}`);
      } else resampled.set(source.blockId, { members, indexes: new Map() });
    }
  }
  const provider: RootValueProvider = ({ nodeId, sampleIndex, values }) => {
    const source = sources[nodeId];
    if (source?.kind === "unassigned") return Number.NaN;
    if (!source || source.kind === "equation") {
      // Propagate missing model input instead of allowing a discrete response to turn NaN into zero.
      const missingParent = document.graph.edges.some(edge => edge.target === nodeId && edge.kind === "directed" &&
        document.dgp.edgeRealizations[edge.id]?.kind === "equation" && !Number.isFinite(values[edge.source]));
      return missingParent ? Number.NaN : undefined;
    }
    if (source.kind === "preserve_rows") {
      const rows = preserved.get(nodeId)?.values;
      return rows?.length ? rows[sampleIndex % rows.length] : undefined;
    }
    if (source.kind === "resample_rows") {
      const block = resampled.get(source.blockId);
      const rows = block?.members.get(nodeId);
      if (!block || !rows?.length) return undefined;
      let index = block.indexes.get(sampleIndex);
      if (index === undefined) {
        index = Math.floor(rowRandom.uniform() * rows.length);
        block.indexes.set(sampleIndex, index);
      }
      return rows[index % rows.length];
    }
    if (source.kind === "distribution_source") return joint.provider?.({ nodeId, sampleIndex, values, variable: document.graph.nodes.find(n => n.id === nodeId)!.variable });
    const factor = factors[source.factorId];
    if (!factor || factor.nodeId !== nodeId) return undefined;
    if (factor.conditionalOn.some(parent => !Number.isFinite(values[parent]))) return Number.NaN;
    const parameters = structuredClone(defaults);
    if (source.kind === "fitted_model") {
      const binding = bindings.find((candidate) => candidate.factorIds.includes(source.factorId));
      if (!binding) return undefined;
      const fitted = parametersFor(binding, sampleIndex);
      if (!fitted) return undefined;
      for (const id of binding.parameterIds) if (fitted[id]) parameters[id] = fitted[id]!.slice();
    }
    try {
      return sampleDistribution(factor.distribution, { parameters, variables: { ...values } }, valueRandom);
    } catch (error) {
      const key = `factor:${factor.id}`;
      if (!missing.has(key)) {
        diagnostics.push(`Factor ${factor.id} could not generate ${nodeId}: ${error instanceof Error ? error.message : String(error)}`);
        missing.add(key);
      }
      return undefined;
    }
  };
  return { provider, diagnostics, activeNodeIds, blocked: joint.blocked || missing.size > 0 };
}
