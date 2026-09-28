import { documentDatasetAccess } from "../compatibility/datasetAccess";
import { type DatasetAccess } from "../data/identity";
import { reconcileSimulationSpec } from "../graph/index";
import { applyEffectPatch, solveImposedPatch } from "../imposedEffect/patch";
import type { LegacyGraphDocument } from "../compatibility/types";
import { applyFitPatches, fitPinnedNode, type FitPatch, type FitSolution, type GateFitSolution } from "./pinnedNode";

const fitCache = new Map<string, FitSolution>();
const gateCache = new Map<string, GateFitSolution>();

function retainBounded<K, V>(cache: Map<K, V>, key: K, value: V): void {
  if (cache.size > 400) cache.clear();
  cache.set(key, value);
}

export interface ReconcileConvergence {
  iterations: number;
  converged: boolean;
  hitIterationLimit: boolean;
}

export interface ReconcileResult {
  document: LegacyGraphDocument;
  changed: string[];
  convergence: ReconcileConvergence;
}

export interface ReconcilePolicy {
  datasets?: DatasetAccess;
  maxIterations?: number;
}

const DEFAULT_MAX_ITERATIONS = 9;

function fittedNodes(document: LegacyGraphDocument, pinSet: Set<string>): string[] {
  const nodes = new Set<string>();
  for (const key of pinSet) {
    if (key.startsWith("e:")) {
      const edge = document.graph.edges.find((candidate) => candidate.id === key.slice(2));
      if (edge) nodes.add(edge.target);
    } else if (key.startsWith("ni:") || key.startsWith("nn:")) {
      nodes.add(key.slice(3));
    }
  }
  return [...nodes];
}

function normalizeAfterPatch(document: LegacyGraphDocument, carriedDatasets: LegacyGraphDocument["simulation"]["datasets"]): void {
  document.simulation = reconcileSimulationSpec(document.graph, document.simulation);
  if (carriedDatasets) document.simulation.datasets = carriedDatasets;
}

/**
 * Explicit fixed-point engine: fit pinned equations, solve the imposed effect, and repeat only when that
 * solve moved its derived coefficients. The iteration guard is part of the result rather than silent state.
 */
export function reconcilePinsWithPolicy(input: LegacyGraphDocument, policy: ReconcilePolicy = {}): ReconcileResult {
  const pinSet = new Set(input.metadata.pins ?? []);
  if (pinSet.size === 0) {
    return {
      document: input,
      changed: [],
      convergence: { iterations: 0, converged: true, hitIterationLimit: false }
    };
  }
  const datasets = policy.datasets ?? documentDatasetAccess(input);
  const maxIterations = Math.max(1, Math.floor(policy.maxIterations ?? DEFAULT_MAX_ITERATIONS));
  const nodeIds = fittedNodes(input, pinSet);
  const changed: string[] = [];
  let document = input;
  let iterations = 0;
  let converged = false;

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    iterations += 1;
    const patches: FitPatch[] = [];
    for (const nodeId of nodeIds) {
      const cacheKey = `${document.id}:${nodeId}`;
      const patch = fitPinnedNode(document, nodeId, {
        datasets,
        cachedFit: fitCache.get(cacheKey),
        cachedGate: gateCache.get(`${cacheKey}:gate`)
      });
      if (!patch) continue;
      patches.push(patch);
      retainBounded(fitCache, cacheKey, patch.cache.fit);
      if (patch.cache.gate) retainBounded(gateCache, `${cacheKey}:gate`, patch.cache.gate);
    }

    const fitted = applyFitPatches(document, patches);
    changed.push(...fitted.changed);
    const effect = applyEffectPatch(fitted.document, solveImposedPatch(fitted.document, datasets));
    changed.push(...effect.changed);
    const movedThisIteration = fitted.document !== document || effect.applied;
    document = effect.document;
    if (movedThisIteration) normalizeAfterPatch(document, input.simulation.datasets);

    if (!effect.applied) {
      converged = true;
      break;
    }
  }

  return {
    document,
    changed: [...new Set(changed)],
    convergence: { iterations, converged, hitIterationLimit: !converged }
  };
}

/** Public compatibility name. The legacy depth argument now only reduces the explicit iteration budget. */
export function reconcilePins(input: LegacyGraphDocument, legacyDepth = 0): ReconcileResult {
  return reconcilePinsWithPolicy(input, { maxIterations: Math.max(1, DEFAULT_MAX_ITERATIONS - legacyDepth) });
}
