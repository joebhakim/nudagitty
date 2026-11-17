import { documentObservedData } from "../data/observedData";
import type { ModelDocument } from "../model/types";
import { resolveDgp } from "../resolution/resolveDgp";
import { createSeededRandomSource } from "../stats/distributions";
import { evaluatePreparedNode } from "./evaluator";
import { prepareDgp } from "./prepare";
import type { PreparedNode } from "./prepare";
import type { SimulationResult } from "./types";
import type { DistributionSpec } from "../probabilistic/types";
import { factorDistribution } from "./factorDistributions";

export type DistributionModelContext = "reference" | "scenario";
export interface NormalMarginalComponent { weight: number; mean: number; variance: number }
export interface NodeModelDistribution {
  components: NormalMarginalComponent[];
  samples: number[];
  weights?: number[];
  density?: { distribution: DistributionSpec; parameters: Record<string, number[]>; inputs: Record<string, number>[]; range: [number, number]; discrete: boolean };
  moments?: { mean: number; variance: number };
  context: string;
  /** Evaluated density/mass, deterministic values, or explicit scenario draws. */
  method: "density" | "mass" | "draws" | "values";
}
export interface NodeDistributionView {
  observed: number[];
  observation: string;
  model: NodeModelDistribution | null;
  modelUnavailable: string;
  /** Explicit generator curve, when a separate generator specification exists. */
  referenceModel?: NodeModelDistribution | null;
  analystRole?: "input" | "modeled";
}

/**
 * A read-only comparison, never a replacement data source. Observations always come from attachments.
 * Reference factor curves integrate supported modeled parents or average at aligned recorded parents.
 * PDFs reuse the likelihood kernel; older equation laws retain their scalar evaluator.
 */
export function nodeDistributionViews(
  document: ModelDocument,
  simulation?: SimulationResult,
  context: DistributionModelContext = "reference"
): Record<string, NodeDistributionView> {
  const observed = documentObservedData(document);
  const resolution = resolveDgp(document).execution;
  const prepared = resolution.ok ? prepareDgp(resolution.dgp) : null;
  const result: Record<string, NodeDistributionView> = {};
  for (const node of document.graph.nodes) {
    const binding = observed.column(node.id);
    const asset = binding ? observed.resolve(binding) : null;
    const values = binding && asset ? asset.dataset.rows.map(row => row[binding.dataColumn]!).filter(Number.isFinite) : [];
    const hasAttachment = document.data.attachments.some(a => a.nodeId === node.id);
    const view: NodeDistributionView = {
      observed: values,
      observation: binding && asset ? `${binding.dataset} · ${binding.column}`
        : hasAttachment ? "Attached data unavailable" : "No observed column attached",
      model: null,
      modelUnavailable: "Define a probability law to see model output."
    };
    result[node.id] = view;
    const scenarioSource = document.scenario.valueSources?.[node.id];
    const source = Object.values(document.scenario.distributionSources ?? {}).find(s => s.members.some(m => m.nodeId === node.id));
    const index = source?.members.findIndex(m => m.nodeId === node.id) ?? -1;
    const hasFactor = Object.values(document.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === node.id);
    const factor = Boolean(hasFactor);
    if (context === "reference" && hasFactor) {
      view.model = factorDistribution(document, node.id);
      view.modelUnavailable = "Supply parameter values or fit the model to see its density.";
      continue;
    }
    if (context === "reference" && source && index >= 0) {
      view.model = { components: source.fit.components.map(c => ({ weight: c.weight, mean: c.mean[index]!, variance: c.covariance[index]![index]! })), samples: [], context: "Model marginal density", method: "density" };
      continue;
    }
    const replay = scenarioSource?.kind === "preserve_rows" || scenarioSource?.kind === "resample_rows" ||
      !scenarioSource && document.dgp.nodeSources[node.id]?.kind === "empirical";
    const effectiveOverride = context === "scenario" && Object.hasOwn(document.scenario.overrides, node.id);
    const retainedEquation = context === "reference" && document.dgp.nodeSources[node.id]?.kind === "equation" && scenarioSource?.kind !== "unassigned";
    if ((replay || scenarioSource?.kind === "unassigned") && !effectiveOverride && !retainedEquation) continue;
    if (!prepared?.valid) {
      view.modelUnavailable = "Model unavailable: resolve its parameters and sources.";
      continue;
    }
    const plan = prepared.nodeById.get(node.id);
    const unsetEquation = document.dgp.parameters.some(p => p.authority.kind === "unset" && (p.ref.kind === "edge_coefficient"
      ? document.graph.edges.some(e => e.id === (p.ref as { edgeId: string }).edgeId && e.target === node.id && document.dgp.edgeRealizations[e.id]?.kind === "equation")
      : p.ref.nodeId === node.id));
    if (context === "reference" && unsetEquation) { view.modelUnavailable = "Supply the equation's missing parameters to see its density."; continue; }
    if (context === "reference" && plan?.source === "equation" && !factor && !plan.copulaMember) {
      const parentIds = [...new Set([
        ...plan.activeIncoming.map(e => e.edge.source),
        ...plan.mechanism.interactions.flatMap(term => term.kind === "product" ? [term.left, term.right] : [term.source, term.gate]),
        ...(plan.response.law.kind === "two_part" ? Object.keys(plan.response.law.gate.coefficients) : [])
      ])];
      const bindings = parentIds.map(id => observed.column(id));
      const first = bindings[0];
      const aligned = first && bindings.every(b => b && b.datasetId === first.datasetId);
      const inputs = parentIds.length === 0 ? [{}] : aligned
        ? (observed.resolve(first)?.dataset.rows ?? []).flatMap(row => {
          if (!bindings.every(b => Number.isFinite(row[b!.dataColumn]))) return [];
          return [Object.fromEntries(parentIds.map((id, i) => [id, row[bindings[i]!.dataColumn]!]))];
        }) : [];
      if (inputs.length) {
        view.model = responseDistribution(plan, inputs, parentIds.length > 0);
        if (view.model) continue;
      }
    }
    // A scenario marginal is a different input context, not a third kind of variable value.
    // A missing/pending simulation must not reuse the preceding model's output.
    const empirical = simulation?.nodeStates[node.id]?.empirical;
    if (empirical?.samples.some(Number.isFinite)) {
      const finite = empirical.samples.flatMap((value, i) => Number.isFinite(value)
        ? [{ value, weight: empirical.weights[i] ?? 1 }] : []);
      view.model = {
        components: [], samples: finite.map(s => s.value), weights: finite.map(s => s.weight), method: "draws",
        context: context === "scenario" ? "Current scenario · model draws" : "Scenario marginal · model draws"
      };
    } else view.modelUnavailable = "Model output unavailable or updating.";
  }
  return result;
}

function responseDistribution(node: PreparedNode, inputs: Record<string, number>[], conditional: boolean): NodeModelDistribution | null {
  const law = node.response.law;
  const exact = law.kind === "normal" || law.kind === "deterministic";
  // Fixed random numbers make this reference approximation independent of resampling the scenario.
  const rng = createSeededRandomSource(1907);
  const count = exact ? inputs.length : Math.ceil(2048 / inputs.length) * inputs.length;
  const components: NormalMarginalComponent[] = [];
  const samples: number[] = [];
  for (let i = 0; i < count; i++) {
    const evaluated = evaluatePreparedNode(node, inputs[i % inputs.length]!, {
      realization: "stochastic", sampleIndex: i, rng, overrides: {}
    });
    if (law.kind === "normal" && law.sd > 0 && evaluated.predictor !== null) {
      if (!Number.isFinite(evaluated.predictor)) return null;
      components.push({ weight: 1 / count, mean: evaluated.predictor, variance: law.sd ** 2 });
    } else {
      if (!Number.isFinite(evaluated.value)) return null;
      samples.push(evaluated.value);
    }
  }
  return {
    components, samples,
    method: components.length ? "density" : exact ? "values" : "draws",
    context: conditional ? `Over ${inputs.length.toLocaleString()} recorded input rows` : "Marginal · before scenario"
  };
}
