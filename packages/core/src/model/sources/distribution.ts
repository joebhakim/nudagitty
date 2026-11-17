import { documentDatasetAssets } from '../../data/assets';
import { DistributionFit, SourceFamily } from "../../fit/distributions";
import { cholesky } from "../../stats/multivariate";
import type { ModelDocument, ScenarioValueSource } from '../types';
export interface DistributionSource {
  id: string;
  label: string;
  datasetId: string;
  datasetFingerprint: string;
  members: Array<{ nodeId: string; column: string }>;
  fit: DistributionFit;
  previousSources?: Record<string, ScenarioValueSource | null>;
}
export const sourceFamilyLabel = (family: SourceFamily) => family === 'normal' ? 'Normal' : family === 'gaussian' ? 'Multivariate Gaussian' : 'Two-component Gaussian mixture';

export function validateDistributionSource(source: DistributionSource): void {
  const d = source.members.length;
  if (!source.id || d < 1 || d > 12 || new Set(source.members.map(m => m.nodeId)).size !== d) throw new Error('Invalid distribution source members.');
  const expected = source.fit.family === 'gaussian_mixture' ? 2 : 1;
  if (!['normal', 'gaussian', 'gaussian_mixture'].includes(source.fit.family) || (source.fit.family === 'normal' && d !== 1) || source.fit.components.length !== expected || !source.fit.converged) throw new Error('The distribution fit is invalid or has not converged.');
  if (Math.abs(source.fit.components.reduce((s, c) => s + c.weight, 0) - 1) > 1e-8) throw new Error('Mixture weights must sum to one.');
  for (const c of source.fit.components) {
    if (!(c.weight > 0) || !Number.isFinite(c.weight) || c.mean.length !== d || !c.mean.every(Number.isFinite) || c.covariance.length !== d || c.covariance.some(row => row.length !== d || !row.every(Number.isFinite))) throw new Error('Invalid distribution parameters.');
    for (let j = 0; j < d; j++) for (let k = 0; k < d; k++) if (Math.abs(c.covariance[j]![k]! - c.covariance[k]![j]!) > 1e-8 * (1 + Math.abs(c.covariance[j]![k]!))) throw new Error('Covariance must be symmetric.');
    cholesky(c.covariance);
  }
}
export function distributionData(document: ModelDocument, datasetId: string, nodeIds: string[]) {
  const asset = documentDatasetAssets(document).resolve(datasetId);
  if (!asset) throw new Error('The observed dataset is unavailable. Import it again before fitting.');
  const members = nodeIds.map(nodeId => {
    const attachment = document.data.attachments.find(a => a.nodeId === nodeId && a.datasetId === datasetId);
    if (!attachment || !asset.dataset.columns.includes(attachment.column)) throw new Error(`No observed column for ${nodeId}.`);
    const node = document.graph.nodes.find(n => n.id === nodeId);
    if (!node || !['continuous', 'distributional', 'positive', 'proportion'].includes(node.variable.valueType)) throw new Error('Gaussian sources require continuous numeric variables.');
    return { nodeId, column: attachment.column };
  });
  const indexes = members.map(m => asset.dataset.columns.indexOf(m.column));
  return { members, fingerprint: asset.fingerprint, rows: asset.dataset.rows.map(r => indexes.map(i => r[i]!)) };
}
export function activeDistributionSources(document: ModelDocument): DistributionSource[] {
  return Object.values(document.scenario.distributionSources ?? {}).filter(s => s.members.some(m => {
    const value = document.scenario.valueSources?.[m.nodeId];
    return value?.kind === 'distribution_source' && value.sourceId === s.id;
  }));
}
export function activateDistributionSource(input: ModelDocument, candidate: DistributionSource): ModelDocument {
  validateDistributionSource(candidate);
  const data = distributionData(input, candidate.datasetId, candidate.members.map(m => m.nodeId));
  if (data.fingerprint !== candidate.datasetFingerprint || JSON.stringify(data.members) !== JSON.stringify(candidate.members)) throw new Error('Data or column mapping changed. Refit before activation.');
  const selected = new Set(candidate.members.map(m => m.nodeId));
  // An inactive DGP still owns its saved joint definition. Replacements must not
  // leave overlapping saved sources for the per-node Data/DGP control to guess at.
  const overlaps = Object.values(input.scenario.distributionSources ?? {}).filter(s => s.members.some(m => selected.has(m.nodeId)));
  if (overlaps.some(s => s.members.some(m => !selected.has(m.nodeId)))) throw new Error('Select every member of the existing joint source to replace it together.');
  const document = structuredClone(input);
  const previousSources: Record<string, ScenarioValueSource | null> = {};
  for (const member of candidate.members) {
    const old = overlaps.find(s => s.members.some(m => m.nodeId === member.nodeId));
    previousSources[member.nodeId] = old ? old.previousSources?.[member.nodeId] ?? null : document.scenario.valueSources?.[member.nodeId] ?? null;
  }
  document.scenario.distributionSources ??= {};
  for (const source of overlaps) delete document.scenario.distributionSources[source.id];
  document.scenario.distributionSources[candidate.id] = { ...structuredClone(candidate), previousSources };
  document.scenario.valueSources ??= {};
  for (const member of candidate.members) document.scenario.valueSources[member.nodeId] = { kind: 'distribution_source', sourceId: candidate.id };
  document.updatedAt = new Date().toISOString();
  return document;
}
export function deactivateDistributionSource(input: ModelDocument, sourceId: string): ModelDocument {
  const document = structuredClone(input);
  const source = document.scenario.distributionSources?.[sourceId];
  if (!source) return document;
  for (const member of source.members) {
    const current = document.scenario.valueSources?.[member.nodeId];
    if (current?.kind !== 'distribution_source' || current.sourceId !== sourceId) continue;
    const previous = source.previousSources?.[member.nodeId];
    if (previous) document.scenario.valueSources![member.nodeId] = previous;
    else delete document.scenario.valueSources![member.nodeId];
  }
  delete document.scenario.distributionSources![sourceId];
  document.updatedAt = new Date().toISOString();
  return document;
}

/** Shared membership projection for the canvas, source results and mechanism inspector. */
export function distributionSourceMembership(document: ModelDocument) {
  const sources = activeDistributionSources(document);
  const byNodeId = new Map(sources.flatMap(source => source.members.map(member => [member.nodeId, source] as const)));
  const hiddenEmpiricalNodeIds = Object.values(document.dgp.empiricalBlocks)
    .filter(block => block.sourceNodeId && block.members.every(member => byNodeId.has(member.nodeId)))
    .map(block => block.sourceNodeId!);
  return { sources, byNodeId, hiddenEmpiricalNodeIds };
}

export function distributionSourceForNode(document: ModelDocument, nodeId: string): DistributionSource | undefined {
  const policy = document.scenario.valueSources?.[nodeId];
  return policy?.kind === "distribution_source" ? document.scenario.distributionSources?.[policy.sourceId] : undefined;
}
