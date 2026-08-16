import { defaultEdgeMechanism, normalizeVariableModel } from "../graph";
import { edgeKey, interceptKey, noiseKey } from "../fit/keys";
import type { GraphDocument, GraphDocumentMetadata, SimulationSpec } from "../types";
import { materializeEquations, readTemplateParameter } from "./parameterSlots";
import { resolveDgp } from "./resolveDgp";
import type { GraphDocumentV3, ParameterRef } from "./schemaV3";
import { lowerResolvedDgp } from "./lowerResolvedDgp";
import { parameterRefKey } from "./schemaV3";
import {
  defaultAnalysisQuestion,
  normalizeAnalysisIntent,
  projectAnalysisIntentToGraph
} from "../analysisPlan";
import type { AnalysisQuestion } from "../analysisPlan";

/**
 * Narrow compatibility view for estimator/output modules whose public types still name GraphDocument.
 * It carries resolved execution plus scenario/analysis metadata, but deliberately projects no v2 authority:
 * live authoring and UI queries must read v3 sources/attachments/parameters directly.
 */
export function legacyComputationDocumentV3(document: GraphDocumentV3, question?: AnalysisQuestion): GraphDocument {
  return project(document, false, question);
}

/** Deprecated public compatibility projection. Never use it as authoring input. */
export function projectGraphDocumentV3ToV2(document: GraphDocumentV3): GraphDocument {
  return project(document, true);
}

function project(document: GraphDocumentV3, includeLegacyAuthority: boolean, requestedQuestion?: AnalysisQuestion): GraphDocument {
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
  const question = requestedQuestion ?? defaultAnalysisQuestion(analysis, lowered.graph);
  const graph = question
    ? projectAnalysisIntentToGraph(lowered.graph, analysis, question, Object.keys(document.scenario.selections))
    : lowered.graph;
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

function unresolvedProjection(document: GraphDocumentV3): { graph: GraphDocumentV3["graph"]; spec: SimulationSpec } {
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
