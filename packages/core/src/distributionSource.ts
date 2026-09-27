import { createSeededRandomSource } from './distributions';
import { documentDatasetAssets } from './resolution/datasetAssets';
import type { GraphDocumentV3, ScenarioValueSource } from './resolution/schemaV3';
import type { RootValueProvider } from './simulation/evaluator';

export type SourceFamily = 'normal' | 'gaussian' | 'gaussian_mixture';
export interface GaussianComponent { weight: number; mean: number[]; covariance: number[][] }
export interface DistributionFit {
  family: SourceFamily;
  components: GaussianComponent[];
  includedRows: number;
  excludedRows: number;
  logLikelihood: number;
  iterations: number;
  converged: boolean;
  covarianceRidge: number;
  warnings: string[];
}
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

function cholesky(covariance: number[][]): number[][] {
  const d = covariance.length;
  const l = Array.from({ length: d }, () => Array(d).fill(0) as number[]);
  for (let i = 0; i < d; i++) for (let j = 0; j <= i; j++) {
    let value = covariance[i]![j]!;
    for (let k = 0; k < j; k++) value -= l[i]![k]! * l[j]![k]!;
    if (i === j) {
      if (!(value > 0) || !Number.isFinite(value)) throw new Error('Covariance is singular. Remove constant or redundant columns.');
      l[i]![j] = Math.sqrt(value);
    } else l[i]![j] = value / l[j]![j]!;
  }
  return l;
}
function logDensity(row: number[], component: GaussianComponent, l: number[][]): number {
  const z: number[] = [];
  let logdet = 0;
  for (let i = 0; i < row.length; i++) {
    let value = row[i]! - component.mean[i]!;
    for (let j = 0; j < i; j++) value -= l[i]![j]! * z[j]!;
    z.push(value / l[i]![i]!);
    logdet += Math.log(l[i]![i]!);
  }
  return -0.5 * row.length * Math.log(2 * Math.PI) - logdet - 0.5 * z.reduce((s, v) => s + v * v, 0);
}
function estimate(rows: number[][], weights: number[], ridge: number): GaussianComponent {
  const d = rows[0]!.length, mass = weights.reduce((a, b) => a + b, 0);
  if (!(mass > 0)) throw new Error('A mixture component has no observations.');
  const mean = Array.from({ length: d }, (_, j) => rows.reduce((s, row, i) => s + weights[i]! * row[j]!, 0) / mass);
  const covariance = Array.from({ length: d }, (_, j) => Array.from({ length: d }, (_, k) =>
    rows.reduce((s, row, i) => s + weights[i]! * (row[j]! - mean[j]!) * (row[k]! - mean[k]!), 0) / mass + (j === k ? ridge : 0)));
  return { weight: mass / rows.length, mean, covariance };
}
function responsibilities(rows: number[][], components: GaussianComponent[]) {
  const factors = components.map(c => cholesky(c.covariance));
  let logLikelihood = 0;
  const weights = rows.map(row => {
    const logs = components.map((c, k) => Math.log(c.weight) + logDensity(row, c, factors[k]!));
    const maximum = Math.max(...logs);
    const total = logs.reduce((s, x) => s + Math.exp(x - maximum), 0);
    const logSum = maximum + Math.log(total);
    logLikelihood += logSum;
    return logs.map(x => Math.exp(x - logSum));
  });
  return { weights, logLikelihood };
}
export function distributionResponsibilities(row: number[], fit: DistributionFit): number[] {
  return responsibilities([row], fit.components).weights[0]!;
}

/** MLE for one Gaussian; regularized full-covariance EM for two Gaussians. */
export function fitDistribution(rows: number[][], family: SourceFamily, seed = 1): DistributionFit {
  if (!['normal', 'gaussian', 'gaussian_mixture'].includes(family)) throw new Error('Unsupported distribution family.');
  const d = rows[0]?.length ?? 0;
  if (d < 1 || d > 12) throw new Error('Choose between 1 and 12 numeric columns.');
  if (family === 'normal' && d !== 1) throw new Error('Normal fits one column. Choose a joint Gaussian for multiple columns.');
  const complete = rows.filter(row => row.length === d && row.every(Number.isFinite));
  const minimum = family === 'gaussian_mixture' ? 2 * (d + 2) : d + 2;
  if (complete.length < minimum) throw new Error(`At least ${minimum} complete rows are required.`);
  const center = Array.from({ length: d }, (_, j) => complete.reduce((s, r) => s + r[j]!, 0) / complete.length);
  const scale = center.map((m, j) => Math.sqrt(complete.reduce((s, r) => s + (r[j]! - m) ** 2, 0) / complete.length));
  if (scale.some(s => !Number.isFinite(s) || s <= 0)) throw new Error('Remove constant columns before fitting.');
  const standardized = complete.map(row => row.map((v, j) => (v - center[j]!) / scale[j]!));
  let components: GaussianComponent[], iterations = 1, converged = true;
  const ridge = family === 'gaussian_mixture' ? 1e-6 : 0;
  if (family !== 'gaussian_mixture') {
    components = [estimate(standardized, standardized.map(() => 1), 0)];
    cholesky(components[0]!.covariance);
  } else {
    const rng = createSeededRandomSource(seed || 1);
    let best: { components: GaussianComponent[]; score: number; iterations: number; converged: boolean } | undefined;
    for (let start = 0; start < Math.max(8, d * 2); start++) {
      const direction = Array.from({ length: d }, (_, j) => start < d ? Number(j === start) : rng() * 2 - 1);
      const projection = standardized.map(row => row.reduce((s, x, j) => s + x * direction[j]!, 0));
      const sorted = projection.slice().sort((a, b) => a - b);
      const split = sorted[Math.floor(sorted.length * (start % 3 === 0 ? 0.35 : start % 3 === 1 ? 0.5 : 0.65))]!;
      if (projection.every(v => v <= split) || projection.every(v => v > split)) continue;
      let candidate = [0, 1].map(k => estimate(standardized, projection.map(v => Number(k === Number(v > split))), ridge));
      let previous = -Infinity, done = false, count = 0;
      for (; count < 400; count++) {
        const e = responsibilities(standardized, candidate);
        if (Number.isFinite(previous) && Math.abs(e.logLikelihood - previous) <= 1e-8 * (1 + Math.abs(previous))) { done = true; break; }
        previous = e.logLikelihood;
        candidate = [0, 1].map(k => estimate(standardized, e.weights.map(w => w[k]!), ridge));
        if (candidate.some(c => c.weight * standardized.length <= d + 1)) break;
      }
      if (candidate.some(c => c.weight * standardized.length <= d + 1)) continue;
      const score = responsibilities(standardized, candidate).logLikelihood;
      if (!best || score > best.score) best = { components: candidate, score, iterations: count + 1, converged: done };
    }
    if (!best) throw new Error('The mixture collapsed. Try one Gaussian or choose more varied data.');
    components = best.components;
    iterations = best.iterations;
    converged = best.converged;
  }
  components = components.map(c => ({
    weight: c.weight, mean: c.mean.map((m, j) => center[j]! + m * scale[j]!),
    covariance: c.covariance.map((row, j) => row.map((v, k) => v * scale[j]! * scale[k]!))
  })).sort((a, b) => a.mean[0]! - b.mean[0]!);
  const warnings = ridge ? ['Regularized EM: covariance ridge 0.000001 in standardized units; this is not unconstrained MLE.'] : [];
  if (rows.length !== complete.length) warnings.push(`${rows.length - complete.length} rows excluded because selected columns contain missing or nonfinite values.`);
  if (!converged) warnings.push('Iteration limit reached. This candidate cannot be activated; try another family or columns.');
  return { family, components, includedRows: complete.length, excludedRows: rows.length - complete.length,
    logLikelihood: responsibilities(complete, components).logLikelihood, iterations, converged, covarianceRidge: ridge, warnings };
}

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
export function distributionData(document: GraphDocumentV3, datasetId: string, nodeIds: string[]) {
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
export function activeDistributionSources(document: GraphDocumentV3): DistributionSource[] {
  return Object.values(document.scenario.distributionSources ?? {}).filter(s => s.members.some(m => {
    const value = document.scenario.valueSources?.[m.nodeId];
    return value?.kind === 'distribution_source' && value.sourceId === s.id;
  }));
}
export function activateDistributionSource(input: GraphDocumentV3, candidate: DistributionSource): GraphDocumentV3 {
  validateDistributionSource(candidate);
  const data = distributionData(input, candidate.datasetId, candidate.members.map(m => m.nodeId));
  if (data.fingerprint !== candidate.datasetFingerprint || JSON.stringify(data.members) !== JSON.stringify(candidate.members)) throw new Error('Data or column mapping changed. Refit before activation.');
  const selected = new Set(candidate.members.map(m => m.nodeId));
  const overlaps = activeDistributionSources(input).filter(s => s.members.some(m => selected.has(m.nodeId)));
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
export function deactivateDistributionSource(input: GraphDocumentV3, sourceId: string): GraphDocumentV3 {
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
export function distributionSampler(fit: DistributionFit, seed: number): () => number[] {
  const rng = createSeededRandomSource(seed || 1), factors = fit.components.map(c => cholesky(c.covariance));
  return () => {
    const uniform = rng(); let k = 0, weight = fit.components[0]!.weight;
    while (uniform > weight && k < fit.components.length - 1) weight += fit.components[++k]!.weight;
    const component = fit.components[k]!, l = factors[k]!;
    const z = component.mean.map(() => Math.sqrt(-2 * Math.log(Math.max(Number.MIN_VALUE, rng()))) * Math.cos(2 * Math.PI * rng()));
    return component.mean.map((mean, j) => mean + l[j]!.reduce((s, coefficient, i) => s + coefficient * z[i]!, 0));
  };
}
export function createDistributionSourceProvider(document: GraphDocumentV3): { provider?: RootValueProvider; diagnostics: string[]; blocked: boolean } {
  const diagnostics: string[] = [], nodeMap = new Map<string, { index: number; row: (index: number) => number[] }>();
  for (const source of activeDistributionSources(document)) {
    try {
      validateDistributionSource(source);
      for (const member of source.members) {
        const policy = document.scenario.valueSources?.[member.nodeId];
        if (!document.graph.nodes.some(n => n.id === member.nodeId) || policy?.kind !== 'distribution_source' || policy.sourceId !== source.id) throw new Error('Joint source membership is incomplete. Restore the full source or deactivate it.');
      }
      // Source-specific row seeds make companion values invariant to overrides and evaluation order.
      let hash = 2166136261;
      for (const c of source.id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
      let lastIndex = -1, lastRow: number[] = [];
      const row = (index: number) => {
        if (index !== lastIndex) { lastIndex = index; lastRow = distributionSampler(source.fit, document.scenario.seed ^ hash ^ Math.imul(index + 1, 0x9e3779b9))(); }
        return lastRow;
      };
      source.members.forEach((member, index) => nodeMap.set(member.nodeId, { index, row }));
    } catch (error) { diagnostics.push(`${source.label}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  for (const [nodeId, source] of Object.entries(document.scenario.valueSources ?? {})) if (source.kind === 'distribution_source' && !nodeMap.has(nodeId)) diagnostics.push(`Distribution source for ${nodeId} is unavailable.`);
  return { diagnostics, blocked: diagnostics.length > 0, provider: nodeMap.size ? ({ nodeId, sampleIndex }) => {
    const member = nodeMap.get(nodeId); return member?.row(sampleIndex)[member.index];
  } : undefined };
}
