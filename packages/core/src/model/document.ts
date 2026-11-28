import { emptyStatisticalModel } from "./types";
import { cloneGraph, defaultEdgeMechanism, defaultResponseNodeMechanism, nowIso } from "../graph/index";
import { enumerateOwnableParameterRefs, readTemplateParameter } from "../resolution/parameterSlots";
import { resolveDgp } from "../resolution/resolveDgp";
import type { GraphModel } from "../graph/types";
import { analysisIntentFromLegacyGraph, stripLegacyAnalysisRoles } from "./analysisPlan";
import type { ModelDocument } from "./types";

export function createModelDocument(graph?: Partial<GraphModel>, title = "Untitled model"): ModelDocument {
  const model = cloneGraph({
    kind: graph?.kind ?? "dag",
    nodes: graph?.nodes ?? [],
    edges: graph?.edges ?? []
  });
  const nodeEquations = Object.fromEntries(model.nodes.map((node) => [node.id, {
    nodeId: node.id,
    template: defaultResponseNodeMechanism(node)
  }]));
  const edgeRealizations: ModelDocument["dgp"]["edgeRealizations"] = Object.fromEntries(model.edges.flatMap((edge) =>
    edge.kind === "directed"
      ? [[edge.id, { kind: "equation" as const, edgeId: edge.id, template: defaultEdgeMechanism() }] as const]
      : []));
  const document: ModelDocument = {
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
