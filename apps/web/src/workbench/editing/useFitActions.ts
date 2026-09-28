import type {
  DgpAuthoringCommand,
  EquationFitFamily,
  LegacyGraphDocument,
  ModelDocument,
  NodeMechanism,
  ParameterRef
} from "@nudagitty/core";
import { normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel, readTemplateParameter } from "@nudagitty/core";
import { useCallback } from "react";

function fitFamilyFor(node: LegacyGraphDocument["graph"]["nodes"][number], mechanism: NodeMechanism): EquationFitFamily {
  const valueType = normalizeVariableModel(node.variable).valueType;
  if (valueType === "binary") return "binary_logit";
  if (valueType === "proportion") return "proportion_logit";
  if (valueType === "semicontinuous") return mechanism.combiner === "positive_softplus" ? "two_part_identity" : "two_part_log";
  if (valueType === "positive") return mechanism.combiner === "positive_softplus" ? "positive_identity" : "positive_log";
  return "continuous_identity";
}

function equationFitCommandForNode(
  intent: ModelDocument,
  projection: LegacyGraphDocument,
  nodeId: string,
  requested?: ParameterRef[]
): DgpAuthoringCommand | null {
  const outcome = intent.data.attachments.find((attachment) => attachment.nodeId === nodeId);
  const node = intent.graph.nodes.find((candidate) => candidate.id === nodeId);
  if (!outcome || !node) return null;
  const existing = intent.dgp.fits.find((fit) => fit.kind === "equation" && fit.nodeId === nodeId);
  const outputs: ParameterRef[] = requested
    ? [...new Map([...(existing?.kind === "equation" ? existing.outputs : []), ...requested]
      .map((item) => [JSON.stringify(item), item])).values()]
    : intent.dgp.parameters.flatMap((parameter): ParameterRef[] => {
      if (parameter.authority.kind === "derived") return [];
      if ("nodeId" in parameter.ref && parameter.ref.nodeId === nodeId) return [parameter.ref];
      if (parameter.ref.kind === "edge_coefficient") {
        const edgeId = parameter.ref.edgeId;
        if (intent.graph.edges.some((edge) => edge.id === edgeId && edge.target === nodeId)) return [parameter.ref];
      }
      return [];
    });
  const predictors = intent.graph.edges
    .filter((edge) => edge.kind === "directed" && edge.target === nodeId && intent.dgp.edgeRealizations[edge.id]?.kind === "equation")
    .flatMap((edge) => {
      const attachment = intent.data.attachments.find((candidate) =>
        candidate.nodeId === edge.source && candidate.datasetId === outcome.datasetId);
      return attachment ? [{ nodeId: edge.source, attachmentId: attachment.id, edgeIds: [edge.id] }] : [];
    });
  return {
    kind: "fit_parameters",
    fit: {
      kind: "equation",
      id: existing?.id ?? `fit:equation:${encodeURIComponent(nodeId)}`,
      nodeId,
      datasetId: outcome.datasetId,
      outcome: { nodeId, attachmentId: outcome.id },
      predictors,
      outputs,
      family: fitFamilyFor(node, normalizeNodeMechanism(projection.simulation.nodes[nodeId]))
    }
  };
}

export function fittableDgpIntent(intent: ModelDocument): boolean {
  return intent.graph.nodes.some((node) => {
    const outcome = intent.data.attachments.find((attachment) => attachment.nodeId === node.id);
    if (!outcome || intent.dgp.nodeSources[node.id]?.kind !== "empirical") return false;
    return intent.graph.edges.some((edge) => edge.kind === "directed" && edge.target === node.id &&
      intent.dgp.edgeRealizations[edge.id]?.kind === "equation" &&
      intent.data.attachments.some((attachment) =>
        attachment.nodeId === edge.source && attachment.datasetId === outcome.datasetId));
  });
}
export function useFitActions(authoringDocument: ModelDocument, document: LegacyGraphDocument, commitCommands: (commands: DgpAuthoringCommand[]) => void) {
  const updateImposedEffectIntent = useCallback((patch: { target?: number; extensiveShare?: number }) => {
    const constraint = authoringDocument.dgp.constraints.find((item) => item.kind === "imposed_effect");
    if (!constraint) return;
    commitCommands([{
      kind: "update_imposed_effect",
      constraintId: constraint.id,
      patch: {
        ...(patch.target === undefined ? {} : { target: patch.target }),
        ...(patch.extensiveShare === undefined ? {} : { extensiveShare: patch.extensiveShare })
      }
    }]);
  }, [authoringDocument.dgp.constraints, commitCommands]);

  const imposeEffectIntent = useCallback((spec: { exposure: string; outcome: string; target: number; extensiveShare?: number }) => {
    const edge = authoringDocument.graph.edges.find((candidate) =>
      candidate.kind === "directed" && candidate.source === spec.exposure && candidate.target === spec.outcome);
    if (!edge) return;
    const outputs: ParameterRef[] = [{ kind: "edge_coefficient", edgeId: edge.id }];
    const equation = authoringDocument.dgp.nodeEquations[spec.outcome]?.template;
    if (equation?.gate?.coefficients[spec.exposure] !== undefined) {
      outputs.push({ kind: "gate_coefficient", nodeId: spec.outcome, sourceId: spec.exposure });
    }
    const existing = authoringDocument.dgp.constraints.find((item) => item.kind === "imposed_effect");
    const datasetId = authoringDocument.data.attachments.find((item) => item.nodeId === spec.outcome)?.datasetId;
    commitCommands([{
      kind: "impose_constraint",
      constraint: {
        id: existing?.id ?? `constraint:imposed:${encodeURIComponent(edge.id)}`,
        kind: "imposed_effect",
        exposure: spec.exposure,
        outcome: spec.outcome,
        target: spec.target,
        ...(spec.extensiveShare === undefined ? {} : { extensiveShare: spec.extensiveShare }),
        ...(datasetId ? { datasetId } : {}),
        outputs
      }
    }]);
  }, [authoringDocument, commitCommands]);

  const clearImposedEffectIntent = useCallback(() => {
    const constraint = authoringDocument.dgp.constraints.find((item) => item.kind === "imposed_effect");
    if (constraint) commitCommands([{ kind: "clear_constraint", constraintId: constraint.id }]);
  }, [authoringDocument.dgp.constraints, commitCommands]);

  const fitParameterIntent = useCallback((ref: ParameterRef) => {
    const nodeId = ref.kind === "edge_coefficient"
      ? authoringDocument.graph.edges.find((edge) => edge.id === ref.edgeId)?.target
      : ref.nodeId;
    if (!nodeId) return;
    const command = equationFitCommandForNode(authoringDocument, document, nodeId, [ref]);
    if (!command) { window.alert("Fit requires an observed outcome attachment."); return; }
    commitCommands([command]);
  }, [authoringDocument, commitCommands, document.simulation.nodes]);

  const authorParameterIntent = useCallback((ref: ParameterRef) => {
    const nodeMechanism = ref.kind === "edge_coefficient" ? null : normalizeNodeMechanism(document.simulation.nodes[ref.nodeId]);
    const value = ref.kind === "edge_coefficient"
      ? normalizeEdgeMechanism(document.simulation.edges[ref.edgeId]).coefficient
      : ref.kind === "node_intercept"
        ? nodeMechanism!.intercept
        : ref.kind === "node_response"
          ? readTemplateParameter(authoringDocument.dgp, ref)
          : null;
    if (value !== null) commitCommands([{ kind: "set_parameter", ref, value }]);
  }, [commitCommands, document.simulation]);

  const unsetParameterIntent = useCallback((ref: ParameterRef) => {
    commitCommands([{ kind: "unset_parameter", ref }]);
  }, [commitCommands]);

  const setNodeDataModeIntent = useCallback((nodeId: string, mode: "read" | "fit" | "author") => {
    let block = Object.values(authoringDocument.dgp.empiricalBlocks).find((candidate) =>
      candidate.members.some((member) => member.nodeId === nodeId));
    const attachment = authoringDocument.data.attachments.find((item) => item.nodeId === nodeId);
    if (mode === "read" && !block && attachment) {
      const sibling = Object.values(authoringDocument.dgp.empiricalBlocks).find((candidate) =>
        candidate.datasetId === attachment.datasetId && candidate.sourceNodeId);
      block = sibling ? {
        ...sibling,
        members: [...sibling.members, { nodeId, column: attachment.column, attachmentId: attachment.id }]
      } : {
        id: `empirical:rows:${encodeURIComponent(attachment.datasetId)}:${encodeURIComponent(nodeId)}`,
        datasetId: attachment.datasetId,
        sourceFingerprint: null,
        members: [{ nodeId, column: attachment.column, attachmentId: attachment.id }],
        sampling: "independent_rows"
      };
    }
    const sourceRelationEdgeIds = authoringDocument.graph.edges
      .filter((edge) => edge.target === nodeId && (
        authoringDocument.dgp.edgeRealizations[edge.id]?.kind === "source_relation" ||
        Boolean(block?.sourceNodeId && edge.source === block.sourceNodeId)))
      .map((edge) => edge.id);
    if (mode === "read") {
      if (block) commitCommands([{ kind: "use_observed_rows", block, relationEdgeIds: sourceRelationEdgeIds }]);
      return;
    }
    if (mode === "author") {
      commitCommands([{ kind: "use_equation", nodeId, sourceRelationEdgeIds }]);
      return;
    }
    const command = equationFitCommandForNode(authoringDocument, document, nodeId);
    if (command) commitCommands([command]);
  }, [authoringDocument, commitCommands, document.simulation.nodes]);

  const fitDgpIntent = useCallback(() => {
    const nodeIds = Object.entries(authoringDocument.dgp.nodeSources).flatMap(([nodeId, source]) => {
      if (source.kind !== "empirical") return [];
      const hasEquationParent = authoringDocument.graph.edges.some((edge) =>
        edge.target === nodeId && authoringDocument.dgp.edgeRealizations[edge.id]?.kind === "equation");
      return hasEquationParent ? [nodeId] : [];
    });
    const commands = nodeIds.flatMap((nodeId) => {
      const command = equationFitCommandForNode(authoringDocument, document, nodeId);
      return command ? [command] : [];
    });
    if (commands.length > 0) commitCommands(commands);
  }, [authoringDocument, commitCommands, document]);
  return {
    updateImposedEffectIntent,
    imposeEffectIntent,
    clearImposedEffectIntent,
    fitParameterIntent,
    authorParameterIntent,
    unsetParameterIntent,
    setNodeDataModeIntent,
    fitDgpIntent
  };
}
