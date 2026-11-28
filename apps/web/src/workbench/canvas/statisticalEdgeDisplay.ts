import type { EdgeMechanism, InferenceRunArtifact, ModelDocument } from "@nudagitty/core";
import { normalizeEdgeMechanism, normalMixtureGraph, statisticalCompatibilitySignature } from "@nudagitty/core";
import { formatInputNumber } from "../../shared/formatting";

export interface StatisticalEdgeDisplay {
  mechanism: EdgeMechanism;
  context: string;
  value: string;
  title: string;
  hasCoefficients: boolean;
  unestimated?: boolean;
}

function unknownCoefficient(context = "β", title = "Coefficient not estimated. Define and fit the target’s probability law, or specify a coefficient."): StatisticalEdgeDisplay {
  return {
    // Neutral display geometry only; this zero is never written into the model.
    mechanism: normalizeEdgeMechanism({ kind: "linear", coefficient: 0 }),
    context, value: "?", title, hasCoefficients: false, unestimated: true
  };
}

/** Display parameter authority and the selected law without promoting starting values to estimates. */
export function statisticalEdgeDisplays(
  document: ModelDocument,
  artifacts: Record<string, InferenceRunArtifact>
): Record<string, StatisticalEdgeDisplay> {
  const model = document.dgp.statisticalModel;
  const result: Record<string, StatisticalEdgeDisplay> = {};
  for (const parameter of document.dgp.parameters) {
    if (parameter.ref.kind === "edge_coefficient" && parameter.authority.kind === "unset") {
      result[parameter.ref.edgeId] = unknownCoefficient();
    }
  }
  for (const factor of Object.values(model?.factors ?? {})) {
    const source = document.scenario.valueSources?.[factor.nodeId];
    const active = (source?.kind === "fitted_model" || source?.kind === "statistical_model") && source.factorId === factor.id;
    // An explicitly selected equation takes precedence over a dormant probability factor.
    if (source?.kind === "equation") continue;
    const fitted = document.scenario.runBindings?.some(b => b.factorIds.includes(factor.id));
    const binding = document.scenario.runBindings?.find((candidate) => candidate.factorIds.includes(factor.id));
    const artifact = binding ? artifacts[binding.artifactHash] ?? artifacts[binding.runId] : undefined;
    const compatible = binding && binding.compatibilitySignature === statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds);
    const point = fitted ? (compatible ? binding.point ?? artifact?.run.point : undefined) : undefined;
    const prefix = fitted ? (artifact?.run.method === "metropolis" ? "posterior mean" : "fitted") : active ? "working" : "fixed";
    for (const edgeId of factor.relationIds) {
      const mixture = normalMixtureGraph(model, factor.nodeId);
      if (mixture && document.graph.edges.some(e => e.id === edgeId && e.source === mixture.latentId)) {
        result[edgeId] = {
          mechanism: normalizeEdgeMechanism({ kind: "linear", coefficient: 0 }),
          context: "component", value: `μ[${mixture.latentId}], σ[${mixture.latentId}]`, hasCoefficients: false,
          title: "The component selects the conditional mean and SD. It is not a regression coefficient."
        };
        continue;
      }
      const relation = model!.relations?.[edgeId] ?? factor.scaleRelations?.find(r => r.edgeId === edgeId);
      const allFixed = relation?.coefficientParameterIds.every(id => model!.parameters.find(p => p.id === id)?.fixed !== undefined);
      const relationPrefix = allFixed ? "fixed" : prefix;
      const coefficients = relation?.coefficientParameterIds.map((id) => {
        const parameter = model!.parameters.find((candidate) => candidate.id === id);
        if (fitted && parameter?.fixed === undefined) return point?.[id]?.[0];
        const value = parameter?.fixed;
        return Array.isArray(value) ? value[0] : value;
      });
      const available = Boolean(relation && coefficients?.length && coefficients.every((value) => value !== undefined && Number.isFinite(value)));
      if (relation && !available) {
        result[edgeId] = unknownCoefficient(relation.basis.kind === "quadratic" ? "β₁, β₂" : "β",
          fitted ? "The fitted coefficient is unavailable or out of date. Refit the target’s probability law."
            : "Coefficient not estimated. Starting values are used by the optimizer; fit the target’s probability law to estimate its parent coefficients together.");
        continue;
      }
      const mechanism = normalizeEdgeMechanism({
        kind: available && (relation?.basis.kind === "quadratic" || relation?.basis.kind === "square") ? "quadratic" : "linear",
        coefficient: available ? coefficients![0]! : 0,
        beta1: available && relation?.basis.kind !== "square" ? coefficients![0]! : 0,
        beta2: available ? relation?.basis.kind === "square" ? coefficients![0]! : coefficients![1] ?? 0 : 0
      });
      const context = available ? `${relationPrefix} ${relation!.basis.kind === "quadratic" ? "β₁, β₂" : "β"}` : `${relationPrefix} term`;
      const value = available
        ? coefficients!.map((coefficient) => `${coefficient! >= 0 ? "+" : ""}${formatInputNumber(coefficient!)}`).join(", ")
        : fitted && !point ? "unavailable" : "expression";
      const basis = relation ? `Predictor term centered at ${formatInputNumber(relation.basis.center)}.` : "Advanced probability factor.";
      result[edgeId] = {
        mechanism, context, value, hasCoefficients: available,
        title: `${context}: ${value}. ${basis}${fitted && !allFixed ? " Values come from the active inference run; authored starting values remain unchanged." : " Values come from the authored probability law."}${relationPrefix === "posterior mean" ? " Generation follows the selected posterior draw policy." : ""}`
      };
    }
  }
  const factorByNode = new Map(Object.values(model?.factors ?? {}).map(f => [f.nodeId, f]));
  for (const edge of document.graph.edges) {
    const factor = factorByNode.get(edge.target);
    if (edge.kind === "directed" && factor?.omitParents) {
      result[edge.id] = { mechanism: normalizeEdgeMechanism({ kind: "linear", coefficient: 0 }), context: "marginal model", value: "not used", hasCoefficients: false,
        title: "The target uses a marginal model. This arrow and its contribution settings are retained; Use parents restores them." };
    }
    if (edge.kind === "directed" && document.scenario.valueSources?.[edge.target]?.kind === "distribution_source") {
      result[edge.id] = { mechanism: normalizeEdgeMechanism({ kind: "linear", coefficient: 0 }), context: "joint source", value: "inactive", hasCoefficients: false,
        title: "This edge is inactive for generation: the target is supplied by a fitted joint distribution. Authored SEM coefficients are retained." };
    }
  }
  return result;
}
