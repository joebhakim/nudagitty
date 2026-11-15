import type { DatasetAssetResolver } from "../data/assets";
import { documentDatasetAssets } from "../data/assets";
import { datasetFingerprint } from "../data/identity";
import {
  addEdge,
  createNode,
  defaultEdgeMechanism,
  defaultResponseNodeMechanism,
  deleteNode,
  edgeId,
  ensureUniqueNodeId,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  normalizeVariableModel,
  updateNode
} from "../graph/index";
import { enumerateOwnableParameterRefs, readTemplateParameter } from "../resolution/parameterSlots";
import type { ResolutionResult } from "../resolution/resolvedDgp";
import { resolveDgp } from "../resolution/resolveDgp";
import { responseLawFromDistribution } from "../simulation/response";
import type { CopulaBlock } from "../stats/copula/types";
import type { EdgeMechanism, NodeDistribution, NodeMechanism } from "../simulation/types";
import type { GraphModel } from "../graph/types";
import { normalizeAnalysisIntent, stripLegacyAnalysisRoles, validateAnalysisIntent } from "./analysisPlan";
import type { DistributionSource } from "./sources/distribution";
import { activateDistributionSource, deactivateDistributionSource } from "./sources/distribution";
import { addStatisticalRelation, materializeStatisticalModel, removeStatisticalRelation, statisticalRelations } from "./statisticalModel";
import type {
  ColumnAttachment,
  DatasetDescriptor,
  DgpConstraint,
  EmpiricalSourceBlock,
  EquationFitSpec,
  ModelDocument,
  ParameterAuthority,
  ParameterRef,
  ScenarioRunBinding,
  ScenarioValueSource,
  StatisticalModelIntent
} from "./types";
import { parameterRefKey } from "./types";

export type DgpAuthoringCommand =
  | { kind: "activate_distribution_source"; source: DistributionSource }
  | { kind: "deactivate_distribution_source"; sourceId: string }
  | { kind: "replace_graph"; graph: GraphModel }
  | { kind: "set_node_equation"; nodeId: string; template: NodeMechanism; authoredRefs?: ParameterRef[] }
  | { kind: "set_edge_equation"; edgeId: string; template: EdgeMechanism; authorCoefficient?: boolean }
  | { kind: "set_relation_semantics"; edgeId: string; statistical: boolean; causal: boolean }
  | { kind: "update_scenario"; scenario: ModelDocument["scenario"] }
  | { kind: "update_analysis"; analysis: ModelDocument["analysis"] }
  | { kind: "set_causal_model"; causal: ModelDocument["metadata"]["causal"] }
  | { kind: "set_statistical_model"; model: StatisticalModelIntent }
  | { kind: "set_scenario_value_source"; nodeId: string; source: ScenarioValueSource }
  | { kind: "bind_inference_run"; binding: ScenarioRunBinding }
  | { kind: "remove_inference_run"; runId: string }
  | { kind: "set_copula_block"; block: CopulaBlock | null }
  | { kind: "set_empirical_sampling"; datasetId: string; sampling: EmpiricalSourceBlock["sampling"] }
  | { kind: "attach_observed_data"; dataset: DatasetDescriptor; attachment: ColumnAttachment; rebind?: boolean }
  | { kind: "detach_observed_data"; attachmentId: string }
  | { kind: "use_observed_rows"; block: EmpiricalSourceBlock; relationEdgeIds?: string[] }
  | { kind: "use_equation"; nodeId: string; sourceRelationEdgeIds?: string[] }
  | { kind: "fit_parameters"; fit: EquationFitSpec }
  | { kind: "set_parameter"; ref: ParameterRef; value: number }
  | { kind: "unset_parameter"; ref: ParameterRef }
  | { kind: "impose_constraint"; constraint: DgpConstraint }
  | { kind: "update_imposed_effect"; constraintId: string; patch: ImposedEffectPatch }
  | { kind: "clear_constraint"; constraintId: string };

/** Intentionally excludes exposure, outcome, outputs, ownership, and dataset identity. */
export interface ImposedEffectPatch {
  target?: number;
  extensiveShare?: number | null;
}

export interface DgpCommandConflict {
  code: "invalid_command" | "ownership_conflict" | "asset_rebind_required";
  message: string;
  parameter?: string;
}

export type DgpCommandResult =
  | { ok: true; document: ModelDocument; resolution: ResolutionResult; changed: boolean }
  | { ok: false; document: ModelDocument; conflict: DgpCommandConflict };

/** In-place transaction helper: a paired-input change invalidates the whole affected joint fit. */
export function invalidateFitsUsingObservations(document: ModelDocument, nodeIds: Set<string>): void {
  const factors = document.dgp.statisticalModel?.factors ?? {};
  const removed = new Set<string>();
  document.scenario.runBindings = (document.scenario.runBindings ?? []).filter(binding => {
    const affected = binding.factorIds.some(id => {
      const factor = factors[id];
      return factor && [factor.nodeId, ...factor.conditionalOn].some(nodeId => nodeIds.has(nodeId));
    });
    if (affected) binding.factorIds.forEach(id => removed.add(id));
    return !affected;
  });
  for (const [nodeId, source] of Object.entries(document.scenario.valueSources ?? {})) {
    if (source.kind !== "fitted_model" || !removed.has(source.factorId)) continue;
    const attachment = document.data.attachments.find(a => a.nodeId === nodeId);
    document.scenario.valueSources![nodeId] = attachment
      ? { kind: "preserve_rows", attachmentId: attachment.id } : { kind: "unassigned" };
  }
}

/**
 * One authoring command is one scientific transaction and therefore one history entry. Internal resolver
 * iterations are contained inside this call. Ownership-invalid commands leave the document untouched.
 */
export function applyDgpCommand(
  input: ModelDocument,
  command: DgpAuthoringCommand,
  assets?: DatasetAssetResolver
): DgpCommandResult {
  const document = clone(input);
  const conflict = editIntent(document, command);
  if (conflict) return { ok: false, document: input, conflict };
  if (sameDocument(input, document)) {
    // "Fit" is also an explicit rebuild verb. A stale recipe may already own exactly these outputs, so its
    // intent can be byte-identical even though the user is asking to replace stale materialization.
    if (command.kind === "fit_parameters") {
      const resolution = resolveDgp(document, assets ?? documentDatasetAssets(document), input.materialization, { mode: "recompute" });
      document.materialization = resolution.materialization;
      const changed = JSON.stringify(document.materialization) !== JSON.stringify(input.materialization);
      if (changed) document.updatedAt = new Date().toISOString();
      return { ok: true, document: changed ? document : input, resolution, changed };
    }
    return { ok: true, document: input, resolution: resolveDgp(input, assets ?? documentDatasetAssets(input)), changed: false };
  }

  const mode = command.kind === "fit_parameters" || command.kind === "impose_constraint" ||
    command.kind === "update_imposed_effect" || (command.kind === "attach_observed_data" && !command.rebind)
    ? "recompute" as const
    : "validate" as const;
  const resolution = resolveDgp(document, assets ?? documentDatasetAssets(document), input.materialization, { mode });
  document.materialization = resolution.materialization;
  document.updatedAt = new Date().toISOString();
  return { ok: true, document, resolution, changed: true };
}

function editIntent(document: ModelDocument, command: DgpAuthoringCommand): DgpCommandConflict | null {
  switch (command.kind) {
    case "activate_distribution_source": {
      try { document.scenario = activateDistributionSource(document, command.source).scenario; return null; }
      catch (e) { return { code: "invalid_command", message: e instanceof Error ? e.message : String(e) }; }
    }
    case "deactivate_distribution_source": {
      document.scenario = deactivateDistributionSource(document, command.sourceId).scenario;
      return null;
    }
    case "replace_graph": {
      replaceGraphIntent(document, command.graph);
      return null;
    }
    case "set_node_equation": {
      if (!document.dgp.nodeEquations[command.nodeId]) {
        return { code: "invalid_command", message: `Node ${command.nodeId} has no equation intent.` };
      }
      document.dgp.nodeEquations[command.nodeId] = { nodeId: command.nodeId, template: normalizeNodeMechanism(command.template) };
      if (document.scenario.valueSources?.[command.nodeId]?.kind === "unassigned") {
        document.scenario.valueSources[command.nodeId] = { kind: "equation" };
      }
      reconcileParameterLedger(document);
      for (const ref of command.authoredRefs ?? []) {
        const authority = authorityFor(document, ref);
        if (authority?.kind === "derived") return ownershipConflict(ref, `constraint ${authority.constraintId}`);
        const value = readTemplateParameter(document.dgp, ref);
        if (value !== null) {
          removeRefsFromFits(document, [ref]);
          setAuthority(document, ref, { kind: "authored", value });
        }
      }
      return null;
    }
    case "set_edge_equation": {
      const current = document.dgp.edgeRealizations[command.edgeId];
      if (!current || (current.kind !== "equation" && current.kind !== "structural_only" && current.kind !== "legacy_noop")) {
        return { code: "invalid_command", message: `Edge ${command.edgeId} is not an authored equation edge.` };
      }
      document.dgp.edgeRealizations[command.edgeId] = {
        kind: "equation",
        edgeId: command.edgeId,
        template: normalizeEdgeMechanism(command.template)
      };
      reconcileParameterLedger(document);
      if (command.authorCoefficient) {
        const ref = { kind: "edge_coefficient" as const, edgeId: command.edgeId };
        const value = readTemplateParameter(document.dgp, ref);
        if (value !== null) {
          const authority = authorityFor(document, ref);
          if (authority?.kind === "derived") return ownershipConflict(ref, `constraint ${authority.constraintId}`);
          removeRefsFromFits(document, [ref]);
          setAuthority(document, ref, { kind: "authored", value });
        }
      }
      return null;
    }
    case "set_relation_semantics": {
      const edge = document.graph.edges.find((candidate) => candidate.id === command.edgeId);
      if (!edge || edge.kind !== "directed") {
        return { code: "invalid_command", message: `Directed relation ${command.edgeId} does not exist.` };
      }
      if (!command.statistical && !command.causal) {
        return { code: "invalid_command", message: "A relation must be statistical, causal, or both." };
      }
      const current = document.dgp.edgeRealizations[edge.id];
      const previousStatisticalModel = document.dgp.statisticalModel;
      if (command.statistical) {
        if (!current || current.kind === "structural_only" || current.kind === "legacy_noop") {
          document.dgp.edgeRealizations[edge.id] = {
            kind: "equation",
            edgeId: edge.id,
            template: defaultEdgeMechanism("linear")
          };
        }
        const model = document.dgp.statisticalModel;
        const targetFactor = Object.values(model?.factors ?? {}).find((factor) => factor.nodeId === edge.target);
        if (model && targetFactor?.form?.kind === "linear_response" && !statisticalRelations(model).some(r => r.edgeId === edge.id)) {
          installStatisticalModel(document, addStatisticalRelation(model, edge, document.graph.nodes.find(n => n.id === edge.source)), previousStatisticalModel);
        }
      } else {
        document.dgp.edgeRealizations[edge.id] = { kind: "structural_only", edgeId: edge.id };
        if (document.dgp.statisticalModel && statisticalRelations(document.dgp.statisticalModel).some(r => r.edgeId === edge.id)) {
          installStatisticalModel(document, removeStatisticalRelation(document.dgp.statisticalModel, edge.id), previousStatisticalModel);
        }
      }
      if (command.causal) {
        document.metadata.causal.edgeAssertions[edge.id] ??= {
          origin: "user_authored",
          support: "none",
          certainty: "asserted",
          sourceIds: [],
          note: "Causal interpretation chosen explicitly in the workbench."
        };
      } else {
        delete document.metadata.causal.edgeAssertions[edge.id];
      }
      document.metadata.causal.status = "partial";
      document.metadata.causal.completeFor = [];
      reconcileParameterLedger(document);
      return null;
    }
    case "update_scenario":
      document.scenario = clone(command.scenario);
      return null;
    case "update_analysis": {
      const diagnostics = validateAnalysisIntent(command.analysis, document.graph);
      if (diagnostics.length > 0) return { code: "invalid_command", message: diagnostics[0]!.message };
      document.analysis = normalizeAnalysisIntent(command.analysis, document.graph);
      return null;
    }
    case "set_causal_model": {
      const nodeIds = new Set(document.graph.nodes.map((node) => node.id));
      const edgeIds = new Set(document.graph.edges.map((edge) => edge.id));
      document.metadata.causal = {
        status: command.causal.status,
        completeFor: command.causal.completeFor
          .filter((scope) => scope.treatments.length > 0 && scope.outcomes.length > 0)
          .filter((scope) => [...scope.treatments, ...scope.outcomes].every((id) => nodeIds.has(id)))
          .map((scope) => ({ treatments: [...scope.treatments], outcomes: [...scope.outcomes] })),
        edgeAssertions: Object.fromEntries(Object.entries(command.causal.edgeAssertions)
          .filter(([edgeId]) => edgeIds.has(edgeId))
          .map(([edgeId, assertion]) => [edgeId, clone(assertion)]))
      };
      if (document.metadata.causal.status === "working_complete" && document.metadata.causal.completeFor.length === 0) {
        return { code: "invalid_command", message: "A working-complete causal graph must name at least one exposure/outcome question." };
      }
      return null;
    }
    case "set_statistical_model": {
      const nextModel = materializeStatisticalModel(command.model);
      if (document.analystNodeIds) document.analystNodeIds = [...new Set([...document.analystNodeIds, ...Object.values(nextModel.factors).flatMap(f => [f.nodeId, ...f.conditionalOn])])];
      const nodeIds = new Set(document.graph.nodes.map((node) => node.id));
      const edgeIds = new Set(document.graph.edges.map((edge) => edge.id));
      const factorIds = new Set(Object.keys(nextModel.factors));
      if (factorIds.size !== Object.keys(nextModel.factors).length) {
        return { code: "invalid_command", message: "Probability factor ids must be unique." };
      }
      for (const factor of Object.values(nextModel.factors)) {
        if (!nodeIds.has(factor.nodeId) || factor.relationIds.some((id) => !edgeIds.has(id))) {
          return { code: "invalid_command", message: `Factor ${factor.id} names a missing graph variable or relation.` };
        }
      }
      const statisticalParameterIds = new Set(nextModel.parameters.map((parameter) => parameter.id));
      for (const relation of statisticalRelations(nextModel)) {
        const edge = document.graph.edges.find((candidate) => candidate.id === relation.edgeId);
        const requiredCoefficients = relation.basis.kind === "indicator" ? relation.basis.levels.length : relation.basis.kind === "quadratic" ? 2 : 1;
        if (!edge || edge.source !== relation.sourceNodeId || edge.target !== relation.targetNodeId ||
            nextModel.factors[relation.factorId]?.nodeId !== relation.targetNodeId ||
            relation.coefficientParameterIds.length < requiredCoefficients ||
            relation.coefficientParameterIds.some((id) => !statisticalParameterIds.has(id))) {
          return { code: "invalid_command", message: `Statistical relation ${relation.edgeId} does not match its canvas edge or target factor.` };
        }
      }
      installStatisticalModel(document, nextModel);
      return null;
    }
    case "set_scenario_value_source": {
      if (command.source.kind === "distribution_source" || document.scenario.valueSources?.[command.nodeId]?.kind === "distribution_source") {
        return { code: "invalid_command", message: "Use Distribution sources to activate or restore every member of a joint source together." };
      }
      if (!document.graph.nodes.some((node) => node.id === command.nodeId)) {
        return { code: "invalid_command", message: `Variable ${command.nodeId} does not exist.` };
      }
      if ((command.source.kind === "statistical_model" || command.source.kind === "fitted_model") &&
          !document.dgp.statisticalModel?.factors[command.source.factorId]) {
        return { code: "invalid_command", message: `Factor ${command.source.factorId} does not exist.` };
      }
      document.scenario.valueSources = { ...(document.scenario.valueSources ?? {}), [command.nodeId]: clone(command.source) };
      return null;
    }
    case "bind_inference_run": {
      const existing = document.scenario.runBindings ?? [];
      const overlap = existing.find((binding) => binding.runId !== command.binding.runId &&
        binding.parameterIds.some((id) => command.binding.parameterIds.includes(id)));
      if (overlap) return { code: "ownership_conflict", message: `Run ${overlap.runId} already supplies an overlapping parameter.` };
      document.scenario.runBindings = [...existing.filter((binding) => binding.runId !== command.binding.runId), clone(command.binding)];
      return null;
    }
    case "remove_inference_run": {
      const removed = new Set((document.scenario.runBindings ?? [])
        .filter((binding) => binding.runId === command.runId).flatMap((binding) => binding.factorIds));
      document.scenario.runBindings = (document.scenario.runBindings ?? []).filter((binding) => binding.runId !== command.runId);
      document.scenario.valueSources = Object.fromEntries(Object.entries(document.scenario.valueSources ?? {})
        .filter(([, source]) => source.kind !== "fitted_model" || !removed.has(source.factorId)));
      return null;
    }
    case "set_copula_block": {
      const block = command.block;
      if (!block) {
        const sourceIds = new Set(document.dgp.copulaBlocks.flatMap((candidate) => candidate.source ? [candidate.source] : []));
        for (const candidate of document.dgp.copulaBlocks) {
          if (candidate.authority.kind === "fitted") {
            const fitId = candidate.authority.fitId;
            document.dgp.fits = document.dgp.fits.filter((fit) => fit.id !== fitId);
          }
          for (const nodeId of candidate.nodes) {
            if (document.dgp.nodeSources[nodeId]?.kind === "copula") document.dgp.nodeSources[nodeId] = { kind: "equation" };
          }
        }
        let graph = document.graph;
        for (const sourceId of sourceIds) graph = deleteNode(graph, sourceId);
        replaceGraphIntent(document, graph);
        document.dgp.copulaBlocks = [];
        reconcileParameterLedger(document);
        return null;
      }
      const previous = document.dgp.copulaBlocks.find((candidate) => candidate.id === block.id);
      if (block.nodes.length < 2 || block.nodes.some((nodeId) =>
        nodeId === block.source || !document.graph.nodes.some((node) => node.id === nodeId))) {
        return { code: "invalid_command", message: `Copula block ${block.id} needs at least two existing member nodes.` };
      }
      const overlap = document.dgp.copulaBlocks.find((candidate) => candidate.id !== block.id &&
        candidate.nodes.some((nodeId) => block.nodes.includes(nodeId)));
      if (overlap) {
        return { code: "ownership_conflict", message: `Copula block ${block.id} overlaps source block ${overlap.id}.` };
      }
      const empiricalMember = block.nodes.find((nodeId) => document.dgp.nodeSources[nodeId]?.kind === "empirical");
      if (empiricalMember) {
        const source = document.dgp.nodeSources[empiricalMember];
        return {
          code: "ownership_conflict",
          message: `Node ${empiricalMember} already belongs to empirical block ${source?.kind === "empirical" ? source.blockId : "unknown"}; switch it to an equation first.`
        };
      }
      if (previous?.authority.kind === "fitted") {
        const fitId = previous.authority.fitId;
        document.dgp.fits = document.dgp.fits.filter((fit) => fit.id !== fitId);
      }
      const previousMembers = new Set(previous?.nodes ?? []);
      const nextMembers = new Set(block.nodes);
      const sourceId = block.source ?? previous?.source ?? `joint:${block.id}`;
      let graph = document.graph;
      if (previous?.source && previous.source !== sourceId) graph = deleteNode(graph, previous.source);
      if (!graph.nodes.some((node) => node.id === sourceId)) {
        graph = addNodeAtCentroid(graph, sourceId, block.nodes, "shared hidden causes");
      } else {
        graph = updateNode(graph, sourceId, { roles: { ...graph.nodes.find((node) => node.id === sourceId)!.roles, latent: true } });
      }
      graph = {
        ...graph,
        edges: graph.edges.filter((edge) => !(edge.source === sourceId &&
          isSourceRelationFor(document, edge.id, "copula", block.id) && !nextMembers.has(edge.target)))
      };
      for (const nodeId of nextMembers) graph = addEdge(graph, sourceId, nodeId, "directed");
      replaceGraphIntent(document, graph);
      setSourceNodeEquation(document, sourceId, { kind: "constant", value: 0 });
      for (const nodeId of previousMembers) {
        if (!nextMembers.has(nodeId) && document.dgp.nodeSources[nodeId]?.kind === "copula") {
          document.dgp.nodeSources[nodeId] = { kind: "equation" };
        }
      }
      for (const nodeId of nextMembers) {
        document.dgp.nodeSources[nodeId] = { kind: "copula", blockId: block.id };
      }
      const artifact = clone({ ...block, source: sourceId, provenance: { kind: "authored" as const } });
      document.dgp.copulaBlocks = [
        ...document.dgp.copulaBlocks.filter((candidate) => candidate.id !== block.id),
        {
          id: block.id,
          nodes: [...block.nodes],
          source: sourceId,
          authority: { kind: "authored", value: artifact }
        }
      ];
      for (const nodeId of nextMembers) {
        const relationId = edgeId(sourceId, nodeId, "directed");
        document.dgp.edgeRealizations[relationId] = {
          kind: "source_relation",
          edgeId: relationId,
          blockKind: "copula",
          blockId: block.id
        };
      }
      reconcileParameterLedger(document);
      return null;
    }
    case "set_empirical_sampling": {
      const blocks = Object.values(document.dgp.empiricalBlocks).filter((block) => block.datasetId === command.datasetId);
      if (blocks.length === 0) {
        return { code: "invalid_command", message: `Dataset ${command.datasetId} has no active empirical source.` };
      }
      const asset = documentDatasetAssets(document).resolve(command.datasetId);
      if (!asset || asset.dataset.rows.length === 0) {
        return { code: "invalid_command", message: `Dataset ${command.datasetId} must be attached before its sampling mode can change.` };
      }
      const blockIds = new Set(blocks.map((block) => block.id));
      const members = [...new Map(blocks.flatMap((block) => block.members)
        .map((member) => [member.nodeId, member])).values()];
      const sourceIds = new Set(blocks.flatMap((block) => block.sourceNodeId ? [block.sourceNodeId] : []));
      for (const sourceId of sourceIds) {
        const externallyUsed = document.graph.edges.some((edge) => (edge.source === sourceId || edge.target === sourceId) &&
          !(edge.source === sourceId && sourceRelationBelongsTo(document, edge.id, "empirical", blockIds)));
        if (externallyUsed) {
          return { code: "invalid_command", message: `Empirical source node ${sourceId} has unrelated graph edges and cannot be rebuilt automatically.` };
        }
      }
      const retainedSource = command.sampling === "joint_rows" ? [...sourceIds][0] : undefined;
      let graph = document.graph;
      for (const sourceId of sourceIds) {
        if (sourceId !== retainedSource) graph = deleteNode(graph, sourceId);
      }
      if (retainedSource) {
        graph = {
          ...graph,
          edges: graph.edges.filter((edge) => !(edge.source === retainedSource &&
            sourceRelationBelongsTo(document, edge.id, "empirical", blockIds)))
        };
      }
      let sourceId = retainedSource;
      if (command.sampling === "joint_rows") {
        if (!sourceId) {
          sourceId = ensureUniqueNodeId(graph, `data:${command.datasetId}:rows`);
          graph = addNodeAtCentroid(graph, sourceId, members.map((member) => member.nodeId), `${asset.dataset.name} rows (resample)`);
        }
        for (const member of members) graph = addEdge(graph, sourceId, member.nodeId, "directed");
      }
      replaceGraphIntent(document, graph);
      const canonicalId = blocks[0]!.id;
      for (const block of blocks) delete document.dgp.empiricalBlocks[block.id];
      document.dgp.empiricalBlocks[canonicalId] = {
        id: canonicalId,
        datasetId: command.datasetId,
        sourceFingerprint: null,
        members: clone(members),
        sampling: command.sampling,
        ...(sourceId ? { sourceNodeId: sourceId } : {})
      };
      refreshEmpiricalBlockFingerprint(document, canonicalId);
      for (const member of members) document.dgp.nodeSources[member.nodeId] = { kind: "empirical", blockId: canonicalId };
      if (sourceId) {
        setSourceNodeEquation(document, sourceId, { kind: "uniform", min: 0, max: asset.dataset.rows.length });
        for (const member of members) {
          const relationId = edgeId(sourceId, member.nodeId, "directed");
          document.dgp.edgeRealizations[relationId] = {
            kind: "source_relation",
            edgeId: relationId,
            blockKind: "empirical",
            blockId: canonicalId
          };
        }
      }
      reconcileParameterLedger(document);
      return null;
    }
    case "attach_observed_data": {
      const current = document.data.datasets[command.dataset.id];
      const previousAttachment = document.data.attachments.find(item => item.nodeId === command.attachment.nodeId);
      if (current?.fingerprint && command.dataset.fingerprint && current.fingerprint !== command.dataset.fingerprint && !command.rebind) {
        return {
          code: "asset_rebind_required",
          message: `Dataset ${command.dataset.name} does not match the expected fingerprint; explicit rebinding is required.`
        };
      }
      document.data.datasets[command.dataset.id] = clone(command.dataset);
      document.data.attachments = [
        ...document.data.attachments.filter((item) => item.id !== command.attachment.id && item.nodeId !== command.attachment.nodeId),
        clone(command.attachment)
      ];
      if (current?.fingerprint !== command.dataset.fingerprint || JSON.stringify(previousAttachment) !== JSON.stringify(command.attachment)) invalidateFitsUsingObservations(document, new Set([
        command.attachment.nodeId,
        ...(current?.fingerprint !== command.dataset.fingerprint ? document.data.attachments.filter(a => a.datasetId === command.dataset.id).map(a => a.nodeId) : [])
      ]));
      return null;
    }
    case "detach_observed_data": {
      const removed = document.data.attachments.find(item => item.id === command.attachmentId);
      document.data.attachments = document.data.attachments.filter((item) => item.id !== command.attachmentId);
      if (removed) invalidateFitsUsingObservations(document, new Set([removed.nodeId]));
      return null;
    }
    case "use_observed_rows": {
      for (const member of command.block.members) {
        const copula = document.dgp.copulaBlocks.find((block) => block.nodes.includes(member.nodeId));
        if (copula) return { code: "ownership_conflict", message: `Node ${member.nodeId} already belongs to copula block ${copula.id}.` };
        removeNodeFromEmpiricalSource(document, member.nodeId);
      }
      document.dgp.empiricalBlocks[command.block.id] = clone(command.block);
      refreshEmpiricalBlockFingerprint(document, command.block.id);
      for (const member of command.block.members) document.dgp.nodeSources[member.nodeId] = { kind: "empirical", blockId: command.block.id };
      if (command.block.sourceNodeId) {
        for (const member of command.block.members) {
          const relationId = edgeId(command.block.sourceNodeId, member.nodeId, "directed");
          if (!document.graph.edges.some((edge) => edge.id === relationId)) {
            document.graph.edges.push({
              id: relationId,
              source: command.block.sourceNodeId,
              target: member.nodeId,
              kind: "directed"
            });
          }
          document.dgp.edgeRealizations[relationId] = {
            kind: "source_relation",
            edgeId: relationId,
            blockKind: "empirical",
            blockId: command.block.id
          };
        }
      }
      for (const edgeId of command.relationEdgeIds ?? []) {
        if (!document.graph.edges.some((edge) => edge.id === edgeId)) continue;
        document.dgp.edgeRealizations[edgeId] = {
          kind: "source_relation",
          edgeId,
          blockKind: "empirical",
          blockId: command.block.id
        };
      }
      return null;
    }
    case "use_equation":
      if (!document.dgp.nodeEquations[command.nodeId]) {
        return { code: "invalid_command", message: `Node ${command.nodeId} has no authored equation shape.` };
      }
      removeNodeFromEmpiricalSource(document, command.nodeId);
      document.dgp.nodeSources[command.nodeId] = { kind: "equation" };
      return null;
    case "fit_parameters": {
      for (const ref of command.fit.outputs) {
        const authority = authorityFor(document, ref);
        if (authority?.kind === "derived") return ownershipConflict(ref, `constraint ${authority.constraintId}`);
      }
      removeRefsFromFits(document, command.fit.outputs, command.fit.id);
      document.dgp.fits = [...document.dgp.fits.filter((fit) => fit.id !== command.fit.id), clone(command.fit)];
      for (const ref of command.fit.outputs) setAuthority(document, ref, { kind: "fitted", fitId: command.fit.id });
      removeNodeFromEmpiricalSource(document, command.fit.nodeId);
      document.dgp.nodeSources[command.fit.nodeId] = { kind: "equation" };
      return null;
    }
    case "set_parameter": {
      if (!Number.isFinite(command.value)) return { code: "invalid_command", message: "A manually authored parameter must be finite." };
      const authority = authorityFor(document, command.ref);
      if (!authority) return { code: "invalid_command", message: `Unknown parameter ${parameterRefKey(command.ref)}.` };
      if (authority.kind === "derived") return ownershipConflict(command.ref, `constraint ${authority.constraintId}`);
      removeRefsFromFits(document, [command.ref]);
      setAuthority(document, command.ref, { kind: "authored", value: command.value });
      return null;
    }
    case "unset_parameter": {
      const authority = authorityFor(document, command.ref);
      if (!authority) return { code: "invalid_command", message: `Unknown parameter ${parameterRefKey(command.ref)}.` };
      if (authority.kind === "derived") return ownershipConflict(command.ref, `constraint ${authority.constraintId}`);
      removeRefsFromFits(document, [command.ref]);
      setAuthority(document, command.ref, { kind: "unset" });
      return null;
    }
    case "impose_constraint": {
      for (const ref of command.constraint.outputs) {
        const authority = authorityFor(document, ref);
        if (authority?.kind === "fitted") return ownershipConflict(ref, `fit ${authority.fitId}`);
        if (authority?.kind === "derived" && authority.constraintId !== command.constraint.id) {
          return ownershipConflict(ref, `constraint ${authority.constraintId}`);
        }
      }
      document.dgp.constraints = [
        ...document.dgp.constraints.filter((constraint) => constraint.id !== command.constraint.id),
        clone(command.constraint)
      ];
      for (const ref of command.constraint.outputs) setAuthority(document, ref, { kind: "derived", constraintId: command.constraint.id });
      return null;
    }
    case "update_imposed_effect": {
      const index = document.dgp.constraints.findIndex((constraint) => constraint.id === command.constraintId);
      const current = document.dgp.constraints[index];
      if (!current || current.kind !== "imposed_effect") {
        return { code: "invalid_command", message: `Imposed-effect constraint ${command.constraintId} does not exist.` };
      }
      const target = command.patch.target ?? current.target;
      if (!Number.isFinite(target)) return { code: "invalid_command", message: "An imposed effect target must be finite." };
      const extensiveShare = command.patch.extensiveShare === undefined
        ? current.extensiveShare
        : command.patch.extensiveShare === null ? undefined : command.patch.extensiveShare;
      if (extensiveShare !== undefined && !Number.isFinite(extensiveShare)) {
        return { code: "invalid_command", message: "An extensive share must be finite." };
      }
      document.dgp.constraints[index] = {
        ...current,
        target,
        ...(extensiveShare === undefined ? {} : { extensiveShare })
      };
      if (extensiveShare === undefined) delete document.dgp.constraints[index]!.extensiveShare;
      return null;
    }
    case "clear_constraint": {
      const constraint = document.dgp.constraints.find((item) => item.id === command.constraintId);
      if (!constraint) return null;
      for (const ref of constraint.outputs) {
        const materialized = document.materialization.parameters.find((item) => parameterRefKey(item.ref) === parameterRefKey(ref));
        const value = materialized?.value ?? readTemplateParameter(document.dgp, ref);
        setAuthority(document, ref, value === null ? { kind: "unset" } : { kind: "authored", value });
      }
      document.dgp.constraints = document.dgp.constraints.filter((item) => item.id !== command.constraintId);
      return null;
    }
  }
}

function installStatisticalModel(
  document: ModelDocument,
  nextModel: StatisticalModelIntent,
  previousModel: StatisticalModelIntent | undefined = document.dgp.statisticalModel
): void {
  const changedBindings = new Set((document.scenario.runBindings ?? []).filter((binding) =>
    binding.factorIds.some((id) => JSON.stringify(previousModel?.factors[id] ?? null) !== JSON.stringify(nextModel.factors[id] ?? null)) ||
    binding.parameterIds.some((id) => JSON.stringify(previousModel?.parameters.find((item) => item.id === id) ?? null) !== JSON.stringify(nextModel.parameters.find((item) => item.id === id) ?? null))
  ).map((binding) => binding.id));
  document.dgp.statisticalModel = clone(nextModel);
  const available = new Set(Object.keys(nextModel.factors));
  document.scenario.runBindings = (document.scenario.runBindings ?? [])
    .filter((binding) => !changedBindings.has(binding.id) && binding.factorIds.every((factorId) => available.has(factorId)));
  document.scenario.valueSources = Object.fromEntries(Object.entries(document.scenario.valueSources ?? {})
    .flatMap(([nodeId, source]) => {
      if ((source.kind === "statistical_model" || source.kind === "fitted_model") && !available.has(source.factorId)) return [];
      if (source.kind === "fitted_model" && !(document.scenario.runBindings ?? []).some((binding) => binding.factorIds.includes(source.factorId))) {
        const attachment = document.data.attachments.find((candidate) => candidate.nodeId === nodeId);
        if (attachment) return [[nodeId, { kind: "preserve_rows" as const, attachmentId: attachment.id }]];
        if (document.graph.nodes.find(node => node.id === nodeId)?.roles.latent) return [[nodeId, { kind: "unassigned" as const }]];
        return [[nodeId, { kind: "statistical_model" as const, factorId: source.factorId }]];
      }
      return [[nodeId, source]];
    }));
}

function replaceGraphIntent(document: ModelDocument, graph: GraphModel): void {
  const previousStatisticalModel = document.dgp.statisticalModel;
  const previousNodes = new Set(document.graph.nodes.map((node) => node.id));
  const nextNodes = new Set(graph.nodes.map((node) => node.id));
  const previousEdges = new Set(document.graph.edges.map((edge) => edge.id));
  const nextEdges = new Set(graph.edges.map((edge) => edge.id));
  document.graph = stripLegacyAnalysisRoles(clone(graph));
  document.analysis = normalizeAnalysisIntent(document.analysis, document.graph);
  for (const node of graph.nodes) {
    document.scenario.nodeViews[node.id] = clone(node.variable.simulation);
    if (previousNodes.has(node.id)) continue;
    document.dgp.nodeSources[node.id] = { kind: "equation" };
    document.dgp.nodeEquations[node.id] = { nodeId: node.id, template: defaultResponseNodeMechanism(node) };
    // Adding a variable to a data-backed graph proposes structure, not a Normal(0, 1) generator.
    if (document.data.attachments.length > 0) {
      document.scenario.valueSources ??= {};
      document.scenario.valueSources[node.id] = { kind: "unassigned" };
    }
  }
  for (const source of Object.values(document.scenario.distributionSources ?? {})) {
    if (source.members.some(member => !nextNodes.has(member.nodeId))) document.scenario = deactivateDistributionSource(document, source.id).scenario;
  }
  for (const nodeId of previousNodes) {
    if (nextNodes.has(nodeId)) continue;
    delete document.scenario.nodeViews[nodeId];
    delete document.scenario.overrides[nodeId];
    delete document.scenario.selections[nodeId];
    delete document.scenario.valueSources?.[nodeId];
    delete document.dgp.nodeSources[nodeId];
    delete document.dgp.nodeEquations[nodeId];
    document.data.attachments = document.data.attachments.filter((item) => item.nodeId !== nodeId);
    document.dgp.parameters = document.dgp.parameters.filter((item) => !("nodeId" in item.ref && item.ref.nodeId === nodeId));
  }
  for (const edge of graph.edges) {
    if (previousEdges.has(edge.id)) continue;
    document.dgp.edgeRealizations[edge.id] = edge.kind === "directed"
      ? { kind: "equation", edgeId: edge.id, template: defaultEdgeMechanism("linear") }
      : { kind: "legacy_noop", edgeId: edge.id, reason: "non_directed" };
    document.metadata.causal.edgeAssertions[edge.id] = {
      origin: "user_authored",
      support: "none",
      certainty: "asserted",
      sourceIds: [],
      note: "Arrow added in the workbench; numerical parameter authority is tracked separately."
    };
  }
  for (const edgeId of previousEdges) {
    if (nextEdges.has(edgeId)) continue;
    delete document.dgp.edgeRealizations[edgeId];
    delete document.metadata.causal.edgeAssertions[edgeId];
    document.dgp.parameters = document.dgp.parameters.filter((item) =>
      item.ref.kind !== "edge_coefficient" || item.ref.edgeId !== edgeId);
  }
  if (document.dgp.statisticalModel) {
    let model = clone(document.dgp.statisticalModel);
    model.factors = Object.fromEntries(Object.entries(model.factors)
      .filter(([, factor]) => nextNodes.has(factor.nodeId)));
    const factorIds = new Set(Object.keys(model.factors));
    model.relations = Object.fromEntries(Object.entries(model.relations ?? {})
      .filter(([edgeId, relation]) => nextEdges.has(edgeId) && factorIds.has(relation.factorId) &&
        nextNodes.has(relation.sourceNodeId) && nextNodes.has(relation.targetNodeId)));
    for (const factor of Object.values(model.factors)) {
      if (factor.jointTerms) factor.jointTerms = factor.jointTerms.filter(term => term.sourceNodeIds.every(source =>
        nextNodes.has(source) && nextEdges.has(edgeId(source, factor.nodeId, "directed"))));
      if (factor.scaleRelations) factor.scaleRelations = factor.scaleRelations.filter(r => nextEdges.has(r.edgeId) && nextNodes.has(r.sourceNodeId));
    }
    // Every newly drawn dependency supplies a visible, unfitted contribution, regardless of entry point.
    for (const edge of graph.edges) if (edge.kind === "directed" && !previousEdges.has(edge.id) &&
      Object.values(model.factors).some(f => f.nodeId === edge.target && f.form?.kind === "linear_response")) {
      model = addStatisticalRelation(model, edge, graph.nodes.find(n => n.id === edge.source));
    }
    installStatisticalModel(document, materializeStatisticalModel(model), previousStatisticalModel);
  }
  if (previousNodes.size !== nextNodes.size || previousEdges.size !== nextEdges.size ||
      [...previousNodes].some((id) => !nextNodes.has(id)) || [...previousEdges].some((id) => !nextEdges.has(id))) {
    document.metadata.causal.status = "partial";
    document.metadata.causal.completeFor = [];
  }
  const unsetObservedEdges = new Set(graph.edges
    .filter((edge) => !previousEdges.has(edge.id) && document.data.attachments.some((attachment) => attachment.nodeId === edge.target))
    .map((edge) => edge.id));
  reconcileParameterLedger(document, unsetObservedEdges);
}

function addNodeAtCentroid(graph: GraphModel, id: string, memberIds: readonly string[], label: string): GraphModel {
  const positions = graph.nodes.filter((node) => memberIds.includes(node.id)).map((node) => node.position);
  const x = positions.length ? positions.reduce((sum, point) => sum + point.x, 0) / positions.length : 0;
  const y = positions.length ? positions.reduce((sum, point) => sum + point.y, 0) / positions.length - 100 : 0;
  const node = createNode(id, { x, y }, { latent: true });
  node.label = label;
  return { ...graph, nodes: [...graph.nodes, node] };
}

function setSourceNodeEquation(document: ModelDocument, nodeId: string, distribution: NodeDistribution): void {
  const node = document.graph.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return;
  const current = document.dgp.nodeEquations[nodeId]?.template ?? defaultResponseNodeMechanism(node);
  const response = responseLawFromDistribution(distribution, normalizeVariableModel(node.variable));
  document.dgp.nodeSources[nodeId] = { kind: "equation" };
  document.dgp.nodeEquations[nodeId] = {
    nodeId,
    template: normalizeNodeMechanism({
      ...current,
      distribution,
      response: response.law,
      intercept: response.intercept,
      noise: { kind: "constant", value: 0 }
    })
  };
  reconcileParameterLedger(document);
}

function isSourceRelationFor(
  document: ModelDocument,
  edgeIdToCheck: string,
  blockKind: "empirical" | "copula",
  blockId: string
): boolean {
  const realization = document.dgp.edgeRealizations[edgeIdToCheck];
  return realization?.kind === "source_relation" && realization.blockKind === blockKind && realization.blockId === blockId;
}

function sourceRelationBelongsTo(
  document: ModelDocument,
  edgeIdToCheck: string,
  blockKind: "empirical" | "copula",
  blockIds: ReadonlySet<string>
): boolean {
  const realization = document.dgp.edgeRealizations[edgeIdToCheck];
  return realization?.kind === "source_relation" && realization.blockKind === blockKind && blockIds.has(realization.blockId);
}

function authorityFor(document: ModelDocument, ref: ParameterRef): ParameterAuthority | undefined {
  return document.dgp.parameters.find((item) => parameterRefKey(item.ref) === parameterRefKey(ref))?.authority;
}

function setAuthority(document: ModelDocument, ref: ParameterRef, authority: ParameterAuthority): void {
  const key = parameterRefKey(ref);
  const index = document.dgp.parameters.findIndex((item) => parameterRefKey(item.ref) === key);
  if (index >= 0) document.dgp.parameters[index] = { ref: clone(ref), authority };
}

function removeRefsFromFits(document: ModelDocument, refs: readonly ParameterRef[], exceptFitId?: string): void {
  const keys = new Set(refs.map(parameterRefKey));
  document.dgp.fits = document.dgp.fits.flatMap((fit) => {
    if (fit.kind !== "equation" || fit.id === exceptFitId) return [fit];
    const outputs = fit.outputs.filter((ref) => !keys.has(parameterRefKey(ref)));
    return outputs.length > 0 ? [{ ...fit, outputs }] : [];
  });
}

function reconcileParameterLedger(document: ModelDocument, unsetNewEdges: ReadonlySet<string> = new Set()): void {
  const existing = new Map(document.dgp.parameters.map((parameter) => [parameterRefKey(parameter.ref), parameter]));
  document.dgp.parameters = enumerateOwnableParameterRefs(document.dgp).map((ref) => {
    const known = existing.get(parameterRefKey(ref));
    if (known) return known;
    if (ref.kind === "edge_coefficient" && unsetNewEdges.has(ref.edgeId)) return { ref, authority: { kind: "unset" as const } };
    const value = readTemplateParameter(document.dgp, ref);
    return { ref, authority: value === null ? { kind: "unset" as const } : { kind: "authored" as const, value } };
  });
}

function refreshEmpiricalBlockFingerprint(document: ModelDocument, blockId: string): void {
  const block = document.dgp.empiricalBlocks[blockId];
  if (!block) return;
  const dataset = documentDatasetAssets(document).resolve(block.datasetId)?.dataset;
  if (!dataset) return;
  const indices = block.members.map((member) => dataset.columns.indexOf(member.column));
  if (indices.some((index) => index < 0)) return;
  block.sourceFingerprint = datasetFingerprint({
    name: "__empirical_source__",
    source: "schema-v3 selected columns",
    columns: block.members.map((member) => member.column),
    rows: dataset.rows.map((row) => indices.map((index) => row[index] ?? Number.NaN)),
    covariates: []
  });
}

function removeNodeFromEmpiricalSource(document: ModelDocument, nodeId: string): void {
  const source = document.dgp.nodeSources[nodeId];
  if (source?.kind !== "empirical") return;
  const block = document.dgp.empiricalBlocks[source.blockId];
  if (!block) return;
  const removedEdgeIds = new Set<string>();
  for (const edge of document.graph.edges.filter((candidate) => candidate.target === nodeId)) {
    if (isSourceRelationFor(document, edge.id, "empirical", block.id)) {
      removedEdgeIds.add(edge.id);
      delete document.dgp.edgeRealizations[edge.id];
    }
  }
  if (removedEdgeIds.size > 0) {
    document.graph.edges = document.graph.edges.filter((edge) => !removedEdgeIds.has(edge.id));
    document.dgp.parameters = document.dgp.parameters.filter((parameter) =>
      parameter.ref.kind !== "edge_coefficient" || !removedEdgeIds.has(parameter.ref.edgeId));
  }
  block.members = block.members.filter((member) => member.nodeId !== nodeId);
  if (block.members.length === 0) delete document.dgp.empiricalBlocks[block.id];
  else refreshEmpiricalBlockFingerprint(document, block.id);
}

function ownershipConflict(ref: ParameterRef, owner: string): DgpCommandConflict {
  const parameter = parameterRefKey(ref);
  return { code: "ownership_conflict", parameter, message: `${parameter} is owned by ${owner}; clear that owner explicitly first.` };
}

function sameDocument(left: ModelDocument, right: ModelDocument): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
