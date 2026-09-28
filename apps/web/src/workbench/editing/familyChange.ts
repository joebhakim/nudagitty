import type { LegacyGraphDocument, VariableModel } from "@nudagitty/core";
import { cloneDocument, defaultResponseLaw, normalizeNodeMechanism, normalizeVariableModel } from "@nudagitty/core";

type Family = VariableModel["valueType"];

/** Change the display family and its executable response law as one transaction. */
export function applyFamilyChange(document: LegacyGraphDocument, nodeId: string, kind: Family): LegacyGraphDocument {
  const node = document.graph.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return document;
  const next = cloneDocument(document);
  const target = next.graph.nodes.find((candidate) => candidate.id === nodeId)!;
  const variable = normalizeVariableModel(target.variable);
  const patch: Partial<VariableModel> = { valueType: kind };
  if ((kind === "ordinal" || kind === "categorical") && variable.categories.length < 2) {
    patch.categories = ["level 1", "level 2", "level 3"];
  }
  target.variable = normalizeVariableModel({ ...variable, ...patch });
  next.simulation.nodes[nodeId] = normalizeNodeMechanism({
    ...next.simulation.nodes[nodeId],
    response: defaultResponseLaw(kind)
  });
  return next;
}
