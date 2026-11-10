import { DOUBLY_ROBUST_EXAMPLE, doublyRobustDocument } from "./doublyRobust";
import { migrateGraphDocumentV4ToV5 } from "../compatibility/migrateV4";
import { normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import { normalizeAnalysisIntent, stripLegacyAnalysisRoles } from "../model/analysisPlan";
import type { FitSpec, ModelDocument, ParameterRef } from "../model/types";
import { parameterRefKey } from "../model/types";
import { enumerateOwnableParameterRefs, readTemplateParameter } from "../resolution/parameterSlots";
import { resolveDgp } from "../resolution/resolveDgp";
import { prepareResponseOperator } from "../simulation/response";
import generatedExamples from "./generated-v3.json" with { type: "json" };
import { syntheticCarsDocument, SYNTHETIC_CARS_EXAMPLE } from "./syntheticCars";
import { thermometersDocument, THERMOMETERS_EXAMPLE } from "./twoThermometers";
import { friedmanDocument, FRIEDMAN_EXAMPLE } from "./friedman";

export function exampleModelDocument(id: string): ModelDocument | null {
  if (id === DOUBLY_ROBUST_EXAMPLE.id) return doublyRobustDocument();
  if (id === FRIEDMAN_EXAMPLE.id) return friedmanDocument();
  if (id === THERMOMETERS_EXAMPLE.id) return thermometersDocument();
  if (id === SYNTHETIC_CARS_EXAMPLE.id) return syntheticCarsDocument();
  const fixture = (generatedExamples as unknown as Record<string, ModelDocument>)[id];
  if (!fixture) return null;
  const document = migrateGraphDocumentV4ToV5(fixture);
  for (const node of document.graph.nodes) {
    const equation = document.dgp.nodeEquations[node.id];
    if (!equation) continue;
    const mechanism = normalizeNodeMechanism(equation.template);
    if (mechanism.response) continue;
    const root = !document.graph.edges.some((edge) => edge.kind === "directed" && edge.target === node.id &&
      document.dgp.edgeRealizations[edge.id]?.kind === "equation");
    const operator = prepareResponseOperator(normalizeVariableModel(node.variable), mechanism, false, { legacyRoot: root });
    equation.template = normalizeNodeMechanism({ ...mechanism, intercept: operator.intercept, response: operator.law });
    const intercept = document.dgp.parameters.find((parameter) =>
      parameterRefKey(parameter.ref) === parameterRefKey({ kind: "node_intercept", nodeId: node.id }));
    if (intercept?.authority.kind === "authored") intercept.authority.value = operator.intercept;
  }
  const upgradeRef = (ref: ParameterRef): ParameterRef => {
    const legacy = ref as unknown as { kind: string; nodeId?: string; parameter?: string };
    if (legacy.kind !== "node_noise" || !legacy.nodeId) return ref;
    const law = normalizeNodeMechanism(document.dgp.nodeEquations[legacy.nodeId]?.template).response;
    const parameter = legacy.parameter === "sd" && (law?.kind === "lognormal" || (law?.kind === "two_part" && law.amount.kind === "lognormal"))
      ? "logSd"
      : legacy.parameter === "sd" && (law?.kind === "softplus_normal" || law?.kind === "logistic_normal")
        ? "latentSd"
        : legacy.parameter === "scale" && law?.kind === "two_part"
          ? "multiplierScale"
          : legacy.parameter;
    return { kind: "node_response", nodeId: legacy.nodeId, parameter: parameter as Extract<ParameterRef, { kind: "node_response" }>["parameter"] };
  };
  document.dgp.parameters = document.dgp.parameters.map((parameter) => ({ ...parameter, ref: upgradeRef(parameter.ref) }));
  document.dgp.fits = document.dgp.fits.map((fit) => fit.kind === "equation"
    ? { ...fit, outputs: fit.outputs.map(upgradeRef) }
    : fit);
  document.dgp.constraints = document.dgp.constraints.map((constraint) => ({
    ...constraint,
    outputs: constraint.outputs.map(upgradeRef)
  }));
  document.materialization.parameters = document.materialization.parameters.map((parameter) => ({
    ...parameter,
    ref: upgradeRef(parameter.ref)
  }));
  const ownable = enumerateOwnableParameterRefs(document.dgp);
  const validKeys = new Set(ownable.map(parameterRefKey));
  document.dgp.parameters = document.dgp.parameters.filter((parameter) => validKeys.has(parameterRefKey(parameter.ref)));
  document.dgp.fits = document.dgp.fits.flatMap<FitSpec>((fit) => {
    if (fit.kind !== "equation") return [fit];
    const outputs = fit.outputs.filter((ref) => validKeys.has(parameterRefKey(ref)));
    return outputs.length > 0 ? [{ ...fit, outputs }] : [];
  });
  document.dgp.constraints = document.dgp.constraints.flatMap((constraint) => {
    const outputs = constraint.outputs.filter((ref) => validKeys.has(parameterRefKey(ref)));
    return outputs.length > 0 ? [{ ...constraint, outputs }] : [];
  });
  document.materialization.parameters = document.materialization.parameters.filter((parameter) => validKeys.has(parameterRefKey(parameter.ref)));
  const owned = new Set(document.dgp.parameters.map((parameter) => parameterRefKey(parameter.ref)));
  for (const ref of ownable) {
    const key = parameterRefKey(ref);
    if (owned.has(key)) continue;
    const value = readTemplateParameter(document.dgp, ref);
    if (value === null) continue;
    document.dgp.parameters.push({ ref, authority: { kind: "authored", value } });
    owned.add(key);
  }
  document.analysis = normalizeAnalysisIntent(document.analysis, document.graph);
  document.graph = stripLegacyAnalysisRoles(document.graph);
  const resolution = resolveDgp(document, undefined, undefined, { mode: "recompute" });
  document.materialization = resolution.materialization;
  return document;
}
