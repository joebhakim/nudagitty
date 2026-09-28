import type { DatasetAccess } from "../data/identity";
import { edgeKey } from "../fit/keys";
import { cloneDocument, defaultEdgeMechanism, normalizeEdgeMechanism, normalizeNodeMechanism } from "../graph/index";
import type { LegacyGraphDocument } from "../compatibility/types";
import { imposedEffectContextWithDatasets } from "./solver";

export interface EffectPatch {
  edgeId: string;
  exposure: string;
  outcome: string;
  delta: number;
  gamma: number | null;
  changedKeys: string[];
}

/** Derive imposed-effect coefficients from the current fit without mutating the document. */
export function solveImposedPatch(document: LegacyGraphDocument, datasets: DatasetAccess): EffectPatch | null {
  const context = imposedEffectContextWithDatasets(document, datasets);
  if (!context) return null;
  if (new Set(document.metadata.pins ?? []).has(edgeKey(context.edgeId))) return null;
  const solution = context.solve(document.metadata.imposedEffect?.extensiveShare ?? 0);
  const mechanism = normalizeEdgeMechanism(document.simulation.edges[context.edgeId]);
  const beforeDelta = mechanism.kind === "linear" ? mechanism.coefficient : 0;
  return {
    edgeId: context.edgeId,
    exposure: context.exposure,
    outcome: context.outcome,
    delta: solution.delta,
    gamma: context.family === "two_part" ? solution.gamma : null,
    changedKeys: Math.abs(beforeDelta - solution.delta) > 1e-9 ? [edgeKey(context.edgeId)] : []
  };
}

/** Apply a derived effect by its resolved edge ID. This is the only effect-patch mutation point. */
export function applyEffectPatch(input: LegacyGraphDocument, patch: EffectPatch | null): {
  document: LegacyGraphDocument;
  changed: string[];
  applied: boolean;
} {
  if (!patch) return { document: input, changed: [], applied: false };
  let document = input;
  const ensureClone = () => { if (document === input) document = cloneDocument(input); };
  let applied = false;
  const mechanism = normalizeEdgeMechanism(document.simulation.edges[patch.edgeId]);
  const beforeDelta = mechanism.kind === "linear" ? mechanism.coefficient : 0;
  if (Math.abs(beforeDelta - patch.delta) > 1e-9) {
    ensureClone();
    document.simulation.edges[patch.edgeId] = { ...defaultEdgeMechanism("linear"), coefficient: patch.delta };
    applied = true;
  }
  if (patch.gamma !== null) {
    const current = normalizeNodeMechanism(document.simulation.nodes[patch.outcome]);
    const beforeGamma = current.gate?.coefficients[patch.exposure] ?? 0;
    if (Math.abs(beforeGamma - patch.gamma) > 1e-9) {
      ensureClone();
      const latest = normalizeNodeMechanism(document.simulation.nodes[patch.outcome]);
      document.simulation.nodes[patch.outcome] = normalizeNodeMechanism({
        ...latest,
        gate: {
          intercept: latest.gate?.intercept ?? 0,
          coefficients: { ...(latest.gate?.coefficients ?? {}), [patch.exposure]: patch.gamma }
        }
      });
      applied = true;
    }
  }
  return { document, changed: applied ? patch.changedKeys : [], applied };
}
