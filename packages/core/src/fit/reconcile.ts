import type { GraphDocument } from "../types";
import { cloneDocument, normalizeEdgeMechanism, normalizeNodeMechanism, reconcileSimulationSpec } from "../graph";
import { setLinearCoefficient } from "../simulation/specEditing";
import { imposedEffectContextWithDatasets } from "../imposedEffect/solver";
import { documentDatasetAccess } from "./datasetAccess";
import { edgeKey } from "./keys";
import {
  applyFitPatches,
  fitPinnedNode,
  type FitPatch,
  type FitSolution,
  type GateFitSolution
} from "./pinnedNode";

// Caches hold solved patch values. A hit is still applied and compared with the current document, so cache
// state can improve performance but cannot decide correctness or hide tampered fitted values.
const fitCache = new Map<string, FitSolution>();
const gateCache = new Map<string, GateFitSolution>();

function retainBounded<K, V>(cache: Map<K, V>, key: K, value: V): void {
  if (cache.size > 400) cache.clear();
  cache.set(key, value);
}

// Live reconcile: re-fit every pinned number from the current data + DAG (offset-regression, so pinned
// coefficients are estimated holding authored ones fixed), then derive coefficients for an imposed ATE.
export function reconcilePins(input: GraphDocument, depth = 0): { document: GraphDocument; changed: string[] } {
  const pinSet = new Set(input.metadata.pins ?? []);
  if (pinSet.size === 0) return { document: input, changed: [] };
  const datasets = documentDatasetAccess(input);

  const nodesToFit = new Set<string>();
  for (const key of pinSet) {
    if (key.startsWith("e:")) {
      const edge = input.graph.edges.find((candidate) => candidate.id === key.slice(2));
      if (edge) nodesToFit.add(edge.target);
    } else {
      nodesToFit.add(key.slice(3));
    }
  }

  const patches: FitPatch[] = [];
  for (const nodeId of nodesToFit) {
    const cacheKey = `${input.id}:${nodeId}`;
    const patch = fitPinnedNode(input, nodeId, {
      datasets,
      cachedFit: fitCache.get(cacheKey),
      cachedGate: gateCache.get(`${cacheKey}:gate`)
    });
    if (!patch) continue;
    patches.push(patch);
    retainBounded(fitCache, cacheKey, patch.cache.fit);
    if (patch.cache.gate) retainBounded(gateCache, `${cacheKey}:gate`, patch.cache.gate);
  }

  const fitted = applyFitPatches(input, patches);
  let document = fitted.document;
  const changed = [...fitted.changed];
  const ensureClone = () => { if (document === input) document = cloneDocument(input); };
  const bump = (key: string, before: number, after: number) => {
    if (Math.abs(before - after) > 1e-9) changed.push(key);
  };

  // The effect edge is an authored offset in the outcome fit. Solving it changes that fit's inputs, so the
  // compatibility implementation still recurses here; the next B1 slice replaces this with an explicit loop.
  const context = imposedEffectContextWithDatasets(document, datasets);
  let imposedMoved = false;
  if (context && !pinSet.has(edgeKey(context.edgeId))) {
    const solution = context.solve(document.metadata.imposedEffect?.extensiveShare ?? 0);
    const edgeMechanism = normalizeEdgeMechanism(document.simulation.edges[context.edgeId]);
    const beforeDelta = edgeMechanism.kind === "linear" ? edgeMechanism.coefficient : 0;
    if (Math.abs(beforeDelta - solution.delta) > 1e-9) {
      ensureClone();
      setLinearCoefficient(document, context.exposure, context.outcome, solution.delta);
      bump(edgeKey(context.edgeId), beforeDelta, solution.delta);
      imposedMoved = true;
    }
    if (context.family === "two_part") {
      const mechanism = normalizeNodeMechanism(document.simulation.nodes[context.outcome]);
      const beforeGamma = mechanism.gate?.coefficients[context.exposure] ?? 0;
      if (Math.abs(beforeGamma - solution.gamma) > 1e-9) {
        ensureClone();
        const current = normalizeNodeMechanism(document.simulation.nodes[context.outcome]);
        document.simulation.nodes[context.outcome] = normalizeNodeMechanism({
          ...current,
          gate: {
            intercept: current.gate?.intercept ?? 0,
            coefficients: { ...(current.gate?.coefficients ?? {}), [context.exposure]: solution.gamma }
          }
        });
        imposedMoved = true;
      }
    }
  }

  if (document === input) return { document: input, changed: [] };
  document.simulation = reconcileSimulationSpec(document.graph, document.simulation);
  if (input.simulation.datasets) document.simulation.datasets = input.simulation.datasets;
  if (imposedMoved && depth < 8) {
    const next = reconcilePins(document, depth + 1);
    return { document: next.document, changed: [...new Set([...changed, ...next.changed])] };
  }
  return { document, changed: [...new Set(changed)] };
}
