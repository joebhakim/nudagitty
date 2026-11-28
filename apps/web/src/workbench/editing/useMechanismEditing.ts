import type {
  DgpAuthoringCommand,
  EdgeMechanism,
  GraphEdge,
  LegacyGraphDocument,
  ModelDocument,
  NodeMechanism,
  NodeResponseLaw,
  ParameterRef,
  StatisticalModelIntent,
  VariableModel
} from "@nudagitty/core";
import {
  coerceVariableValue,
  defaultNodeDistribution,
  findNode,
  mergeStatisticalModels,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  normalizeVariableModel,
  ownableResponseParameters,
  statisticalModelFromEquationDgp,
  updateNode
} from "@nudagitty/core";
import { useCallback } from "react";
import { trackEditCommitted } from "../../app/telemetry/analytics";
import { inferValueTypeFromMechanism } from "../../shared/simulation/distributionPlot";
import { applyFamilyChange } from "./familyChange";

export function useMechanismEditing(authoringDocument: ModelDocument, document: LegacyGraphDocument, commitCommands: (commands: DgpAuthoringCommand[]) => void) {
  const setStatisticalModel = useCallback((model: StatisticalModelIntent) => {
    commitCommands([{ kind: "set_statistical_model", model }]);
  }, [commitCommands]);

  const addStatisticalFactor = useCallback((nodeId: string) => {
    try {
      const addition = statisticalModelFromEquationDgp(authoringDocument, [nodeId]);
      const current = authoringDocument.dgp.statisticalModel ?? {
        schemaVersion: 2 as const,
        parameters: [],
        factors: {},
        plates: [],
        relations: {}
      };
      const model = mergeStatisticalModels(current, addition);
      const factor = Object.values(model.factors).find((candidate) => candidate.nodeId === nodeId);
      if (!factor) throw new Error(`Could not create a probability factor for ${nodeId}.`);
      commitCommands([
        { kind: "set_statistical_model", model },
        // Imported rows stay active while the law is only a specification with optimizer starts.
        ...(authoringDocument.data.attachments.some((attachment) => attachment.nodeId === nodeId) ? [] : [
          { kind: "set_scenario_value_source" as const, nodeId, source: { kind: "statistical_model" as const, factorId: factor.id } }
        ])
      ]);
    } catch (caught) {
      window.alert(caught instanceof Error ? caught.message : String(caught));
    }
  }, [authoringDocument, commitCommands]);

  const updateNodeMechanism = useCallback((nodeId: string, patch: Partial<NodeMechanism>) => {
    trackEditCommitted("node");
    const current = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
    const nextMechanism = normalizeNodeMechanism({ ...current, ...patch });
    const currentNode = findNode(document.graph, nodeId);
    const isRoot = document.graph.edges.every((edge) => edge.kind !== "directed" || edge.target !== nodeId);
    const graph = currentNode && ("distribution" in patch || "noise" in patch || "combiner" in patch)
      ? updateNode(document.graph, nodeId, {
        variable: normalizeVariableModel({
          ...normalizeVariableModel(currentNode.variable),
          valueType: inferValueTypeFromMechanism(isRoot, nextMechanism, normalizeVariableModel(currentNode.variable).valueType)
        })
      })
      : document.graph;
    const overrides = { ...document.simulation.overrides };
    const nextVariable = normalizeVariableModel(findNode(graph, nodeId)?.variable);
    if (Object.hasOwn(overrides, nodeId)) overrides[nodeId] = coerceVariableValue(overrides[nodeId] ?? 0, nextVariable);
    const authoredRefs = [] as ParameterRef[];
    if ("intercept" in patch) authoredRefs.push({ kind: "node_intercept", nodeId });
    if ("response" in patch) {
      for (const parameter of ownableResponseParameters(nextMechanism.response)) {
        authoredRefs.push({ kind: "node_response", nodeId, parameter });
      }
    }
    const commands: DgpAuthoringCommand[] = [];
    if (graph !== document.graph) commands.push({ kind: "replace_graph", graph });
    commands.push({ kind: "set_node_equation", nodeId, template: nextMechanism, authoredRefs });
    if (JSON.stringify(overrides) !== JSON.stringify(authoringDocument.scenario.overrides)) {
      commands.push({ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides } });
    }
    commitCommands(commands);
  }, [authoringDocument.scenario, commitCommands, document]);

  const updateVariableModel = useCallback((nodeId: string, variable: VariableModel) => {
    trackEditCommitted("node");
    const currentNode = findNode(document.graph, nodeId);
    const previous = normalizeVariableModel(currentNode?.variable);
    const nextVariable = normalizeVariableModel(variable);
    const graph = updateNode(document.graph, nodeId, { variable: nextVariable });
    const overrides = { ...authoringDocument.scenario.overrides };
    if (Object.hasOwn(overrides, nodeId)) overrides[nodeId] = coerceVariableValue(overrides[nodeId] ?? 0, nextVariable);
    const currentMechanism = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
    const becameBinary = previous.valueType !== "binary" && nextVariable.valueType === "binary";
    const becameDistributional = previous.valueType !== "distributional" && nextVariable.valueType === "distributional";
    const isRoot = graph.edges.every((edge) => edge.kind !== "directed" || edge.target !== nodeId);
    const nextMechanism = becameBinary && isRoot
      ? { ...currentMechanism, distribution: defaultNodeDistribution("bernoulli") }
      : becameBinary
        ? { ...currentMechanism, combiner: "bernoulli_logit" as const }
        : isRoot && currentMechanism.distribution.kind === "constant"
          ? { ...currentMechanism, distribution: defaultNodeDistribution("normal") }
          : currentMechanism;
    const commands: DgpAuthoringCommand[] = [{ kind: "replace_graph", graph }];
    if (becameBinary || becameDistributional) commands.push({ kind: "set_node_equation", nodeId, template: nextMechanism });
    if (JSON.stringify(overrides) !== JSON.stringify(authoringDocument.scenario.overrides)) {
      commands.push({ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides } });
    }
    commitCommands(commands);
  }, [authoringDocument.scenario, commitCommands, document]);

  const updateEdgeMechanism = useCallback((edge: GraphEdge, patch: Partial<EdgeMechanism>) => {
    trackEditCommitted("edge");
    const current = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    const nextMechanism = normalizeEdgeMechanism({ ...current, ...patch });
    commitCommands([{
      kind: "set_edge_equation",
      edgeId: edge.id,
      template: nextMechanism,
      // The function/basis is authored separately from the scale parameter. Only a direct scale edit takes
      // ownership away from a fit; changing a basis leaves the fitted slot fitted and explicitly stale.
      authorCoefficient: Object.hasOwn(patch, "coefficient")
    }]);
  }, [commitCommands, document]);

  const updateEdgeCoefficient = useCallback((edge: GraphEdge, coefficient: number) => {
    updateEdgeMechanism(edge, { coefficient, beta1: coefficient, scale: coefficient });
  }, [updateEdgeMechanism]);

  const changeNodeFamily = useCallback((nodeId: string, kind: VariableModel["valueType"]) => {
    const next = applyFamilyChange(document, nodeId, kind);
    const template = next.simulation.nodes[nodeId];
    if (!template) return;
    commitCommands([
      { kind: "replace_graph", graph: next.graph },
      {
        kind: "set_node_equation",
        nodeId,
        template,
        authoredRefs: ownableResponseParameters(template.response).map((parameter) => ({ kind: "node_response" as const, nodeId, parameter }))
      }
    ]);
  }, [commitCommands, document]);

  const changeNodeResponseLaw = useCallback((nodeId: string, family: VariableModel["valueType"], response: NodeResponseLaw) => {
    const currentNode = findNode(document.graph, nodeId);
    if (!currentNode) return;
    const variable = normalizeVariableModel(currentNode.variable);
    const patch: Partial<VariableModel> = { valueType: family };
    if ((family === "ordinal" || family === "categorical") && variable.categories.length < 2) {
      patch.categories = ["level 1", "level 2", "level 3"];
    }
    const graph = updateNode(document.graph, nodeId, {
      variable: normalizeVariableModel({ ...variable, ...patch })
    });
    const template = normalizeNodeMechanism({
      ...document.simulation.nodes[nodeId],
      response
    });
    commitCommands([
      { kind: "replace_graph", graph },
      {
        kind: "set_node_equation",
        nodeId,
        template,
        authoredRefs: ownableResponseParameters(response).map((parameter) => ({ kind: "node_response" as const, nodeId, parameter }))
      }
    ]);
  }, [commitCommands, document]);
  return {
    setStatisticalModel,
    addStatisticalFactor,
    updateNodeMechanism,
    updateVariableModel,
    updateEdgeMechanism,
    updateEdgeCoefficient,
    changeNodeFamily,
    changeNodeResponseLaw
  };
}
