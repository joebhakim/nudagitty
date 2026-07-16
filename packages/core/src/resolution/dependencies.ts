import type { GraphDocumentV3, DgpConstraint, FitSpec, ParameterRef } from "./schemaV3";
import { parameterRefKey } from "./schemaV3";
import { dependencySignature } from "./signature";

export function fitDependencySignature(
  document: Pick<GraphDocumentV3, "graph" | "data" | "dgp">,
  fit: FitSpec,
  values: ReadonlyMap<string, number>
): string {
  const attachmentIds = fit.kind === "equation"
    ? [fit.outcome.attachmentId, ...fit.predictors.map((predictor) => predictor.attachmentId)]
    : fit.kind === "copula"
      ? fit.members.map((member) => member.attachmentId)
      : [];
  const columns = selectedColumnIdentities(document, attachmentIds);
  const inputs = fit.kind === "equation"
    ? unitInputParameterRefs(document, fit.nodeId, fit.outputs).map((ref) => [parameterRefKey(ref), values.get(parameterRefKey(ref)) ?? null])
    : [];
  const parents = fit.kind === "equation"
    ? document.graph.edges.filter((edge) => edge.kind === "directed" && edge.target === fit.nodeId)
      .map((edge) => [edge.id, edge.source, document.dgp.edgeRealizations[edge.id] ?? null])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])))
    : [];
  const nodeEquation = fit.kind === "equation" ? document.dgp.nodeEquations[fit.nodeId]?.template ?? null : null;
  return dependencySignature({ kind: "fit", fit, columns, inputs, parents, nodeEquation });
}

export function constraintDependencySignature(
  document: Pick<GraphDocumentV3, "graph" | "data" | "dgp">,
  constraint: DgpConstraint,
  values: ReadonlyMap<string, number>
): string {
  const attachmentIds = constraint.datasetId
    ? document.data.attachments
      .filter((attachment) => attachment.datasetId === constraint.datasetId)
      .map((attachment) => attachment.id)
    : [];
  const inputs = unitInputParameterRefs(document, constraint.outcome, constraint.outputs)
    .map((ref) => [parameterRefKey(ref), values.get(parameterRefKey(ref)) ?? null]);
  const parents = document.graph.edges.filter((edge) => edge.kind === "directed" && edge.target === constraint.outcome)
    .map((edge) => [edge.id, edge.source, document.dgp.edgeRealizations[edge.id] ?? null])
    .sort((left, right) => String(left[0]).localeCompare(String(right[0])));
  return dependencySignature({
    kind: "constraint",
    constraint,
    columns: selectedColumnIdentities(document, attachmentIds),
    inputs,
    parents,
    nodeEquation: document.dgp.nodeEquations[constraint.outcome]?.template ?? null
  });
}

export function unitInputParameterRefs(
  document: Pick<GraphDocumentV3, "graph" | "dgp">,
  nodeId: string,
  outputs: readonly ParameterRef[]
): ParameterRef[] {
  const outputKeys = new Set(outputs.map(parameterRefKey));
  return document.dgp.parameters.map((parameter) => parameter.ref).filter((ref) => {
    if (outputKeys.has(parameterRefKey(ref))) return false;
    if (ref.kind === "edge_coefficient") {
      return document.graph.edges.some((edge) => edge.id === ref.edgeId && edge.target === nodeId);
    }
    return ref.nodeId === nodeId;
  }).sort((left, right) => parameterRefKey(left).localeCompare(parameterRefKey(right)));
}

function selectedColumnIdentities(
  document: Pick<GraphDocumentV3, "data">,
  attachmentIds: readonly string[]
): Array<[string, string, string, string | null]> {
  const attachments = new Map(document.data.attachments.map((attachment) => [attachment.id, attachment]));
  return [...new Set(attachmentIds)].map((attachmentId): [string, string, string, string | null] => {
    const attachment = attachments.get(attachmentId);
    const descriptor = attachment ? document.data.datasets[attachment.datasetId] : undefined;
    return [
      attachmentId,
      attachment?.datasetId ?? "missing",
      attachment?.column ?? "missing",
      attachment && descriptor ? descriptor.columnFingerprints[attachment.column] ?? null : null
    ];
  }).sort((left, right) => left[0].localeCompare(right[0]));
}
