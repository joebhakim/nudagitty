import { defaultResponseNodeMechanism, normalizeEdgeMechanism } from "../graph/index";
import type { ModelDocument, ParameterIntent } from "../model/types";
import { parameterRefKey } from "../model/types";
import { enumerateOwnableParameterRefs, readTemplateParameter } from "../resolution/parameterSlots";
import type { EdgeMechanism } from "../simulation/types";

export const RESPONSE_LAW_MIGRATION_NOTICE =
  "This workspace used the former root-distribution / conditional-noise model. Node equations and node fits were reset to the new response-law defaults; graph, data, sources, analysis, and concrete edge functions were retained.";

/**
 * V3 did not contain enough information to distinguish scientific intent from UI-era defaults. The v4
 * boundary is deliberately honest: reset node equations, freeze every concrete edge function as authored,
 * and retain data/source/copula/analysis structure.
 */
export function migrateGraphDocumentV3ToV4(input: ModelDocument): ModelDocument {
  const document = structuredClone(input);
  document.schemaVersion = 4;
  document.metadata.migrationNotices = [
    ...new Set([...(document.metadata.migrationNotices ?? []), RESPONSE_LAW_MIGRATION_NOTICE])
  ];
  const materialized = new Map(document.materialization.parameters.map((item) => [parameterRefKey(item.ref), item.value]));
  const previousParameters = new Map(document.dgp.parameters.map((item) => [parameterRefKey(item.ref), item]));

  document.dgp.nodeEquations = Object.fromEntries(document.graph.nodes.map((node) => [node.id, {
    nodeId: node.id,
    template: defaultResponseNodeMechanism(node)
  }]));

  const edgeParameters: ParameterIntent[] = [];
  const ownableEdges = new Set(enumerateOwnableParameterRefs(document.dgp)
    .filter((ref) => ref.kind === "edge_coefficient")
    .map(parameterRefKey));
  for (const realization of Object.values(document.dgp.edgeRealizations)) {
    if (realization.kind !== "equation") continue;
    const ref = { kind: "edge_coefficient" as const, edgeId: realization.edgeId };
    const key = parameterRefKey(ref);
    if (!ownableEdges.has(key)) continue;
    const mechanism = normalizeEdgeMechanism(realization.template);
    const prior = previousParameters.get(key)?.authority;
    const value = prior?.kind === "authored" ? prior.value
      : materialized.get(key) ?? mechanism.coefficient;
    realization.template = withConcreteCoefficient(mechanism, value);
    edgeParameters.push({ ref, authority: { kind: "authored", value } });
  }
  const resetNodeParameters: ParameterIntent[] = enumerateOwnableParameterRefs(document.dgp)
    .filter((ref) => ref.kind !== "edge_coefficient")
    .flatMap((ref) => {
      const value = readTemplateParameter(document.dgp, ref);
      return value === null ? [] : [{ ref, authority: { kind: "authored" as const, value } }];
    });
  document.dgp.parameters = [...resetNodeParameters, ...edgeParameters];
  document.dgp.fits = document.dgp.fits.filter((fit) => fit.kind !== "equation");
  document.dgp.constraints = [];
  document.materialization = {
    status: "unresolved",
    parameters: [],
    artifacts: document.materialization.artifacts,
    fits: Object.fromEntries(Object.entries(document.materialization.fits).filter(([id]) =>
      document.dgp.fits.some((fit) => fit.id === id))),
    constraints: {}
  };
  return document;
}

function withConcreteCoefficient(mechanism: EdgeMechanism, value: number): EdgeMechanism {
  return { ...mechanism, coefficient: value, beta1: value, scale: value };
}
