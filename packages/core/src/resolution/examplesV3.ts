import { cloneGraph, defaultEdgeMechanism, defaultNodeMechanism, nowIso } from "../graph";
import { analysisIntentFromLegacyGraph, normalizeAnalysisIntent, stripLegacyAnalysisRoles } from "../analysisPlan";
import generatedExamples from "../examples/generated-v3.json";
import type { GraphModel } from "../types";
import { resolveDgp } from "./resolveDgp";
import { enumerateOwnableParameterRefs, readTemplateParameter } from "./parameterSlots";
import type { GraphDocumentV3 } from "./schemaV3";

export function exampleDocumentV3(id: string): GraphDocumentV3 | null {
  const fixture = (generatedExamples as unknown as Record<string, GraphDocumentV3>)[id];
  if (!fixture) return null;
  const document = structuredClone(fixture);
  document.analysis = normalizeAnalysisIntent(document.analysis, document.graph);
  document.graph = stripLegacyAnalysisRoles(document.graph);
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
    template: defaultNodeMechanism(node)
  }]));
  const edgeRealizations: GraphDocumentV3["dgp"]["edgeRealizations"] = Object.fromEntries(model.edges.flatMap((edge) =>
    edge.kind === "directed"
      ? [[edge.id, { kind: "equation" as const, edgeId: edge.id, template: defaultEdgeMechanism() }] as const]
      : []));
  const document: GraphDocumentV3 = {
    schemaVersion: 3,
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
      constraints: []
    },
    scenario: {
      seed: 1,
      overrides: {},
      selections: {},
      nodeViews: Object.fromEntries(model.nodes.map((node) => [node.id, { ...node.variable.simulation }]))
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
      sources: []
    },
    updatedAt: nowIso()
  };
  document.dgp.parameters = enumerateOwnableParameterRefs(document.dgp).map((ref) => {
    const value = readTemplateParameter(document.dgp, ref);
    return { ref, authority: value === null ? { kind: "unset" as const } : { kind: "authored" as const, value } };
  });
  const resolution = resolveDgp(document);
  document.materialization = resolution.materialization;
  if (!resolution.execution.ok) throw new Error(`Failed to construct executable schema-v3 document: ${resolution.diagnostics.map((item) => item.message).join(" | ")}`);
  return document;
}
