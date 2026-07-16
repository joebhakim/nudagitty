import { normalizeVariableModel } from "../graph";
import { assetMatchesDescriptor, documentDatasetAssets } from "../resolution/datasetAssets";
import { materializeEquations } from "../resolution/parameterSlots";
import type { GraphDocumentV3, ImposedEffectConstraint, ParameterRef } from "../resolution/schemaV3";
import { parameterRefKey } from "../resolution/schemaV3";
import { buildImposedEffectContext, type ImposedEffectContext } from "./kernel";
import {
  estimateDataImpliedEffect,
  type DataImpliedEffect,
  type ShareSuggestion
} from "./estimation";
import type { ImposedEffectFamily } from "./query";

export interface ImposedEffectCandidateV3 {
  exposure: string;
  outcome: string;
  family: ImposedEffectFamily;
}

export interface ImposedEffectEdgeV3 {
  constraint: ImposedEffectConstraint;
  exposure: string;
  outcome: string;
  edgeId: string;
}

export function imposedEffectEdgeV3(document: GraphDocumentV3): ImposedEffectEdgeV3 | null {
  const constraint = document.dgp.constraints.find((candidate) =>
    candidate.kind === "imposed_effect" && Number.isFinite(candidate.target));
  if (!constraint) return null;
  const edge = document.graph.edges.find((candidate) => candidate.kind === "directed" &&
    candidate.source === constraint.exposure && candidate.target === constraint.outcome);
  return edge ? { constraint, exposure: constraint.exposure, outcome: constraint.outcome, edgeId: edge.id } : null;
}

/** Native v3 eligibility query: observed bindings and equation realizations are explicit. */
export function imposableEffectV3(document: GraphDocumentV3, edgeId: string): ImposedEffectCandidateV3 | null {
  const edge = document.graph.edges.find((candidate) => candidate.id === edgeId);
  if (!edge || edge.kind !== "directed" || document.dgp.constraints.length > 0) return null;
  if (document.dgp.edgeRealizations[edge.id]?.kind !== "equation") return null;
  const outcomeAttachment = attachmentFor(document, edge.target);
  const exposureAttachment = attachmentFor(document, edge.source, outcomeAttachment?.datasetId);
  if (!outcomeAttachment || !exposureAttachment) return null;
  const hasObservedParent = document.graph.edges.some((candidate) => candidate.kind === "directed" &&
    candidate.target === edge.target && document.dgp.edgeRealizations[candidate.id]?.kind === "equation" &&
    Boolean(attachmentFor(document, candidate.source, outcomeAttachment.datasetId)));
  if (!hasObservedParent) return null;
  const node = document.graph.nodes.find((candidate) => candidate.id === edge.target);
  if (!node) return null;
  const valueType = normalizeVariableModel(node.variable).valueType;
  if (valueType === "binary" || valueType === "categorical" || valueType === "count") return null;
  return {
    exposure: edge.source,
    outcome: edge.target,
    family: familyFor(valueType)
  };
}

/** Build the editor's estimand surface from v3 intent/materialization, never from projected metadata. */
export function imposedEffectContextV3(
  document: GraphDocumentV3,
  override?: { exposure: string; outcome: string; target: number }
): ImposedEffectContext | null {
  const active = imposedEffectEdgeV3(document);
  const spec = override ?? (active ? {
    exposure: active.exposure,
    outcome: active.outcome,
    target: active.constraint.target
  } : null);
  if (!spec || !Number.isFinite(spec.target)) return null;
  const edge = document.graph.edges.find((candidate) => candidate.kind === "directed" &&
    candidate.source === spec.exposure && candidate.target === spec.outcome);
  const outcomeNode = document.graph.nodes.find((candidate) => candidate.id === spec.outcome);
  if (!edge || !outcomeNode) return null;

  const equations = materializeEquations(document.dgp, materializedValues(document));
  const mechanism = equations.nodes[spec.outcome];
  if (!mechanism) return null;
  const outcomeAttachment = attachmentFor(document, spec.outcome, active?.constraint.datasetId);
  const observations = outcomeAttachment ? observationsForDataset(document, outcomeAttachment.datasetId) : [];
  const result = buildImposedEffectContext({
    family: familyFor(normalizeVariableModel(outcomeNode.variable).valueType),
    exposure: spec.exposure,
    outcome: spec.outcome,
    edgeId: edge.id,
    target: spec.target,
    mechanism,
    parents: document.graph.edges.filter((candidate) => candidate.kind === "directed" && candidate.target === spec.outcome &&
      document.dgp.edgeRealizations[candidate.id]?.kind === "equation").flatMap((candidate) => {
        const parentMechanism = equations.edges[candidate.id];
        return parentMechanism ? [{ sourceId: candidate.source, mechanism: parentMechanism }] : [];
      }),
    observations
  });
  return result.ok ? result.context : null;
}

export function dataImpliedEffectV3(
  document: GraphDocumentV3,
  exposure: string,
  outcome: string
): DataImpliedEffect | null {
  const outcomeNode = document.graph.nodes.find((candidate) => candidate.id === outcome);
  if (!outcomeNode || normalizeVariableModel(outcomeNode.variable).valueType !== "semicontinuous") return null;
  const outcomeAttachment = attachmentFor(document, outcome);
  const exposureAttachment = attachmentFor(document, exposure, outcomeAttachment?.datasetId);
  if (!outcomeAttachment || !exposureAttachment) return null;
  const asset = exactAsset(document, outcomeAttachment.datasetId);
  if (!asset) return null;
  const outcomeColumn = asset.dataset.columns.indexOf(outcomeAttachment.column);
  const exposureColumn = asset.dataset.columns.indexOf(exposureAttachment.column);
  const confounderColumns = document.graph.edges.filter((edge) => edge.kind === "directed" && edge.target === outcome &&
    edge.source !== exposure && document.dgp.edgeRealizations[edge.id]?.kind === "equation").flatMap((edge) => {
      const attachment = attachmentFor(document, edge.source, outcomeAttachment.datasetId);
      if (!attachment) return [];
      const column = asset.dataset.columns.indexOf(attachment.column);
      return column >= 0 ? [column] : [];
    });
  return estimateDataImpliedEffect(asset.dataset, outcomeColumn, exposureColumn, confounderColumns);
}

export function suggestImposedShareV3(
  document: GraphDocumentV3,
  exposure: string,
  outcome: string,
  target: number,
  cached?: DataImpliedEffect | null
): ShareSuggestion {
  const implied = cached !== undefined ? cached : dataImpliedEffectV3(document, exposure, outcome);
  const context = imposedEffectContextV3(document, { exposure, outcome, target });
  if (!context || context.family !== "two_part" || !implied) {
    return { share: 0, basis: "none", implied, clamped: false };
  }
  const clamp = (raw: number) => ({
    share: Math.max(0, Math.min(context.maxExtensiveShare, raw)),
    clamped: raw > context.maxExtensiveShare + 1e-9 || raw < -1e-9
  });
  if (implied.extensiveShare !== null) {
    const value = clamp(implied.extensiveShare);
    return { ...value, basis: "both-margins", implied };
  }
  if (implied.gamma > 0 && target > 0) {
    const value = clamp((context.s(implied.gamma) - context.c0) / target);
    return { ...value, basis: "gate-only", implied };
  }
  return { share: 0, basis: "none", implied, clamped: false };
}

function materializedValues(document: GraphDocumentV3): Map<string, number> {
  const values = new Map(document.materialization.parameters.map((parameter) => [parameterRefKey(parameter.ref), parameter.value]));
  for (const parameter of document.dgp.parameters) {
    if (parameter.authority.kind === "authored") values.set(parameterRefKey(parameter.ref), parameter.authority.value);
  }
  return values;
}

function attachmentFor(document: GraphDocumentV3, nodeId: string, datasetId?: string) {
  return document.data.attachments.find((attachment) => attachment.nodeId === nodeId &&
    (datasetId === undefined || attachment.datasetId === datasetId));
}

function exactAsset(document: GraphDocumentV3, datasetId: string) {
  const descriptor = document.data.datasets[datasetId];
  const asset = documentDatasetAssets(document).resolve(datasetId);
  return descriptor && asset && assetMatchesDescriptor(asset, descriptor) ? asset : null;
}

function observationsForDataset(document: GraphDocumentV3, datasetId: string): Array<Record<string, number>> {
  const asset = exactAsset(document, datasetId);
  if (!asset) return [];
  const columns = document.data.attachments.filter((attachment) => attachment.datasetId === datasetId).flatMap((attachment) => {
    const column = asset.dataset.columns.indexOf(attachment.column);
    return column >= 0 ? [{ nodeId: attachment.nodeId, column }] : [];
  });
  return asset.dataset.rows.map((row) => Object.fromEntries(columns.map(({ nodeId, column }) => [nodeId, row[column] ?? 0])));
}

function familyFor(valueType: ReturnType<typeof normalizeVariableModel>["valueType"]): ImposedEffectFamily {
  return valueType === "semicontinuous" ? "two_part" : valueType === "positive" ? "log" : "additive";
}
