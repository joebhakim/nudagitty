import type {
  GraphDocumentV3,
  NodeSource,
  ParameterAuthority,
  ParameterRef,
  ResolutionStatus
} from "./schemaV3";
import { parameterRefKey } from "./schemaV3";

export interface NodeDgpAxes {
  observed: Array<{ attachmentId: string; datasetId: string; column: string }>;
  source: NodeSource | null;
  parameters: Array<{ ref: ParameterRef; authority: ParameterAuthority }>;
  resolution: ResolutionStatus;
}

/** Query the four independent provenance axes; no label is inferred from another axis. */
export function nodeDgpAxes(document: GraphDocumentV3, nodeId: string): NodeDgpAxes {
  const parameters = document.dgp.parameters
    .filter((parameter) => "nodeId" in parameter.ref && parameter.ref.nodeId === nodeId)
    .map((parameter) => ({ ref: parameter.ref, authority: parameter.authority }));
  for (const edge of document.graph.edges.filter((candidate) => candidate.target === nodeId)) {
    const ref = { kind: "edge_coefficient" as const, edgeId: edge.id };
    const parameter = document.dgp.parameters.find((candidate) => parameterRefKey(candidate.ref) === parameterRefKey(ref));
    if (parameter) parameters.push({ ref: parameter.ref, authority: parameter.authority });
  }
  return {
    observed: document.data.attachments
      .filter((attachment) => attachment.nodeId === nodeId)
      .map(({ id, datasetId, column }) => ({ attachmentId: id, datasetId, column })),
    source: document.dgp.nodeSources[nodeId] ?? null,
    parameters,
    resolution: resolutionForNode(document, parameters.map((parameter) => parameter.authority))
  };
}

function resolutionForNode(document: GraphDocumentV3, authorities: ParameterAuthority[]): ResolutionStatus {
  let status: ResolutionStatus = "current";
  for (const authority of authorities) {
    if (authority.kind === "unset") return "unresolved";
    const unitId = authority.kind === "fitted" ? authority.fitId : authority.kind === "derived" ? authority.constraintId : null;
    if (!unitId) continue;
    const unit = document.materialization.fits[unitId] ?? document.materialization.constraints[unitId];
    status = worse(status, unit?.status ?? "unresolved");
  }
  return status;
}

function worse(left: ResolutionStatus, right: ResolutionStatus): ResolutionStatus {
  const rank: Record<ResolutionStatus, number> = { current: 0, detached: 1, stale: 2, unresolved: 3, failed: 4 };
  return rank[right] > rank[left] ? right : left;
}
