import { edgeKey, interceptKey, noiseKey } from "../fit/keys";
import { defaultEdgeMechanism, normalizeVariableModel } from "../graph/index";
import type { AnalysisQuestion } from "../model/analysisPlan";
import { defaultAnalysisQuestion, normalizeAnalysisIntent, projectAnalysisIntentToGraph, projectQuestionSpaceToGraph } from "../model/analysisPlan";
import type { ModelDocument, ParameterRef } from "../model/types";
import { parameterRefKey } from "../model/types";
import { lowerResolvedDgp } from "../resolution/lowerResolvedDgp";
import { materializeEquations, readTemplateParameter } from "../resolution/parameterSlots";
import { resolveDgp } from "../resolution/resolveDgp";
import type { GraphDocumentMetadata } from "../model/metadata";
import type { LegacyGraphDocument } from "./types";
import type { SimulationSpec } from "../simulation/types";

/**
 * Narrow compatibility view for estimator/output modules whose public types still name LegacyGraphDocument.
 * It carries resolved execution plus scenario/analysis metadata, but deliberately projects no v2 authority:
 * live authoring and UI queries must read v3 sources/attachments/parameters directly.
 */
export function legacyComputationDocument(document: ModelDocument, question?: AnalysisQuestion): LegacyGraphDocument {
  return project(document, false, question);
}

/** Deprecated public compatibility projection. Never use it as authoring input. */
export function projectGraphDocumentV3ToV2(document: ModelDocument): LegacyGraphDocument {
  return project(document, true);
}

function project(document: ModelDocument, includeLegacyAuthority: boolean, requestedQuestion?: AnalysisQuestion): LegacyGraphDocument {
  const resolution = resolveDgp(document);
  const lowered = resolution.execution.ok
    ? lowerResolvedDgp(resolution.execution.dgp, document.scenario)
    : unresolvedProjection(document);
  const constraint = document.dgp.constraints.find((item) => item.kind === "imposed_effect");
  const metadata: GraphDocumentMetadata = {
    longitudinal: structuredClone(document.metadata.longitudinal),
    sources: structuredClone(document.metadata.sources),
    pins: includeLegacyAuthority ? document.dgp.parameters.flatMap((parameter) => parameter.authority.kind === "fitted"
      ? keyForRef(parameter.ref, "fitted") : []) : [],
    authored: includeLegacyAuthority ? document.dgp.parameters.flatMap((parameter) => parameter.authority.kind === "authored"
      ? keyForRef(parameter.ref, "authored") : []) : [],
    causal: structuredClone(document.metadata.causal),
    ...(constraint ? {
      imposedEffect: {
        target: constraint.target,
        exposure: constraint.exposure,
        outcome: constraint.outcome,
        ...(constraint.extensiveShare === undefined ? {} : { extensiveShare: constraint.extensiveShare })
      }
    } : {})
  };
  const analysis = normalizeAnalysisIntent(document.analysis, lowered.graph);
  const question = requestedQuestion ?? defaultAnalysisQuestion(analysis);
  const graph = question
    ? projectAnalysisIntentToGraph(lowered.graph, analysis, question, Object.keys(document.scenario.selections))
    : projectQuestionSpaceToGraph(lowered.graph, analysis);
  return {
    schemaVersion: 2,
    id: document.id,
    title: document.title,
    graph,
    simulation: lowered.spec,
    metadata,
    updatedAt: document.updatedAt
  };
}

function unresolvedProjection(document: ModelDocument): { graph: ModelDocument["graph"]; spec: SimulationSpec } {
  const values = new Map<string, number>();
  for (const parameter of document.dgp.parameters) {
    if (parameter.authority.kind === "authored") values.set(parameterRefKey(parameter.ref), parameter.authority.value);
    else {
      const materialized = document.materialization.parameters.find((item) => parameterRefKey(item.ref) === parameterRefKey(parameter.ref));
      const value = materialized?.value ?? readTemplateParameter(document.dgp, parameter.ref);
      if (value !== null) values.set(parameterRefKey(parameter.ref), value);
    }
  }
  const equations = materializeEquations(document.dgp, values);
  const graph = {
    ...structuredClone(document.graph),
    nodes: document.graph.nodes.map((node) => ({
      ...structuredClone(node),
      variable: normalizeVariableModel({
        ...node.variable,
        simulation: document.scenario.nodeViews[node.id] ?? node.variable.simulation
      })
    }))
  };
  return {
    graph,
    spec: {
      seed: document.scenario.seed,
      nodes: equations.nodes,
      edges: Object.fromEntries(document.graph.edges.map((edge) => [
        edge.id,
        equations.edges[edge.id] ?? { ...defaultEdgeMechanism("linear"), enabled: false }
      ])),
      overrides: { ...document.scenario.overrides },
      selections: structuredClone(document.scenario.selections)
    }
  };
}

function keyForRef(ref: ParameterRef, kind: "fitted" | "authored"): string[] {
  void kind;
  if (ref.kind === "edge_coefficient") return [edgeKey(ref.edgeId)];
  if (ref.kind === "node_intercept") return [interceptKey(ref.nodeId)];
  if (ref.kind === "node_response") return [noiseKey(ref.nodeId)];
  return [];
}
