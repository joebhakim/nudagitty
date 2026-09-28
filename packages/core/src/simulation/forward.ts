import type { GraphModel, VariableModel } from "../graph/types";
import type { SimulationSpec } from "./types";
import { evaluatePreparedNode } from "./evaluator";
import type { DynamicIntervention, RootValueProvider } from "./evaluator";
import { composeRootProviders, createEmpiricalValueProvider } from "./empiricalSources";
import { prepareLegacyDgp } from "./prepare";
import type { PreparedDgp } from "./prepare";

export interface ForwardInterventionContext {
  nodeId: string;
  sampleIndex: number;
  values: Readonly<Record<string, number>>;
  variable: VariableModel;
}

export type ForwardIntervention = (context: ForwardInterventionContext) => number | null | undefined;

export interface ForwardSamples {
  samples: Record<string, number[]>;
  lastValues: Record<string, number>;
}

export interface PreparedForwardOptions {
  intervention?: DynamicIntervention;
  rootProvider?: RootValueProvider;
}

/**
 * Reference forward sampler.
 *
 * This is the allocation-friendly-to-read implementation whose seeded rows define the semantics that the
 * optimized runner must match. It was extracted mechanically from runIntervenedEmpiricalSimulation so tests
 * can compare the two backends directly instead of comparing only their summarized distributions.
 */
export function runInterpretedForward(
  graph: GraphModel,
  spec: SimulationSpec,
  order: string[],
  rng: () => number,
  sampleCount: number,
  intervention?: ForwardIntervention
): ForwardSamples {
  return runPreparedInterpretedForward(
    prepareLegacyDgp(graph, spec, order, { retainDisabledParentShape: true }),
    rng,
    sampleCount,
    intervention
  );
}

/** Internal prepared-plan entry point; `forward.ts` is not part of the package barrel. */
export function runPreparedInterpretedForward(
  prepared: PreparedDgp,
  rng: () => number,
  sampleCount: number,
  intervention?: ForwardIntervention
): ForwardSamples {
  return runPreparedCanonicalForward(prepared, rng, sampleCount, { intervention });
}

export function runPreparedCanonicalForward(
  prepared: PreparedDgp,
  rng: () => number,
  sampleCount: number,
  options: PreparedForwardOptions = {}
): ForwardSamples {
  const spec = prepared.spec;
  const rootProvider = composeRootProviders(
    options.rootProvider,
    createEmpiricalValueProvider(prepared.empiricalBlocks, rng)
  );
  const samples: Record<string, number[]> = Object.fromEntries(prepared.order.map((id) => [id, []]));
  let lastValues: Record<string, number> = {};

  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const values: Record<string, number> = {};
    for (const preparedNode of prepared.nodes) {
      const evaluated = evaluatePreparedNode(preparedNode, values, {
        realization: "stochastic",
        sampleIndex,
        rng,
        overrides: spec.overrides,
        ...options,
        rootProvider
      });
      values[preparedNode.id] = evaluated.value;
    }
    lastValues = values;
    for (const id of prepared.order) samples[id]?.push(values[id] ?? 0);
  }

  return { samples, lastValues };
}
