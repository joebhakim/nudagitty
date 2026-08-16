import { cloneGraph, defaultEdgeMechanism, defaultResponseNodeMechanism, nowIso } from "../graph";
import { analysisIntentFromLegacyGraph, normalizeAnalysisIntent, stripLegacyAnalysisRoles } from "../analysisPlan";
import generatedExamples from "../examples/generated-v3.json" with { type: "json" };
import type { GraphModel } from "../types";
import { resolveDgp } from "./resolveDgp";
import { enumerateOwnableParameterRefs, readTemplateParameter } from "./parameterSlots";
import type { FitSpec, GraphDocumentV3, ParameterRef } from "./schemaV3";
import { parameterRefKey } from "./schemaV3";
import { normalizeNodeMechanism, normalizeVariableModel } from "../graph";
import { prepareResponseOperator } from "../simulation/response";
import { emptyStatisticalModel, migrateGraphDocumentV4ToV5 } from "./migrateV4";

export function exampleDocumentV3(id: string): GraphDocumentV3 | null {
  const fixture = (generatedExamples as unknown as Record<string, GraphDocumentV3>)[id];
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

export function createGraphDocumentV3(graph?: Partial<GraphModel>, title = "Untitled model"): GraphDocumentV3 {
  const model = cloneGraph({
    kind: graph?.kind ?? "dag",
    nodes: graph?.nodes ?? [],
    edges: graph?.edges ?? []
  });
  const nodeEquations = Object.fromEntries(model.nodes.map((node) => [node.id, {
    nodeId: node.id,
    template: defaultResponseNodeMechanism(node)
  }]));
  const edgeRealizations: GraphDocumentV3["dgp"]["edgeRealizations"] = Object.fromEntries(model.edges.flatMap((edge) =>
    edge.kind === "directed"
      ? [[edge.id, { kind: "equation" as const, edgeId: edge.id, template: defaultEdgeMechanism() }] as const]
      : []));
  const document: GraphDocumentV3 = {
    schemaVersion: 5,
    id: `model-${Math.random().toString(36).slice(2, 10)}`,
    title,
    graph: stripLegacyAnalysisRoles(model),
    data: { datasets: {}, attachments: [], derivations: [] },
    dgp: {
      nodeSources: Object.fromEntries(model.nodes.map((node) => [node.id, { kind: "equation" as const }])),
      nodeEquations,
      edgeRealizations,
      empiricalBlocks: {},
      copulaBlocks: [],
      parameters: [],
      fits: [],
      constraints: [],
      statisticalModel: emptyStatisticalModel()
    },
    scenario: {
      seed: 1,
      overrides: {},
      selections: {},
      nodeViews: Object.fromEntries(model.nodes.map((node) => [node.id, { ...node.variable.simulation }])),
      valueSources: {},
      runBindings: []
    },
    analysis: analysisIntentFromLegacyGraph(model),
    materialization: { status: "unresolved", parameters: [], artifacts: [], fits: {}, constraints: {} },
    metadata: {
      longitudinal: {
        timePoints: [],
        variables: {},
        treatmentStrategies: [],
        estimands: [],
        censoring: [],
        survivalOutputs: []
      },
      sources: [],
      causal: {
        status: "partial",
        completeFor: [],
        edgeAssertions: Object.fromEntries(model.edges.flatMap((edge) => edge.kind === "directed" ? [[edge.id, {
          origin: "user_authored" as const,
          support: "none" as const,
          certainty: "asserted" as const,
          sourceIds: [],
          note: "Directed relation supplied when this graph document was created."
        }]] : []))
      }
    },
    updatedAt: nowIso()
  };
  document.dgp.parameters = enumerateOwnableParameterRefs(document.dgp).map((ref) => {
    const value = readTemplateParameter(document.dgp, ref);
    return { ref, authority: value === null ? { kind: "unset" as const } : { kind: "authored" as const, value } };
  });
  const resolution = resolveDgp(document);
  document.materialization = resolution.materialization;
  if (!resolution.execution.ok) throw new Error(`Failed to construct executable schema-v5 document: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`);
  return document;
}
