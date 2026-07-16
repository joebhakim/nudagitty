import { normalizeEdgeMechanism } from "../graph";
import type { DgpConstraint, FitSpec, GraphDocumentV3, ResolutionArtifactRef, ResolutionDiagnostic } from "./schemaV3";
import { artifactRefKey, parameterRefKey } from "./schemaV3";

export type ResolutionUnit =
  | { kind: "fit"; id: string; spec: FitSpec }
  | { kind: "constraint"; id: string; spec: DgpConstraint };

/** Structural schema validation. It reports intent defects without reading assets or estimating anything. */
export function validateDgpStructure(
  document: GraphDocumentV3,
  ownableKeys: Set<string>,
  parameterCounts: Map<string, number>,
  diagnostics: ResolutionDiagnostic[],
  invalidUnits: Set<string>
): void {
  const nodeIds = new Set(document.graph.nodes.map((node) => node.id));
  const edgeById = new Map(document.graph.edges.map((edge) => [edge.id, edge]));
  for (const [key, descriptor] of Object.entries(document.data.datasets)) {
    if (key !== descriptor.id) {
      diagnostics.push(error("invalid_attachment", `Dataset catalog key ${key} does not match ID ${descriptor.id}.`, {
        datasetId: descriptor.id
      }));
    }
  }
  const attachmentIds = new Set<string>();
  for (const attachment of document.data.attachments) {
    if (attachmentIds.has(attachment.id)) {
      diagnostics.push(error("invalid_attachment", `Attachment ID ${attachment.id} is repeated.`, { nodeId: attachment.nodeId }));
    }
    attachmentIds.add(attachment.id);
    if (!nodeIds.has(attachment.nodeId) || !document.data.datasets[attachment.datasetId]) {
      diagnostics.push(error("invalid_attachment", `Attachment ${attachment.id} names a missing node or dataset.`, {
        nodeId: attachment.nodeId,
        datasetId: attachment.datasetId
      }));
    }
  }
  for (const node of document.graph.nodes) {
    const source = document.dgp.nodeSources[node.id];
    if (!source) diagnostics.push(error("missing_equation", `Node ${node.id} has no generative source.`, { nodeId: node.id }));
    if ((source?.kind === "equation" || source?.kind === "copula") && !document.dgp.nodeEquations[node.id]) {
      diagnostics.push(error("missing_equation", `Node ${node.id} requires an equation or marginal template.`, { nodeId: node.id }));
    }
  }
  for (const nodeId of Object.keys(document.dgp.nodeSources)) {
    if (!nodeIds.has(nodeId)) diagnostics.push(error("invalid_block", `Source intent names missing node ${nodeId}.`, { nodeId }));
  }
  for (const [nodeId, equation] of Object.entries(document.dgp.nodeEquations)) {
    if (!nodeIds.has(nodeId) || equation.nodeId !== nodeId) {
      diagnostics.push(error("missing_equation", `Equation intent ${nodeId} does not match a graph node.`, { nodeId }));
    }
  }
  for (const edge of document.graph.edges) {
    if (edge.kind !== "directed") continue;
    const realization = document.dgp.edgeRealizations[edge.id];
    if (!realization) diagnostics.push(error("invalid_edge_realization", `Directed edge ${edge.id} has no realization intent.`, { edgeId: edge.id }));
    if (realization?.kind === "equation" && !realization.template.enabled) {
      diagnostics.push(error("invalid_edge_realization", `Native equation edge ${edge.id} must be enabled.`, { edgeId: edge.id }));
    }
    if (realization?.kind === "equation") {
      const kind = normalizeEdgeMechanism(realization.template).kind;
      if (kind === "table_lookup" || kind === "copula_draw") {
        diagnostics.push(error("invalid_edge_realization", `Native equation edge ${edge.id} cannot use legacy source mechanism ${kind}.`, { edgeId: edge.id }));
      }
    }
  }
  for (const [edgeId, realization] of Object.entries(document.dgp.edgeRealizations)) {
    if (!edgeById.has(edgeId) || realization.edgeId !== edgeId) {
      diagnostics.push(error("invalid_edge_realization", `Edge realization ${edgeId} does not match a graph edge.`, { edgeId }));
    }
  }
  const empiricalMembership = new Map<string, string>();
  const empiricalById = new Map<string, GraphDocumentV3["dgp"]["empiricalBlocks"][string]>();
  for (const [key, block] of Object.entries(document.dgp.empiricalBlocks)) {
    if (key !== block.id || empiricalById.has(block.id)) {
      diagnostics.push(error("invalid_block", `Empirical block key ${key} does not uniquely match ID ${block.id}.`, { blockId: block.id }));
    }
    empiricalById.set(block.id, block);
    if (!document.data.datasets[block.datasetId] || block.members.length === 0) {
      diagnostics.push(error("invalid_block", `Empirical block ${block.id} has no valid dataset or members.`, { blockId: block.id }));
    }
    if (block.sampling === "joint_rows" && block.members.length > 1) {
      const source = block.sourceNodeId ? document.graph.nodes.find((node) => node.id === block.sourceNodeId) : undefined;
      const linked = source && block.members.every((member) => document.graph.edges.some((edge) =>
        edge.kind === "directed" && edge.source === source.id && edge.target === member.nodeId));
      if (!source?.roles.latent || !linked) {
        diagnostics.push(error("invalid_block", `Joint empirical block ${block.id} requires a visible latent source and member arrows.`, { blockId: block.id }));
      }
    }
    for (const member of block.members) {
      const attachment = document.data.attachments.find((candidate) => candidate.id === member.attachmentId);
      if (!nodeIds.has(member.nodeId) || !attachment || attachment.nodeId !== member.nodeId ||
        attachment.datasetId !== block.datasetId || attachment.column !== member.column) {
        diagnostics.push(error("invalid_block", `Empirical member ${member.nodeId} does not match its attachment.`, {
          blockId: block.id,
          nodeId: member.nodeId
        }));
      }
      const existing = empiricalMembership.get(member.nodeId);
      if (existing && existing !== block.id) {
        diagnostics.push(error("invalid_block", `Node ${member.nodeId} belongs to multiple empirical blocks.`, { nodeId: member.nodeId }));
      }
      empiricalMembership.set(member.nodeId, block.id);
      const source = document.dgp.nodeSources[member.nodeId];
      if (source?.kind !== "empirical" || source.blockId !== block.id) {
        diagnostics.push(error("invalid_block", `Empirical member ${member.nodeId} does not select block ${block.id} as its source.`, {
          blockId: block.id,
          nodeId: member.nodeId
        }));
      }
    }
  }
  const copulaMembership = new Map<string, string>();
  const copulaById = new Map<string, GraphDocumentV3["dgp"]["copulaBlocks"][number]>();
  for (const block of document.dgp.copulaBlocks) {
    if (copulaById.has(block.id) || empiricalById.has(block.id)) {
      diagnostics.push(error("invalid_block", `Source block ID ${block.id} is not unique.`, { blockId: block.id }));
    }
    copulaById.set(block.id, block);
    if (block.nodes.length < 2 || block.nodes.some((nodeId) => !nodeIds.has(nodeId))) {
      diagnostics.push(error("invalid_block", `Copula block ${block.id} has invalid membership.`, { blockId: block.id }));
    }
    if (block.source && (!nodeIds.has(block.source) || block.nodes.some((nodeId) => !document.graph.edges.some((edge) =>
      edge.kind === "directed" && edge.source === block.source && edge.target === nodeId)))) {
      diagnostics.push(error("invalid_block", `Copula block ${block.id} has no complete visible source relation.`, { blockId: block.id }));
    }
    for (const nodeId of block.nodes) {
      const existing = copulaMembership.get(nodeId) ?? empiricalMembership.get(nodeId);
      if (existing && existing !== block.id) {
        diagnostics.push(error("invalid_block", `Node ${nodeId} belongs to multiple source blocks.`, { nodeId, blockId: block.id }));
      }
      copulaMembership.set(nodeId, block.id);
      const source = document.dgp.nodeSources[nodeId];
      if (source?.kind !== "copula" || source.blockId !== block.id) {
        diagnostics.push(error("invalid_block", `Copula member ${nodeId} does not select block ${block.id} as its source.`, {
          blockId: block.id,
          nodeId
        }));
      }
    }
    if (block.authority.kind === "authored") {
      const value = block.authority.value;
      if (value.id !== block.id || sortedUnique(value.nodes).join("|") !== sortedUnique(block.nodes).join("|") ||
        value.source !== block.source) {
        diagnostics.push(error("invalid_block", `Authored copula artifact ${block.id} does not match its structural intent.`, { blockId: block.id }));
      }
    }
  }
  for (const [edgeId, realization] of Object.entries(document.dgp.edgeRealizations)) {
    const edge = edgeById.get(edgeId);
    if (!edge || edge.kind !== "directed") continue;
    if (realization.kind === "source_relation") {
      const valid = realization.blockKind === "empirical"
        ? (() => {
          const block = empiricalById.get(realization.blockId);
          return Boolean(block && block.sourceNodeId === edge.source && block.members.some((member) => member.nodeId === edge.target));
        })()
        : (() => {
          const block = copulaById.get(realization.blockId);
          return Boolean(block && block.source === edge.source && block.nodes.includes(edge.target));
        })();
      if (!valid) {
        diagnostics.push(error("invalid_edge_realization", `Source relation ${edgeId} does not match block ${realization.blockId}.`, {
          edgeId,
          blockId: realization.blockId
        }));
      }
    } else if (realization.kind === "legacy_observed_term") {
      const attachment = document.data.attachments.find((candidate) => candidate.id === realization.attachmentId);
      if (!attachment || attachment.nodeId !== edge.target) {
        diagnostics.push(error("invalid_edge_realization", `Legacy observed term ${edgeId} does not attach to its target.`, { edgeId }));
      }
    }
  }
  for (const key of ownableKeys) {
    const count = parameterCounts.get(key) ?? 0;
    if (count === 0) diagnostics.push(error("missing_parameter_authority", `Ownable slot ${key} has no authority.`, { parameter: key }));
    if (count > 1) diagnostics.push(error("duplicate_authority", `Ownable slot ${key} has ${count} authorities.`, { parameter: key }));
  }
  for (const [key, count] of parameterCounts) {
    if (!ownableKeys.has(key)) diagnostics.push(error("invalid_parameter_ref", `Parameter ledger contains invalid slot ${key}.`, { parameter: key }));
    if (count > 1) diagnostics.push(error("duplicate_authority", `Parameter ledger repeats ${key}.`, { parameter: key }));
  }
  for (const parameter of document.dgp.parameters) {
    if (parameter.authority.kind === "authored" && !Number.isFinite(parameter.authority.value)) {
      diagnostics.push(error("unresolved_parameter", `Authored parameter ${parameterRefKey(parameter.ref)} is not finite.`, {
        parameter: parameterRefKey(parameter.ref)
      }));
    }
  }
  validateFits(document, nodeIds, edgeById, copulaById, diagnostics, invalidUnits);
  validateConstraints(document, nodeIds, edgeById, diagnostics, invalidUnits);
  for (const node of document.graph.nodes) {
    const source = document.dgp.nodeSources[node.id];
    if (source?.kind === "empirical" && empiricalMembership.get(node.id) !== source.blockId) {
      diagnostics.push(error("invalid_block", `Node ${node.id} selects empirical block ${source.blockId} without membership.`, {
        nodeId: node.id,
        blockId: source.blockId
      }));
    } else if (source?.kind === "copula" && copulaMembership.get(node.id) !== source.blockId) {
      diagnostics.push(error("invalid_block", `Node ${node.id} selects copula block ${source.blockId} without membership.`, {
        nodeId: node.id,
        blockId: source.blockId
      }));
    }
  }
}

/** Cross-check solver producers against the parameter and artifact authority ledgers. */
export function validateDgpAuthorities(
  document: GraphDocumentV3,
  units: Map<string, ResolutionUnit>,
  producerByParameter: Map<string, string>,
  producerByArtifact: Map<string, string>,
  diagnostics: ResolutionDiagnostic[],
  invalidUnits: Set<string>
): void {
  const intentByKey = new Map(document.dgp.parameters.map((parameter) => [parameterRefKey(parameter.ref), parameter]));
  for (const [key, unitId] of producerByParameter) {
    const unit = units.get(unitId);
    const authority = intentByKey.get(key)?.authority;
    const matches = unit?.kind === "fit"
      ? authority?.kind === "fitted" && authority.fitId === unitId
      : unit?.kind === "constraint"
        ? authority?.kind === "derived" && authority.constraintId === unitId
        : false;
    if (!matches) {
      diagnostics.push(error("ownership_conflict", `${unitId} produces ${key}, but the parameter ledger does not grant it authority.`, {
        parameter: key,
        unitId
      }));
      invalidUnits.add(unitId);
    }
  }
  for (const parameter of document.dgp.parameters) {
    const key = parameterRefKey(parameter.ref);
    if (parameter.authority.kind === "fitted") {
      const producer = units.get(parameter.authority.fitId);
      if (producer?.kind !== "fit" || producerByParameter.get(key) !== producer.id) {
        diagnostics.push(error("ownership_conflict", `${key} names fit ${parameter.authority.fitId}, which does not exclusively produce it.`, {
          parameter: key,
          unitId: parameter.authority.fitId
        }));
        invalidUnits.add(parameter.authority.fitId);
      }
    } else if (parameter.authority.kind === "derived") {
      const producer = units.get(parameter.authority.constraintId);
      if (producer?.kind !== "constraint" || producerByParameter.get(key) !== producer.id) {
        diagnostics.push(error("ownership_conflict", `${key} names constraint ${parameter.authority.constraintId}, which does not exclusively produce it.`, {
          parameter: key,
          unitId: parameter.authority.constraintId
        }));
        invalidUnits.add(parameter.authority.constraintId);
      }
    }
  }
  for (const block of document.dgp.copulaBlocks) {
    const artifactKey = artifactRefKey({ kind: "copula_block", blockId: block.id });
    if (block.authority.kind === "authored") {
      const producer = producerByArtifact.get(artifactKey);
      if (producer) {
        diagnostics.push(error("ownership_conflict", `Authored copula block ${block.id} also has producer ${producer}.`, {
          blockId: block.id,
          unitId: producer
        }));
        invalidUnits.add(producer);
      }
      continue;
    }
    const unit = units.get(block.authority.fitId);
    if (unit?.kind !== "fit" || producerByArtifact.get(artifactKey) !== block.authority.fitId ||
      artifactRefKey(unitArtifact(unit) ?? { kind: "copula_block", blockId: "" }) !== artifactKey) {
      diagnostics.push(error("ownership_conflict", `Copula block ${block.id} has no matching fit artifact.`, {
        blockId: block.id,
        unitId: block.authority.fitId
      }));
      invalidUnits.add(block.authority.fitId);
    }
  }
  for (const [artifactKey, unitId] of producerByArtifact) {
    const block = document.dgp.copulaBlocks.find((candidate) =>
      artifactRefKey({ kind: "copula_block", blockId: candidate.id }) === artifactKey);
    if (!block || block.authority.kind !== "fitted" || block.authority.fitId !== unitId) {
      diagnostics.push(error("ownership_conflict", `${unitId} produces ${artifactKey}, but no copula intent grants it authority.`, {
        unitId,
        ...(block ? { blockId: block.id } : {})
      }));
      invalidUnits.add(unitId);
    }
  }
}

function validateFits(
  document: GraphDocumentV3,
  nodeIds: Set<string>,
  edgeById: Map<string, GraphDocumentV3["graph"]["edges"][number]>,
  copulaById: Map<string, GraphDocumentV3["dgp"]["copulaBlocks"][number]>,
  diagnostics: ResolutionDiagnostic[],
  invalidUnits: Set<string>
): void {
  for (const fit of document.dgp.fits) {
    if (fit.kind === "legacy_frozen") {
      if (!copulaById.has(fit.artifact.blockId)) {
        diagnostics.push(error("invalid_block", `Frozen fit ${fit.id} names missing copula block ${fit.artifact.blockId}.`, {
          unitId: fit.id,
          blockId: fit.artifact.blockId
        }));
        invalidUnits.add(fit.id);
      }
      continue;
    }
    if (!document.data.datasets[fit.datasetId]) {
      diagnostics.push(error("invalid_attachment", `Fit ${fit.id} names missing dataset ${fit.datasetId}.`, {
        unitId: fit.id,
        datasetId: fit.datasetId
      }));
      invalidUnits.add(fit.id);
    }
    if (fit.kind === "copula") {
      const block = copulaById.get(fit.blockId);
      const memberNodes = fit.members.map((member) => member.nodeId);
      if (!block || sortedUnique(memberNodes).join("|") !== sortedUnique(block.nodes).join("|") ||
        new Set(memberNodes).size !== memberNodes.length || !Number.isInteger(fit.algorithm.pairwiseCap) || fit.algorithm.pairwiseCap < 1) {
        diagnostics.push(error("invalid_block", `Copula fit ${fit.id} does not exactly specify block ${fit.blockId}.`, {
          unitId: fit.id,
          blockId: fit.blockId
        }));
        invalidUnits.add(fit.id);
      }
      for (const member of fit.members) validateFitAttachment(document, fit.id, fit.datasetId, member, diagnostics, invalidUnits);
      continue;
    }
    if (!nodeIds.has(fit.nodeId) || !document.dgp.nodeEquations[fit.nodeId] || fit.outcome.nodeId !== fit.nodeId) {
      diagnostics.push(error("missing_equation", `Fit ${fit.id} has no matching outcome equation.`, { unitId: fit.id, nodeId: fit.nodeId }));
      invalidUnits.add(fit.id);
    }
    const outputKeys = fit.outputs.map(parameterRefKey);
    if (new Set(outputKeys).size !== outputKeys.length) {
      diagnostics.push(error("duplicate_producer", `Fit ${fit.id} repeats an output parameter.`, { unitId: fit.id }));
      invalidUnits.add(fit.id);
    }
    const predictorNodes = fit.predictors.map((predictor) => predictor.nodeId);
    if (new Set(predictorNodes).size !== predictorNodes.length) {
      diagnostics.push(error("invalid_attachment", `Fit ${fit.id} repeats a predictor attachment.`, { unitId: fit.id }));
      invalidUnits.add(fit.id);
    }
    for (const ref of fit.outputs) {
      const belongs = ref.kind === "edge_coefficient"
        ? document.graph.edges.some((edge) => edge.id === ref.edgeId && edge.target === fit.nodeId)
        : ref.nodeId === fit.nodeId;
      if (!belongs) {
        diagnostics.push(error("invalid_parameter_ref", `Fit ${fit.id} outputs a parameter outside node ${fit.nodeId}.`, {
          unitId: fit.id,
          parameter: parameterRefKey(ref)
        }));
        invalidUnits.add(fit.id);
      }
    }
    for (const predictor of fit.predictors) {
      for (const edgeId of predictor.edgeIds) {
        const edge = edgeById.get(edgeId);
        if (!edge || edge.kind !== "directed" || edge.source !== predictor.nodeId || edge.target !== fit.nodeId) {
          diagnostics.push(error("fit_parent_mismatch", `Fit ${fit.id} assigns edge ${edgeId} to the wrong predictor.`, {
            unitId: fit.id,
            edgeId
          }));
          invalidUnits.add(fit.id);
        }
      }
    }
    const recipeEdges = fit.predictors.flatMap((predictor) => predictor.edgeIds).sort();
    const structuralEdges = document.graph.edges.filter((edge) => edge.kind === "directed" && edge.target === fit.nodeId &&
      document.dgp.edgeRealizations[edge.id]?.kind === "equation").map((edge) => edge.id).sort();
    if (recipeEdges.join("|") !== structuralEdges.join("|")) {
      diagnostics.push(error("fit_parent_mismatch", `Fit ${fit.id} predictors no longer match the structural equation.`, {
        unitId: fit.id,
        nodeId: fit.nodeId
      }));
      invalidUnits.add(fit.id);
    }
    for (const ref of [fit.outcome, ...fit.predictors]) {
      validateFitAttachment(document, fit.id, fit.datasetId, ref, diagnostics, invalidUnits);
    }
  }
}

function validateConstraints(
  document: GraphDocumentV3,
  nodeIds: Set<string>,
  edgeById: Map<string, GraphDocumentV3["graph"]["edges"][number]>,
  diagnostics: ResolutionDiagnostic[],
  invalidUnits: Set<string>
): void {
  for (const constraint of document.dgp.constraints) {
    const outputKeys = constraint.outputs.map(parameterRefKey);
    const hasEffect = constraint.outputs.some((ref) => {
      if (ref.kind !== "edge_coefficient") return false;
      const edge = edgeById.get(ref.edgeId);
      return Boolean(edge && edge.kind === "directed" && edge.source === constraint.exposure && edge.target === constraint.outcome &&
        document.dgp.edgeRealizations[edge.id]?.kind === "equation");
    });
    const validOutputs = constraint.outputs.every((ref) => ref.kind === "edge_coefficient"
      ? (() => {
        const edge = edgeById.get(ref.edgeId);
        return Boolean(edge && edge.kind === "directed" && edge.source === constraint.exposure && edge.target === constraint.outcome &&
          document.dgp.edgeRealizations[edge.id]?.kind === "equation");
      })()
      : ref.kind === "gate_coefficient" && ref.nodeId === constraint.outcome && ref.sourceId === constraint.exposure);
    if (!nodeIds.has(constraint.exposure) || !nodeIds.has(constraint.outcome) || !hasEffect || !validOutputs ||
      new Set(outputKeys).size !== outputKeys.length || (constraint.datasetId && !document.data.datasets[constraint.datasetId])) {
      diagnostics.push(error("invalid_parameter_ref", `Constraint ${constraint.id} does not exclusively target its exposure-to-outcome slots.`, {
        unitId: constraint.id,
        nodeId: constraint.outcome
      }));
      invalidUnits.add(constraint.id);
    }
  }
}

function validateFitAttachment(
  document: GraphDocumentV3,
  fitId: string,
  datasetId: string,
  ref: { nodeId: string; attachmentId: string },
  diagnostics: ResolutionDiagnostic[],
  invalidUnits: Set<string>
): void {
  const attachment = document.data.attachments.find((candidate) => candidate.id === ref.attachmentId);
  if (!attachment || attachment.nodeId !== ref.nodeId || attachment.datasetId !== datasetId) {
    diagnostics.push(error("invalid_attachment", `Fit ${fitId} has an invalid attachment for ${ref.nodeId}.`, {
      unitId: fitId,
      nodeId: ref.nodeId,
      datasetId
    }));
    invalidUnits.add(fitId);
  }
}

function unitArtifact(unit: ResolutionUnit): ResolutionArtifactRef | null {
  if (unit.kind !== "fit") return null;
  if (unit.spec.kind === "copula") return { kind: "copula_block", blockId: unit.spec.blockId };
  return unit.spec.kind === "legacy_frozen" ? unit.spec.artifact : null;
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function error(
  code: ResolutionDiagnostic["code"],
  message: string,
  context: Omit<ResolutionDiagnostic, "code" | "message" | "severity"> = {}
): ResolutionDiagnostic {
  return { code, message, severity: "error", ...context };
}
