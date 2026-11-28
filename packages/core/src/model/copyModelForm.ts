import { distributionExpressions } from "../probabilistic/distributions";
import { expressionParameterIds } from "../probabilistic/expression";
import { applyModelFacetCommand } from "./modelFacets";
import { materializeStatisticalModel } from "./statisticalModel";
import type { ModelDocument } from "./types";

/** Explicit teaching operation: copy structure and functions, leaving coefficients to estimate. */
export function copyReferenceModelForm(input: ModelDocument, nodeId: string): ModelDocument {
  const reference = input.referenceDgp;
  const source = reference?.dgp.statisticalModel;
  const factor = Object.values(source?.factors ?? {}).find(f => f.nodeId === nodeId);
  if (!reference || !source || !factor) throw new Error("No generator model is available for this variable.");
  const topology = applyModelFacetCommand(input, "analyst", { kind: "replace_graph", graph: {
    ...input.graph, edges: [...input.graph.edges.filter(e => e.target !== nodeId), ...reference.graph.edges.filter(e => e.target === nodeId)]
  } });
  if (!topology.ok) throw new Error(topology.conflict.message);
  const model = structuredClone(topology.document.dgp.statisticalModel!);
  const previous = Object.values(model.factors).find(f => f.nodeId === nodeId);
  if (previous) delete model.factors[previous.id];
  model.factors[factor.id] = structuredClone(factor);
  model.relations = Object.fromEntries(Object.entries(model.relations ?? {}).filter(([, r]) => r.targetNodeId !== nodeId));
  Object.assign(model.relations, structuredClone(Object.fromEntries(Object.entries(source.relations ?? {}).filter(([, r]) => r.targetNodeId === nodeId))));
  const ids = new Set(distributionExpressions(factor.distribution).flatMap(e => [...expressionParameterIds(e)]));
  model.parameters = [...model.parameters.filter(p => !ids.has(p.id)), ...source.parameters.filter(p => ids.has(p.id)).map(p => ({
    ...p, fixed: undefined, prior: undefined,
    initial: p.size ? Array.from({ length: p.size }, (_, i) => p.domain.kind === "ordered" ? i : p.domain.kind === "simplex" ? 1 / p.size! : p.domain.kind === "real" ? 0 : 1)
      : p.domain.kind === "real" ? 0 : p.domain.kind === "positive" ? (p.domain.lower ?? 0) + 1 : 0.5
  }))];
  const result = applyModelFacetCommand(topology.document, "analyst", { kind: "set_statistical_model", model: materializeStatisticalModel(model) });
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}
