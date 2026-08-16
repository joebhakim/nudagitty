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

export type DgpProvenance = "data" | "not-learned" | "fitted" | "authored";

export interface DgpDocumentProvenance {
  nodes: Map<string, DgpProvenance>;
  edges: Map<string, DgpProvenance>;
}

/** Return the declared owner of one parameter slot. This is the native v3
 * replacement for inferring ownership from the schema-v2 pins/authored lists. */
export function parameterAuthorityForRef(
  document: GraphDocumentV3,
  ref: ParameterRef
): ParameterAuthority | null {
  const key = parameterRefKey(ref);
  return document.dgp.parameters.find((parameter) => parameterRefKey(parameter.ref) === key)?.authority ?? null;
}

/** Canvas-level summary derived from explicit v3 sources and parameter authorities. */
export function documentDgpProvenance(document: GraphDocumentV3): DgpDocumentProvenance {
  const observedNodes = new Set(document.data.attachments.map((attachment) => attachment.nodeId));
  const scenarioSources = document.scenario.valueSources ?? {};
  const nodes = new Map(document.graph.nodes.map((node): [string, DgpProvenance] => [
    node.id,
    scenarioSources[node.id]?.kind === "fitted_model" ? "fitted"
      : scenarioSources[node.id]?.kind === "statistical_model" ? "authored"
        : observedNodes.has(node.id) ? "data" : "authored"
  ]));
  const factorProvenance = new Map<string, DgpProvenance>();
  for (const [nodeId, source] of Object.entries(scenarioSources)) {
    if (source.kind !== "statistical_model" && source.kind !== "fitted_model") continue;
    const factor = document.dgp.statisticalModel?.factors[source.factorId];
    if (!factor || factor.nodeId !== nodeId) continue;
    for (const relationId of factor.relationIds) {
      factorProvenance.set(relationId, source.kind === "fitted_model" ? "fitted" : "authored");
    }
  }
  const edges = new Map<string, DgpProvenance>();
  for (const edge of document.graph.edges) {
    const realization = document.dgp.edgeRealizations[edge.id];
    const statistical = factorProvenance.get(edge.id);
    if (statistical) {
      edges.set(edge.id, statistical);
      continue;
    }
    if (realization?.kind === "source_relation") {
      if (realization.blockKind === "empirical") edges.set(edge.id, "data");
      else {
        const block = document.dgp.copulaBlocks.find((candidate) => candidate.id === realization.blockId);
        edges.set(edge.id, block?.authority.kind === "fitted" ? "fitted" : "authored");
      }
      continue;
    }
    if (realization?.kind === "legacy_observed_term") {
      edges.set(edge.id, "data");
      continue;
    }
    if (realization?.kind === "structural_only" || realization?.kind === "legacy_noop") {
      edges.set(edge.id, "not-learned");
      continue;
    }
    const parameter = document.dgp.parameters.find((candidate) =>
      candidate.ref.kind === "edge_coefficient" && candidate.ref.edgeId === edge.id);
    const authority = parameter?.authority;
    edges.set(edge.id,
      authority?.kind === "fitted" ? "fitted"
        : authority?.kind === "unset" || (!authority && observedNodes.has(edge.target)) ? "not-learned"
          : "authored");
  }
  return { nodes, edges };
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
