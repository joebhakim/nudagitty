import { normalizeEdgeMechanism, statisticalCompatibilitySignature } from "@nudagitty/core";
import type { EdgeMechanism, GraphDocumentV3, InferenceRunArtifact } from "@nudagitty/core";
import { formatInputNumber } from "../shared/formatting";

export interface StatisticalEdgeDisplay {
  mechanism: EdgeMechanism;
  context: string;
  value: string;
  title: string;
  hasCoefficients: boolean;
}

/** A view of the active generator; never write fitted values into authored SEM coefficients. */
export function statisticalEdgeDisplays(
  document: GraphDocumentV3,
  artifacts: Record<string, InferenceRunArtifact>
): Record<string, StatisticalEdgeDisplay> {
  const model = document.dgp.statisticalModel;
  const result: Record<string, StatisticalEdgeDisplay> = {};
  for (const factor of Object.values(model?.factors ?? {})) {
    const source = document.scenario.valueSources?.[factor.nodeId];
    if (source?.kind !== "fitted_model" && source?.kind !== "statistical_model") continue;
    if (source.factorId !== factor.id) continue;
    const fitted = source.kind === "fitted_model";
    const binding = document.scenario.runBindings?.find((candidate) => candidate.factorIds.includes(factor.id));
    const artifact = binding ? artifacts[binding.artifactHash] ?? artifacts[binding.runId] : undefined;
    const compatible = binding && binding.compatibilitySignature === statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds);
    const point = fitted ? (compatible ? binding.point ?? artifact?.run.point : undefined) : undefined;
    const prefix = fitted ? (artifact?.run.method === "metropolis" ? "posterior mean" : "fitted") : "working";
    for (const edgeId of factor.relationIds) {
      const relation = model!.relations?.[edgeId];
      const coefficients = relation?.coefficientParameterIds.map((id) => {
        if (fitted) return point?.[id]?.[0];
        const parameter = model!.parameters.find((candidate) => candidate.id === id);
        const value = parameter?.fixed ?? parameter?.initial;
        return Array.isArray(value) ? value[0] : value;
      });
      const available = Boolean(relation && coefficients?.length && coefficients.every((value) => value !== undefined && Number.isFinite(value)));
      const mechanism = normalizeEdgeMechanism({
        kind: available && relation?.basis.kind === "quadratic" ? "quadratic" : "linear",
        coefficient: available ? coefficients![0]! : 0,
        beta1: available ? coefficients![0]! : 0,
        beta2: available ? coefficients![1] ?? 0 : 0
      });
      const context = available ? `${prefix} ${relation!.basis.kind === "linear" ? "β" : "β₁, β₂"}` : `${prefix} term`;
      const value = available
        ? coefficients!.map((coefficient) => `${coefficient! >= 0 ? "+" : ""}${formatInputNumber(coefficient!)}`).join(", ")
        : fitted && !point ? "unavailable" : "expression";
      const basis = relation ? `Predictor term centered at ${formatInputNumber(relation.basis.center)}.` : "Advanced probability factor.";
      result[edgeId] = {
        mechanism, context, value, hasCoefficients: available,
        title: `${context}: ${value}. ${basis}${fitted ? " Values come from the active inference run; authored starting values remain unchanged." : " Values come from the authored probability law."}${prefix === "posterior mean" ? " Generation follows the selected posterior draw policy." : ""}`
      };
    }
  }
  for (const edge of document.graph.edges) {
    if (edge.kind === "directed" && document.scenario.valueSources?.[edge.target]?.kind === "distribution_source") {
      result[edge.id] = { mechanism: normalizeEdgeMechanism({ kind: "linear", coefficient: 0 }), context: "joint source", value: "inactive", hasCoefficients: false,
        title: "This edge is inactive for generation: the target is supplied by a fitted joint distribution. Authored SEM coefficients are retained." };
    }
  }
  return result;
}
