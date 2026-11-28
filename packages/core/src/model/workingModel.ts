import { datasetFor, statisticalCompatibilitySignature } from "../probabilistic/graphDocument";
import { distributionExpressions } from "../probabilistic/distributions";
import { expressionParameterIds } from "../probabilistic/expression";
import type { ModelDocument, ScenarioValueSource } from "./types";

/** Parameters and the choice of forward values are independent. Optimizer defaults are not values. */
export function modelParameterPoint(document: ModelDocument): Record<string, number[]> {
  const model = document.dgp.statisticalModel;
  const point: Record<string, number[]> = {};
  for (const binding of document.scenario.runBindings ?? []) {
    const values = binding.point ?? binding.summaryPoint;
    if (values && binding.compatibilitySignature === statisticalCompatibilitySignature(document, binding.factorIds, binding.parameterIds)) {
      for (const id of binding.parameterIds) if (values[id]) point[id] = values[id]!.slice();
    }
  }
  for (const p of model?.parameters ?? []) if (p.fixed !== undefined) point[p.id] = Array.isArray(p.fixed) ? p.fixed.slice() : [p.fixed];
  return point;
}

export interface NodeValueChoice {
  active: "data" | "dgp" | null;
  dataIssue: string | null;
  dgpIssue: string | null;
  members: string[];
  memberLabels: string[];
  override?: number;
}

function jointSource(document: ModelDocument, nodeId: string) {
  const active = document.scenario.valueSources?.[nodeId];
  if (active?.kind === "distribution_source") return document.scenario.distributionSources?.[active.sourceId];
  return Object.values(document.scenario.distributionSources ?? {}).find(s => s.members.some(m => m.nodeId === nodeId));
}

export function nodeValueChoice(document: ModelDocument, nodeId: string): NodeValueChoice {
  const joint = jointSource(document, nodeId);
  const copula = document.dgp.copulaBlocks.find(b => b.nodes.includes(nodeId));
  const members = joint?.members.map(m => m.nodeId) ?? copula?.nodes ?? [nodeId];
  const source = document.scenario.valueSources?.[nodeId];
  const attachment = document.data.attachments.find(a => a.nodeId === nodeId);
  const missingData = members.filter(id => {
    const a = document.data.attachments.find(a => a.nodeId === id);
    const d = a && datasetFor(document, a.datasetId);
    return !a || !d || !d.columns.includes(a.column) || !d.rows.length;
  });
  const label = (id: string) => document.graph.nodes.find(node => node.id === id)?.label || id;
  const dataIssue = missingData.length ? `No available observations for ${missingData.map(label).join(", ")}.` : null;
  const factor = Object.values(document.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === nodeId);
  const point = modelParameterPoint(document);
  const parameters = factor ? distributionExpressions(factor.distribution).flatMap(e => [...expressionParameterIds(e)]) : [];
  const incomplete = parameters.some(id => {
    const p = document.dgp.statisticalModel?.parameters.find(p => p.id === id);
    return !point[id] || point[id]!.length !== (p?.size ?? 1) || !point[id]!.every(Number.isFinite);
  });
  const legacyEquation = !factor && ["equation", "copula"].includes(document.dgp.nodeSources[nodeId]?.kind ?? "") && source?.kind !== "unassigned";
  const dgpIssue = joint || legacyEquation ? null : !factor ? "Specify a distribution first."
    : incomplete ? "Supply parameter values or fit this model first." : null;
  const active = source?.kind === "unassigned" ? null
    : source?.kind === "preserve_rows" || source?.kind === "resample_rows" ? "data"
      : source ? "dgp" : document.dgp.nodeSources[nodeId]?.kind === "empirical" ? "data"
        : legacyEquation ? "dgp" : attachment ? "data" : null;
  return { active, dataIssue, dgpIssue, members, memberLabels: members.map(label),
    ...(Object.hasOwn(document.scenario.overrides, nodeId) ? { override: document.scenario.overrides[nodeId] } : {}) };
}

/** A source switch changes neither likelihood observations nor parameter ownership. */
export function setNodeValueChoice(input: ModelDocument, nodeId: string, choice: "data" | "dgp"): ModelDocument {
  const state = nodeValueChoice(input, nodeId);
  if (state.members.every(id => nodeValueChoice(input, id).active === choice)) return input;
  const issue = choice === "data" ? state.dataIssue : state.dgpIssue;
  if (issue) throw new Error(issue);
  const document = structuredClone(input);
  const joint = jointSource(document, nodeId);
  document.scenario.valueSources ??= {};
  for (const id of state.members) {
    let source: ScenarioValueSource;
    if (choice === "data") source = { kind: "preserve_rows", attachmentId: document.data.attachments.find(a => a.nodeId === id)!.id };
    else if (joint) source = { kind: "distribution_source", sourceId: joint.id };
    else {
      const factor = Object.values(document.dgp.statisticalModel?.factors ?? {}).find(f => f.nodeId === id);
      source = factor ? { kind: document.scenario.runBindings?.some(b => b.factorIds.includes(factor.id)) ? "fitted_model" : "statistical_model", factorId: factor.id }
        : { kind: "equation" };
    }
    document.scenario.valueSources[id] = source;
  }
  document.updatedAt = new Date().toISOString();
  return document;
}
