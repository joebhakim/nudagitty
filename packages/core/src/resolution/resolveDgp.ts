import { assetMatchesDescriptor, documentDatasetAssets, type DatasetAssetResolver, type ResolvedDatasetAsset } from "../data/assets";
import { datasetFingerprint } from "../data/identity";
import { fitGaussianJoint } from "../fit/copula";
import { solveEquationFit } from "../fit/equationKernel";
import { cloneGraph, normalizeVariableModel } from "../graph/index";
import { buildImposedEffectContext } from "../imposedEffect/kernel";
import type {
  MaterializedArtifact,
  MaterializedParameter,
  ModelDocument,
  ParameterRef,
  ResolutionArtifactRef,
  ResolutionDiagnostic,
  ResolutionMaterialization,
  ResolutionStatus,
  ResolutionUnitMaterialization
} from "../model/types";
import { artifactRefKey, parameterRefKey } from "../model/types";
import type { CopulaBlock } from "../stats/copula/types";
import { constraintDependencySignature, fitDependencySignature, unitInputParameterRefs } from "./dependencies";
import { enumerateOwnableParameterRefs, materializeEquations, readTemplateParameter } from "./parameterSlots";
import type { ResolutionResult, ResolvedDgp, ResolvedEdgeRealization, ResolveDgpOptions } from "./resolvedDgp";
import { dependencySignature } from "./signature";
import { validateDgpAuthorities, validateDgpStructure, type ResolutionUnit } from "./validateDgp";

interface UnitState {
  status: ResolutionStatus;
  signature: string;
  diagnostics: ResolutionDiagnostic[];
}

interface UnitSolveResult {
  assignments: Map<string, number>;
  artifact?: { ref: ResolutionArtifactRef; value: CopulaBlock };
}

interface AssetState {
  descriptorExists: boolean;
  exact: ResolvedDatasetAsset | null;
  located: ResolvedDatasetAsset | null;
  mismatch: boolean;
}

const DEFAULT_MAX_ITERATIONS = 9;

/** Pure schema-v3 build step. Validation mode never estimates; authoring transactions opt into recompute. */
export function resolveDgp(
  document: ModelDocument,
  assets: DatasetAssetResolver = documentDatasetAssets(document),
  previous: ResolutionMaterialization | undefined = document.materialization,
  options: ResolveDgpOptions = {}
): ResolutionResult {
  const mode = options.mode ?? "validate";
  // Recompute is a scientific rebuild, not a warm-start hint. Previous values must not affect its result.
  const reusablePrevious = mode === "validate" ? previous : undefined;
  const maxIterations = Math.max(1, Math.floor(options.maxIterations ?? DEFAULT_MAX_ITERATIONS));
  const diagnostics: ResolutionDiagnostic[] = [];
  const invalidUnits = new Set<string>();
  const ownableRefs = enumerateOwnableParameterRefs(document.dgp);
  const ownableKeys = new Set(ownableRefs.map(parameterRefKey));
  const parameterCounts = new Map<string, number>();
  for (const parameter of document.dgp.parameters) {
    const key = parameterRefKey(parameter.ref);
    parameterCounts.set(key, (parameterCounts.get(key) ?? 0) + 1);
  }
  validateDgpStructure(document, ownableKeys, parameterCounts, diagnostics, invalidUnits);

  const units: ResolutionUnit[] = [
    ...document.dgp.fits.map((spec): ResolutionUnit => ({ kind: "fit", id: spec.id, spec })),
    ...document.dgp.constraints.map((spec): ResolutionUnit => ({ kind: "constraint", id: spec.id, spec }))
  ];
  const unitIdCounts = new Map<string, number>();
  for (const unit of units) unitIdCounts.set(unit.id, (unitIdCounts.get(unit.id) ?? 0) + 1);
  for (const [id, count] of unitIdCounts) {
    if (count < 2) continue;
    diagnostics.push(error("duplicate_producer", `Resolution unit ID ${id} is repeated ${count} times.`, { unitId: id }));
    invalidUnits.add(id);
  }
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const producerByParameter = new Map<string, string>();
  const producerByArtifact = new Map<string, string>();
  for (const unit of units) {
    for (const ref of unitOutputs(unit)) {
      const key = parameterRefKey(ref);
      const existing = producerByParameter.get(key);
      if (existing && existing !== unit.id) {
        diagnostics.push(error("duplicate_producer", `Both ${existing} and ${unit.id} produce ${key}.`, {
          unitId: unit.id,
          parameter: key
        }));
        invalidUnits.add(existing);
        invalidUnits.add(unit.id);
      } else producerByParameter.set(key, unit.id);
    }
    const artifact = unitArtifact(unit);
    if (artifact) {
      const key = artifactRefKey(artifact);
      const existing = producerByArtifact.get(key);
      if (existing && existing !== unit.id) {
        diagnostics.push(error("duplicate_producer", `Both ${existing} and ${unit.id} produce ${key}.`, { unitId: unit.id }));
        invalidUnits.add(existing);
        invalidUnits.add(unit.id);
      } else producerByArtifact.set(key, unit.id);
    }
  }
  validateDgpAuthorities(document, unitById, producerByParameter, producerByArtifact, diagnostics, invalidUnits);

  const assetStates = new Map<string, AssetState>();
  for (const descriptor of Object.values(document.data.datasets)) {
    const located = assets.resolve(descriptor.id);
    const exact = located && assetMatchesDescriptor(located, descriptor) ? located : null;
    assetStates.set(descriptor.id, {
      descriptorExists: true,
      exact,
      located,
      mismatch: Boolean(located && !exact)
    });
  }

  const working = new Map<string, number>();
  const validParameterKeys = new Set<string>();
  for (const parameter of document.dgp.parameters) {
    if (parameter.authority.kind === "authored" && Number.isFinite(parameter.authority.value)) {
      const key = parameterRefKey(parameter.ref);
      working.set(key, parameter.authority.value);
      validParameterKeys.add(key);
    }
  }
  const previousParameterByKey = new Map((reusablePrevious?.parameters ?? []).map((parameter) => [parameterRefKey(parameter.ref), parameter]));
  for (const parameter of reusablePrevious?.parameters ?? []) {
    if (Number.isFinite(parameter.value)) working.set(parameterRefKey(parameter.ref), parameter.value);
  }
  const workingArtifacts = new Map<string, CopulaBlock>();
  const previousArtifactByKey = new Map((reusablePrevious?.artifacts ?? []).map((artifact) => [artifactRefKey(artifact.ref), artifact]));
  for (const artifact of reusablePrevious?.artifacts ?? []) workingArtifacts.set(artifactRefKey(artifact.ref), deepClone(artifact.value));

  const unitStates = new Map<string, UnitState>();
  const dependencies = new Map<string, Set<string>>();
  for (const unit of units) {
    const refs = unit.kind === "fit"
      ? unit.spec.kind === "equation"
        ? unitInputParameterRefs(document, unit.spec.nodeId, unitOutputs(unit))
        : []
      : unitInputParameterRefs(document, unit.spec.outcome, unitOutputs(unit));
    const deps = new Set<string>();
    for (const ref of refs) {
      const producer = producerByParameter.get(parameterRefKey(ref));
      if (producer && producer !== unit.id) deps.add(producer);
    }
    dependencies.set(unit.id, deps);
  }
  const components = dependencyComponents(units.map((unit) => unit.id), dependencies);
  const orderedComponents = orderComponents(components, dependencies);

  for (const component of orderedComponents) {
    const componentUnits = component.map((id) => unitById.get(id)!).filter(Boolean);
    const signatures = new Map(componentUnits.map((unit) => [unit.id, unitSignature(document, unit, working)]));
    const reusable = componentUnits.map((unit) => reusableUnit(
      unit,
      signatures.get(unit.id)!,
      reusablePrevious,
      previousParameterByKey,
      previousArtifactByKey,
      assetStateForUnit(unit, assetStates)
    ));
    if (reusable.every((candidate) => candidate.reusable) && !componentUnits.some((unit) => invalidUnits.has(unit.id))) {
      componentUnits.forEach((unit, index) => {
        const candidate = reusable[index]!;
        unitStates.set(unit.id, { status: candidate.status, signature: signatures.get(unit.id)!, diagnostics: candidate.diagnostics });
        for (const ref of unitOutputs(unit)) validParameterKeys.add(parameterRefKey(ref));
      });
      continue;
    }

    if (mode === "validate" || componentUnits.some((unit) => invalidUnits.has(unit.id))) {
      componentUnits.forEach((unit, index) => {
        const candidate = reusable[index]!;
        const state = candidate.reusable
          ? { status: candidate.status, signature: signatures.get(unit.id)!, diagnostics: candidate.diagnostics }
          : unusableState(unit, signatures.get(unit.id)!, candidate.status, candidate.diagnostics, invalidUnits.has(unit.id));
        unitStates.set(unit.id, state);
      });
      continue;
    }

    if (componentUnits.length > 1 || dependencies.get(componentUnits[0]!.id)?.has(componentUnits[0]!.id)) {
      if (!isKnownFitConstraintComponent(componentUnits, dependencies)) {
        for (const unit of componentUnits) {
          const diagnostic = error("unknown_dependency_cycle", `Resolution dependency cycle contains ${component.join(", ")}.`, { unitId: unit.id });
          unitStates.set(unit.id, { status: "failed", signature: signatures.get(unit.id)!, diagnostics: [diagnostic] });
        }
        continue;
      }
      seedComponentOutputs(document, componentUnits, working);
      let converged = false;
      let failure: ResolutionDiagnostic | null = null;
      for (let iteration = 0; iteration < maxIterations; iteration += 1) {
        const before = new Map(componentUnits.flatMap((unit) =>
          unitOutputs(unit).map((ref) => [parameterRefKey(ref), working.get(parameterRefKey(ref))] as const)));
        for (const unit of [...componentUnits].sort((left, right) => left.kind === right.kind ? left.id.localeCompare(right.id) : left.kind === "fit" ? -1 : 1)) {
          const solved = solveUnit(document, unit, working, assetStates);
          if (!solved.ok) {
            failure = solved.diagnostic;
            break;
          }
          applySolved(solved.value, working, workingArtifacts);
        }
        if (failure) break;
        converged = componentUnits.every((unit) => unitOutputs(unit).every((ref) => {
          const key = parameterRefKey(ref);
          return nearlyEqual(before.get(key), working.get(key));
        }));
        if (converged) break;
      }
      if (!converged || failure) {
        for (const unit of componentUnits) {
          const diagnostic = failure ?? error("convergence_failed", `Resolution did not converge within ${maxIterations} iterations.`, { unitId: unit.id });
          unitStates.set(unit.id, { status: "failed", signature: unitSignature(document, unit, working), diagnostics: [diagnostic] });
        }
      } else {
        for (const unit of componentUnits) {
          const signature = unitSignature(document, unit, working);
          unitStates.set(unit.id, { status: "current", signature, diagnostics: [] });
          for (const ref of unitOutputs(unit)) validParameterKeys.add(parameterRefKey(ref));
        }
      }
      continue;
    }

    const unit = componentUnits[0]!;
    const solved = solveUnit(document, unit, working, assetStates);
    if (!solved.ok) {
      unitStates.set(unit.id, { status: "failed", signature: signatures.get(unit.id)!, diagnostics: [solved.diagnostic] });
      continue;
    }
    applySolved(solved.value, working, workingArtifacts);
    const signature = unitSignature(document, unit, working);
    unitStates.set(unit.id, { status: "current", signature, diagnostics: [] });
    for (const ref of unitOutputs(unit)) validParameterKeys.add(parameterRefKey(ref));
  }

  for (const unit of units) {
    if (!unitStates.has(unit.id)) {
      unitStates.set(unit.id, {
        status: "unresolved",
        signature: unitSignature(document, unit, working),
        diagnostics: [error("missing_materialization", `Resolution unit ${unit.id} has no result.`, { unitId: unit.id })]
      });
    }
    diagnostics.push(...unitStates.get(unit.id)!.diagnostics);
  }

  for (const ref of ownableRefs) {
    if (!parameterRequiredForExecution(document, ref)) continue;
    const key = parameterRefKey(ref);
    if (!validParameterKeys.has(key) || !Number.isFinite(working.get(key))) {
      diagnostics.push(error("unresolved_parameter", `Required parameter ${key} has no current executable value.`, {
        parameter: key,
        ...(ref.kind === "edge_coefficient" ? { edgeId: ref.edgeId } : { nodeId: ref.nodeId })
      }));
    }
  }

  const equations = materializeEquations(document.dgp, working);
  const resolvedSources = resolveSources(document, assetStates, workingArtifacts, unitStates, diagnostics);
  validateExecutableObservedTerms(document, assetStates, diagnostics);
  const materialization = buildMaterialization(document, reusablePrevious, working, workingArtifacts, unitStates);
  const blocking = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (blocking.length > 0 || !resolvedSources.ok) {
    return { execution: { ok: false, diagnostics: blocking }, materialization, diagnostics };
  }

  const edgeRealizations: Record<string, ResolvedEdgeRealization> = {};
  for (const [edgeId, realization] of Object.entries(document.dgp.edgeRealizations)) {
    if (realization.kind === "equation") {
      edgeRealizations[edgeId] = { kind: "equation", edgeId, mechanism: equations.edges[edgeId]! };
    } else if (realization.kind === "source_relation") {
      edgeRealizations[edgeId] = { ...realization };
    } else if (realization.kind === "structural_only") {
      edgeRealizations[edgeId] = { kind: "structural_only", edgeId };
    } else if (realization.kind === "legacy_noop") {
      edgeRealizations[edgeId] = { kind: "legacy_noop", edgeId };
    } else {
      const attachment = document.data.attachments.find((candidate) => candidate.id === realization.attachmentId)!;
      const asset = assetStates.get(attachment.datasetId)!.exact!;
      edgeRealizations[edgeId] = {
        kind: "legacy_observed_term",
        edgeId,
        datasetId: attachment.datasetId,
        column: attachment.column,
        dataColumn: asset.dataset.columns.indexOf(attachment.column)
      };
    }
  }
  const executionDatasetIds = new Set([
    ...Object.values(document.dgp.empiricalBlocks).map((block) => block.datasetId),
    ...Object.values(document.dgp.edgeRealizations).flatMap((realization) => {
      if (realization.kind !== "legacy_observed_term") return [];
      const attachment = document.data.attachments.find((candidate) => candidate.id === realization.attachmentId);
      return attachment ? [attachment.datasetId] : [];
    })
  ]);
  const datasets = Object.fromEntries([...assetStates.entries()].flatMap(([id, state]) =>
    executionDatasetIds.has(id) && state.exact ? [[id, deepClone(state.exact.dataset)] as const] : []));
  const fingerprint = dependencySignature({
    graph: document.graph,
    nodeSources: document.dgp.nodeSources,
    nodes: equations.nodes,
    edges: edgeRealizations,
    empirical: Object.values(resolvedSources.empiricalBlocks).map((block) => [block.id, block.sourceFingerprint]),
    copula: resolvedSources.copulaBlocks,
    datasets: Object.fromEntries([...executionDatasetIds].sort().map((id) => [id, assetStates.get(id)?.exact?.fingerprint ?? null]))
  });
  const dgp: ResolvedDgp = {
    graph: cloneGraph(document.graph),
    nodeSources: deepClone(document.dgp.nodeSources),
    nodeMechanisms: equations.nodes,
    edgeRealizations,
    empiricalBlocks: resolvedSources.empiricalBlocks,
    copulaBlocks: resolvedSources.copulaBlocks,
    datasets,
    fingerprint
  };
  return { execution: { ok: true, dgp }, materialization, diagnostics };
}

function reusableUnit(
  unit: ResolutionUnit,
  signature: string,
  previous: ResolutionMaterialization | undefined,
  parameters: Map<string, MaterializedParameter>,
  artifacts: Map<string, MaterializedArtifact>,
  asset: AssetState | null
): { reusable: boolean; status: ResolutionStatus; diagnostics: ResolutionDiagnostic[] } {
  const previousUnit = unit.kind === "fit" ? previous?.fits[unit.id] : previous?.constraints[unit.id];
  if (!previousUnit) return { reusable: false, status: "unresolved", diagnostics: [] };
  if (asset?.mismatch) {
    const datasetId = unitDatasetId(unit);
    return {
      reusable: false,
      status: "stale",
      diagnostics: [error("asset_fingerprint_mismatch", `Dataset ${datasetId ?? "input"} does not match the saved result for ${unit.id}.`, {
        unitId: unit.id,
        ...(datasetId ? { datasetId } : {})
      })]
    };
  }
  if (previousUnit.dependencySignature !== signature) return { reusable: false, status: "stale", diagnostics: [] };
  if (previousUnit.status === "stale" || previousUnit.status === "unresolved" || previousUnit.status === "failed") {
    return { reusable: false, status: previousUnit.status, diagnostics: previousUnit.diagnostics ?? [] };
  }
  const missingOutput = unitOutputs(unit).some((ref) => {
    const value = parameters.get(parameterRefKey(ref));
    return !value || value.dependencySignature !== signature || !Number.isFinite(value.value);
  });
  const artifact = unitArtifact(unit);
  const missingArtifact = artifact ? artifacts.get(artifactRefKey(artifact))?.dependencySignature !== signature : false;
  if (missingOutput || missingArtifact) return { reusable: false, status: "unresolved", diagnostics: [] };
  const detached = (unit.kind === "fit" && unit.spec.kind === "legacy_frozen") || Boolean(asset && !asset.exact);
  const status: ResolutionStatus = detached ? "detached" : "current";
  return {
    reusable: true,
    status,
    diagnostics: detached ? [warning("missing_asset", unit.kind === "fit" && unit.spec.kind === "legacy_frozen"
      ? unit.spec.reason
      : `Saved result ${unit.id} is executable, but its source asset is unavailable.`, { unitId: unit.id })] : []
  };
}

function unusableState(
  unit: ResolutionUnit,
  signature: string,
  status: ResolutionStatus,
  existing: ResolutionDiagnostic[],
  invalid: boolean
): UnitState {
  const resolvedStatus: ResolutionStatus = invalid ? "failed" : status;
  const diagnostic = existing[0] ?? error(
    resolvedStatus === "stale" ? "stale_materialization" : resolvedStatus === "failed" ? "unsupported_fit" : "missing_materialization",
    invalid
      ? `Resolution unit ${unit.id} is invalid.`
      : resolvedStatus === "stale"
        ? `Saved result ${unit.id} does not match its current dependencies.`
        : `Resolution unit ${unit.id} has no current materialization.`,
    { unitId: unit.id }
  );
  return { status: resolvedStatus, signature, diagnostics: [diagnostic] };
}

function solveUnit(
  document: ModelDocument,
  unit: ResolutionUnit,
  working: ReadonlyMap<string, number>,
  assets: Map<string, AssetState>
): { ok: true; value: UnitSolveResult } | { ok: false; diagnostic: ResolutionDiagnostic } {
  if (unit.kind === "fit") {
    const fit = unit.spec;
    if (fit.kind === "legacy_frozen") {
      return { ok: false, diagnostic: error("unsupported_fit", fit.reason, { unitId: fit.id }) };
    }
    const asset = assets.get(fit.datasetId)?.exact;
    if (!asset) return { ok: false, diagnostic: assetDiagnostic(fit.id, fit.datasetId, assets.get(fit.datasetId)) };
    if (fit.kind === "copula") {
      const columns: Record<string, number[]> = {};
      for (const member of fit.members) {
        const attachment = document.data.attachments.find((candidate) => candidate.id === member.attachmentId);
        const column = attachment ? asset.dataset.columns.indexOf(attachment.column) : -1;
        if (!attachment || attachment.nodeId !== member.nodeId || column < 0) {
          return { ok: false, diagnostic: error("missing_column", `Copula fit ${fit.id} cannot resolve ${member.nodeId}.`, { unitId: fit.id }) };
        }
        columns[member.nodeId] = asset.dataset.rows.map((row) => row[column] ?? 0);
      }
      const intent = document.dgp.copulaBlocks.find((block) => block.id === fit.blockId);
      if (!intent) return { ok: false, diagnostic: error("invalid_block", `Copula fit ${fit.id} has no block intent.`, { unitId: fit.id }) };
      const solved = fitGaussianJoint(
        fit.blockId,
        fit.members.map((member) => member.nodeId),
        columns,
        intent.source,
        fit.algorithm.pairwiseCap
      );
      const value: CopulaBlock = {
        ...solved.block,
        provenance: { kind: "fitted", dataset: document.data.datasets[fit.datasetId]?.name ?? fit.datasetId }
      };
      return {
        ok: true,
        value: { assignments: new Map(), artifact: { ref: { kind: "copula_block", blockId: fit.blockId }, value } }
      };
    }
    const attachmentById = new Map(document.data.attachments.map((attachment) => [attachment.id, attachment]));
    const outcomeAttachment = attachmentById.get(fit.outcome.attachmentId);
    const outcomeColumn = outcomeAttachment ? asset.dataset.columns.indexOf(outcomeAttachment.column) : -1;
    if (!outcomeAttachment || outcomeColumn < 0) {
      return { ok: false, diagnostic: error("missing_column", `Fit ${fit.id} cannot resolve its outcome column.`, { unitId: fit.id }) };
    }
    const equations = materializeEquations(document.dgp, working);
    const predictors = fit.predictors.map((predictor) => {
      const attachment = attachmentById.get(predictor.attachmentId);
      const column = attachment ? asset.dataset.columns.indexOf(attachment.column) : -1;
      return {
        nodeId: predictor.nodeId,
        column,
        edges: predictor.edgeIds.flatMap((edgeId) => {
          const mechanism = equations.edges[edgeId];
          return mechanism ? [{ edgeId, mechanism }] : [];
        })
      };
    });
    if (predictors.some((predictor) => predictor.column < 0)) {
      return { ok: false, diagnostic: error("missing_column", `Fit ${fit.id} cannot resolve a predictor column.`, { unitId: fit.id }) };
    }
    const solved = solveEquationFit({
      nodeId: fit.nodeId,
      family: fit.family,
      rows: asset.dataset.rows,
      outcomeColumn,
      mechanism: equations.nodes[fit.nodeId]!,
      predictors,
      interactionColumns: Object.fromEntries(predictors.map((predictor) => [predictor.nodeId, predictor.column])),
      outputs: fit.outputs
    });
    return solved.ok
      ? { ok: true, value: { assignments: solved.assignments } }
      : { ok: false, diagnostic: error("unsupported_fit", solved.diagnostic, { unitId: fit.id, nodeId: fit.nodeId }) };
  }

  const constraint = unit.spec;
  const equations = materializeEquations(document.dgp, working);
  const outcomeNode = document.graph.nodes.find((node) => node.id === constraint.outcome);
  const effectRef = constraint.outputs.find((ref) => ref.kind === "edge_coefficient");
  const effectEdge = effectRef?.kind === "edge_coefficient"
    ? document.graph.edges.find((edge) => edge.id === effectRef.edgeId)
    : undefined;
  if (!outcomeNode || !effectEdge) {
    return { ok: false, diagnostic: error("unresolved_parameter", `Constraint ${constraint.id} has no effect edge.`, { unitId: constraint.id }) };
  }
  const observations = constraint.datasetId
    ? observationsForDataset(document, constraint.datasetId, assets.get(constraint.datasetId)?.exact)
    : [];
  if (constraint.datasetId && !assets.get(constraint.datasetId)?.exact) {
    return { ok: false, diagnostic: assetDiagnostic(constraint.id, constraint.datasetId, assets.get(constraint.datasetId)) };
  }
  const valueType = normalizeVariableModel(outcomeNode.variable).valueType;
  const result = buildImposedEffectContext({
    family: valueType === "semicontinuous" ? "two_part" : valueType === "positive" ? "log" : "additive",
    exposure: constraint.exposure,
    outcome: constraint.outcome,
    edgeId: effectEdge.id,
    target: constraint.target,
    mechanism: equations.nodes[constraint.outcome]!,
    parents: document.graph.edges.filter((edge) => edge.kind === "directed" && edge.target === constraint.outcome &&
      document.dgp.edgeRealizations[edge.id]?.kind === "equation").flatMap((edge) => {
        const mechanism = equations.edges[edge.id];
        return mechanism ? [{ sourceId: edge.source, mechanism }] : [];
      }),
    observations
  });
  if (!result.ok) return { ok: false, diagnostic: error("unsupported_fit", result.diagnostic, { unitId: constraint.id }) };
  const solution = result.context.solve(constraint.extensiveShare ?? 0);
  const assignments = new Map<string, number>();
  for (const ref of constraint.outputs) {
    if (ref.kind === "edge_coefficient") assignments.set(parameterRefKey(ref), solution.delta);
    else if (ref.kind === "gate_coefficient") assignments.set(parameterRefKey(ref), solution.gamma);
  }
  if (assignments.size !== constraint.outputs.length) {
    return { ok: false, diagnostic: error("unsupported_fit", `Constraint ${constraint.id} has unsupported output slots.`, { unitId: constraint.id }) };
  }
  return { ok: true, value: { assignments } };
}

function observationsForDataset(
  document: ModelDocument,
  datasetId: string,
  asset: ResolvedDatasetAsset | null | undefined
): Array<Record<string, number>> {
  if (!asset) return [];
  const columns = new Map<string, number>();
  for (const attachment of document.data.attachments) {
    if (attachment.datasetId !== datasetId || columns.has(attachment.nodeId)) continue;
    const index = asset.dataset.columns.indexOf(attachment.column);
    if (index >= 0) columns.set(attachment.nodeId, index);
  }
  return asset.dataset.rows.map((row) => Object.fromEntries([...columns].map(([nodeId, index]) => [nodeId, row[index] ?? 0])));
}

function resolveSources(
  document: ModelDocument,
  assets: Map<string, AssetState>,
  artifacts: Map<string, CopulaBlock>,
  unitStates: Map<string, UnitState>,
  diagnostics: ResolutionDiagnostic[]
): { ok: boolean; empiricalBlocks: ResolvedDgp["empiricalBlocks"]; copulaBlocks: CopulaBlock[] } {
  const empiricalBlocks: ResolvedDgp["empiricalBlocks"] = {};
  for (const block of Object.values(document.dgp.empiricalBlocks)) {
    const asset = assets.get(block.datasetId)?.exact;
    if (!asset) {
      diagnostics.push(error(assets.get(block.datasetId)?.mismatch ? "asset_fingerprint_mismatch" : "missing_asset",
        `Empirical source ${block.id} cannot resolve its exact dataset asset.`, { blockId: block.id, datasetId: block.datasetId }));
      continue;
    }
    const members = block.members.map((member) => ({
      ...member,
      dataColumn: asset.dataset.columns.indexOf(member.column)
    }));
    if (members.some((member) => member.dataColumn < 0)) {
      diagnostics.push(error("missing_column", `Empirical source ${block.id} is missing a member column.`, { blockId: block.id }));
      continue;
    }
    const actualFingerprint = selectedEmpiricalFingerprint(asset, members);
    if (!block.sourceFingerprint || actualFingerprint !== block.sourceFingerprint) {
      diagnostics.push(error("asset_fingerprint_mismatch", `Empirical source ${block.id} rows do not match its persisted identity.`, {
        blockId: block.id,
        datasetId: block.datasetId
      }));
      continue;
    }
    empiricalBlocks[block.id] = { ...deepClone(block), sourceFingerprint: actualFingerprint, dataset: deepClone(asset.dataset), members };
  }
  const copulaBlocks: CopulaBlock[] = [];
  for (const intent of document.dgp.copulaBlocks) {
    if (intent.authority.kind === "authored") {
      copulaBlocks.push(deepClone(intent.authority.value));
      continue;
    }
    const state = unitStates.get(intent.authority.fitId);
    const artifact = artifacts.get(artifactRefKey({ kind: "copula_block", blockId: intent.id }));
    if (!artifact || (state?.status !== "current" && state?.status !== "detached")) {
      diagnostics.push(error("missing_materialization", `Fitted copula ${intent.id} has no executable artifact.`, {
        blockId: intent.id,
        unitId: intent.authority.fitId
      }));
      continue;
    }
    copulaBlocks.push(deepClone(artifact));
  }
  return {
    ok: Object.keys(empiricalBlocks).length === Object.keys(document.dgp.empiricalBlocks).length &&
      copulaBlocks.length === document.dgp.copulaBlocks.length,
    empiricalBlocks,
    copulaBlocks
  };
}

function validateExecutableObservedTerms(
  document: ModelDocument,
  assets: ReadonlyMap<string, AssetState>,
  diagnostics: ResolutionDiagnostic[]
): void {
  for (const realization of Object.values(document.dgp.edgeRealizations)) {
    if (realization.kind !== "legacy_observed_term") continue;
    const attachment = document.data.attachments.find((candidate) => candidate.id === realization.attachmentId);
    if (!attachment) continue;
    const state = assets.get(attachment.datasetId);
    if (!state?.exact) {
      diagnostics.push(error(state?.mismatch ? "asset_fingerprint_mismatch" : "missing_asset",
        `Legacy observed term ${realization.edgeId} cannot resolve its exact dataset asset.`, {
          edgeId: realization.edgeId,
          datasetId: attachment.datasetId
        }));
      continue;
    }
    if (!state.exact.dataset.columns.includes(attachment.column)) {
      diagnostics.push(error("missing_column", `Legacy observed term ${realization.edgeId} is missing column ${attachment.column}.`, {
        edgeId: realization.edgeId,
        datasetId: attachment.datasetId
      }));
    }
  }
}

function buildMaterialization(
  document: ModelDocument,
  previous: ResolutionMaterialization | undefined,
  working: ReadonlyMap<string, number>,
  artifacts: ReadonlyMap<string, CopulaBlock>,
  states: Map<string, UnitState>
): ResolutionMaterialization {
  const previousParameters = new Map((previous?.parameters ?? []).map((parameter) => [parameterRefKey(parameter.ref), parameter]));
  const parameters: MaterializedParameter[] = [];
  for (const parameter of document.dgp.parameters) {
    if (parameter.authority.kind !== "fitted" && parameter.authority.kind !== "derived") continue;
    const unitId = parameter.authority.kind === "fitted" ? parameter.authority.fitId : parameter.authority.constraintId;
    const state = states.get(unitId);
    const value = working.get(parameterRefKey(parameter.ref));
    if (state && (state.status === "current" || state.status === "detached") && Number.isFinite(value)) {
      parameters.push({ ref: parameter.ref, value: value!, dependencySignature: state.signature });
    } else {
      const old = previousParameters.get(parameterRefKey(parameter.ref));
      if (old) parameters.push(deepClone(old));
    }
  }
  const previousArtifacts = new Map((previous?.artifacts ?? []).map((artifact) => [artifactRefKey(artifact.ref), artifact]));
  const materializedArtifacts: MaterializedArtifact[] = [];
  for (const fit of document.dgp.fits) {
    const ref = fit.kind === "copula"
      ? { kind: "copula_block" as const, blockId: fit.blockId }
      : fit.kind === "legacy_frozen" ? fit.artifact : null;
    if (!ref) continue;
    const state = states.get(fit.id);
    const value = artifacts.get(artifactRefKey(ref));
    if (state && (state.status === "current" || state.status === "detached") && value) {
      materializedArtifacts.push({ ref, value: deepClone(value), dependencySignature: state.signature });
    } else {
      const old = previousArtifacts.get(artifactRefKey(ref));
      if (old) materializedArtifacts.push(deepClone(old));
    }
  }
  const fits: Record<string, ResolutionUnitMaterialization> = {};
  const constraints: Record<string, ResolutionUnitMaterialization> = {};
  for (const [id, state] of states) {
    const value = { status: state.status, dependencySignature: state.signature, ...(state.diagnostics.length ? { diagnostics: state.diagnostics } : {}) };
    if (document.dgp.fits.some((fit) => fit.id === id)) fits[id] = value;
    else constraints[id] = value;
  }
  let status: ResolutionStatus = "current";
  for (const state of states.values()) status = worseStatus(status, state.status);
  return { status, parameters, artifacts: materializedArtifacts, fits, constraints };
}

function parameterRequiredForExecution(document: ModelDocument, ref: ParameterRef): boolean {
  const nodeId = ref.kind === "edge_coefficient"
    ? document.graph.edges.find((edge) => edge.id === ref.edgeId)?.target
    : ref.nodeId;
  if (!nodeId) return false;
  if (document.dgp.nodeSources[nodeId]?.kind === "copula") return false;
  const source = document.scenario.valueSources?.[nodeId];
  // Scenario providers own generation instead of the equation. An unfinished equation must not
  // prevent recorded rows (or an explicitly selected probability law) from supplying the node.
  if (source ? source.kind !== "equation" : document.dgp.nodeSources[nodeId]?.kind !== "equation") return false;
  if (ref.kind === "edge_coefficient") {
    return document.dgp.edgeRealizations[ref.edgeId]?.kind === "equation";
  }
  // Explicit response laws use their location/scale even without incoming arrows. Only legacy roots
  // read the separate distribution template. An unset root-law parameter must not fall back to a number.
  if (document.dgp.nodeEquations[ref.nodeId]?.template.response) return true;
  return document.graph.edges.some((edge) => edge.kind === "directed" && edge.target === ref.nodeId &&
    (document.dgp.edgeRealizations[edge.id]?.kind === "equation" || document.dgp.edgeRealizations[edge.id]?.kind === "legacy_observed_term"));
}

function unitOutputs(unit: ResolutionUnit): ParameterRef[] {
  if (unit.kind === "constraint") return unit.spec.outputs;
  return unit.spec.kind === "equation" ? unit.spec.outputs : [];
}

function unitArtifact(unit: ResolutionUnit): ResolutionArtifactRef | null {
  if (unit.kind !== "fit") return null;
  if (unit.spec.kind === "copula") return { kind: "copula_block", blockId: unit.spec.blockId };
  return unit.spec.kind === "legacy_frozen" ? unit.spec.artifact : null;
}

function unitSignature(document: ModelDocument, unit: ResolutionUnit, values: ReadonlyMap<string, number>): string {
  return unit.kind === "fit"
    ? fitDependencySignature(document, unit.spec, values)
    : constraintDependencySignature(document, unit.spec, values);
}

function assetStateForUnit(unit: ResolutionUnit, assets: Map<string, AssetState>): AssetState | null {
  const id = unitDatasetId(unit);
  return id ? assets.get(id) ?? { descriptorExists: false, exact: null, located: null, mismatch: false } : null;
}

function unitDatasetId(unit: ResolutionUnit): string | undefined {
  return unit.spec.datasetId;
}

function assetDiagnostic(unitId: string, datasetId: string, state: AssetState | undefined): ResolutionDiagnostic {
  return error(state?.mismatch ? "asset_fingerprint_mismatch" : "missing_asset",
    state?.mismatch
      ? `Dataset ${datasetId} does not match its persisted fingerprint.`
      : `Dataset ${datasetId} is unavailable.`,
    { unitId, datasetId });
}

function applySolved(result: UnitSolveResult, values: Map<string, number>, artifacts: Map<string, CopulaBlock>): void {
  for (const [key, value] of result.assignments) values.set(key, value);
  if (result.artifact) artifacts.set(artifactRefKey(result.artifact.ref), deepClone(result.artifact.value));
}

function seedComponentOutputs(document: ModelDocument, units: ResolutionUnit[], values: Map<string, number>): void {
  for (const unit of units) for (const ref of unitOutputs(unit)) {
    const key = parameterRefKey(ref);
    if (!values.has(key)) values.set(key, readTemplateParameter(document.dgp, ref) ?? 0);
  }
}

function isKnownFitConstraintComponent(units: ResolutionUnit[], dependencies: Map<string, Set<string>>): boolean {
  if (units.length !== 2) return false;
  const fit = units.find((unit) => unit.kind === "fit");
  const constraint = units.find((unit) => unit.kind === "constraint");
  return Boolean(fit && fit.spec.kind === "equation" && constraint && constraint.spec.kind === "imposed_effect" &&
    fit.spec.nodeId === constraint.spec.outcome && dependencies.get(fit.id)?.has(constraint.id) && dependencies.get(constraint.id)?.has(fit.id));
}

function selectedEmpiricalFingerprint(
  asset: ResolvedDatasetAsset,
  members: Array<{ column: string; dataColumn: number }>
): string {
  return datasetFingerprint({
    name: "__empirical_source__",
    source: "schema-v3 selected columns",
    columns: members.map((member) => member.column),
    rows: asset.dataset.rows.map((row) => members.map((member) => row[member.dataColumn] ?? Number.NaN)),
    covariates: []
  });
}

function dependencyComponents(ids: string[], dependencies: Map<string, Set<string>>): string[][] {
  let nextIndex = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const visit = (id: string) => {
    index.set(id, nextIndex);
    low.set(id, nextIndex);
    nextIndex += 1;
    stack.push(id);
    onStack.add(id);
    for (const dependency of dependencies.get(id) ?? []) {
      if (!index.has(dependency)) {
        visit(dependency);
        low.set(id, Math.min(low.get(id)!, low.get(dependency)!));
      } else if (onStack.has(dependency)) low.set(id, Math.min(low.get(id)!, index.get(dependency)!));
    }
    if (low.get(id) !== index.get(id)) return;
    const component: string[] = [];
    while (stack.length) {
      const member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
      if (member === id) break;
    }
    components.push(component.sort());
  };
  for (const id of ids) if (!index.has(id)) visit(id);
  return components;
}

function orderComponents(components: string[][], dependencies: Map<string, Set<string>>): string[][] {
  const componentByUnit = new Map<string, number>();
  components.forEach((component, index) => component.forEach((id) => componentByUnit.set(id, index)));
  const visited = new Set<number>();
  const ordered: string[][] = [];
  const visit = (index: number) => {
    if (visited.has(index)) return;
    visited.add(index);
    for (const id of components[index]!) for (const dependency of dependencies.get(id) ?? []) {
      const dependencyComponent = componentByUnit.get(dependency);
      if (dependencyComponent !== undefined && dependencyComponent !== index) visit(dependencyComponent);
    }
    ordered.push(components[index]!);
  };
  components.forEach((_, index) => visit(index));
  return ordered;
}

function nearlyEqual(left: number | undefined, right: number | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return Math.abs(left - right) <= 1e-9;
}

function worseStatus(left: ResolutionStatus, right: ResolutionStatus): ResolutionStatus {
  const rank: Record<ResolutionStatus, number> = { current: 0, detached: 1, stale: 2, unresolved: 3, failed: 4 };
  return rank[right] > rank[left] ? right : left;
}

function error(
  code: ResolutionDiagnostic["code"],
  message: string,
  context: Omit<ResolutionDiagnostic, "code" | "message" | "severity"> = {}
): ResolutionDiagnostic {
  return { code, message, severity: "error", ...context };
}

function warning(
  code: ResolutionDiagnostic["code"],
  message: string,
  context: Omit<ResolutionDiagnostic, "code" | "message" | "severity"> = {}
): ResolutionDiagnostic {
  return { code, message, severity: "warning", ...context };
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
