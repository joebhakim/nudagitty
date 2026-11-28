import { normalizeNodeMechanism } from "../../graph/index";
import type { ModelDocument } from "../types";

/** Configure the compatibility row-index node used by an empirical block. */
export function setUniformRowSource(document: ModelDocument, nodeId: string, rowCount: number): void {
  const equation = document.dgp.nodeEquations[nodeId];
  if (!equation) return;
  const center = rowCount / 2;
  const halfWidth = Math.max(Number.EPSILON, center);
  equation.template = normalizeNodeMechanism({
    distribution: { kind: "uniform", min: 0, max: rowCount },
    response: { kind: "uniform", halfWidth },
    intercept: center,
    noise: { kind: "constant", value: 0 }
  });
  document.dgp.parameters = document.dgp.parameters.filter(parameter => !("nodeId" in parameter.ref && parameter.ref.nodeId === nodeId));
  document.dgp.parameters.push(
    { ref: { kind: "node_intercept", nodeId }, authority: { kind: "authored", value: center } },
    { ref: { kind: "node_response", nodeId, parameter: "halfWidth" }, authority: { kind: "authored", value: halfWidth } }
  );
}

/** Repair only the contradictory, untouched source template produced by the old CSV importer. */
export function repairImportedRowSources(document: ModelDocument): void {
  for (const block of Object.values(document.dgp.empiricalBlocks)) {
    const id = block.sourceNodeId;
    const node = document.graph.nodes.find(node => node.id === id);
    const template = id ? document.dgp.nodeEquations[id]?.template : undefined;
    if (!id || node?.label !== "imported rows (resample)" || !node.roles.latent ||
      template?.distribution.kind !== "uniform" || template.distribution.min !== 0 ||
      template.response?.kind !== "normal" || template.response.sd !== 1 || template.intercept !== 0) continue;
    const parameters = document.dgp.parameters.filter(parameter => "nodeId" in parameter.ref && parameter.ref.nodeId === id);
    if (parameters.some(parameter => parameter.authority.kind !== "authored" ||
      parameter.authority.value !== (parameter.ref.kind === "node_intercept" ? 0 : 1))) continue;
    setUniformRowSource(document, id, template.distribution.max);
  }
}
