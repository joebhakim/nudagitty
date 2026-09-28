import {
  adjacentIds,
  adjusted,
  cloneGraph,
  directedChildren,
  directedParents,
  exposures,
  getConnectingEdge,
  latent,
  outcomes,
  selected
} from "../graph/index";
import type { AnalysisIntent, AnalysisQuestionCandidates } from "../model/analysisPlan";
import { projectAnalysisIntentToGraph } from "../model/analysisPlan";
import type { AdjustmentReport, AnalysisOperation, AnalysisQuery, AnalysisReport, AtomicAnalysisQuestionSpace, ConditionalIndependence, ConditionedClassification, ConditioningRole, InstrumentReport } from "./types";
import type { EdgeKind, GraphEdge, GraphModel } from "../graph/types";

export function analyzeGraph(graph: GraphModel, query?: AnalysisQuery): AnalysisReport {
  const cycle = findDirectedCycle(graph);
  const sourceIds = query?.exposures.filter((id) => graph.nodes.some((node) => node.id === id)) ?? exposures(graph);
  const targetIds = query?.outcomes.filter((id) => graph.nodes.some((node) => node.id === id)) ?? outcomes(graph);
  const endpoints: AnalysisQuery = { exposures: sourceIds, outcomes: targetIds };
  const adjustedIds = adjusted(graph);
  const selectedIds = selected(graph);
  const latentIds = latent(graph);
  const allPaths = sourceIds.length > 0 && targetIds.length > 0 ? simplePathsBetweenSets(graph, sourceIds, targetIds, 250) : [];
  const conditioned = [...adjustedIds, ...selectedIds];
  // Causal paths must not depend on which undirected simple paths happened to fit under the
  // general path-search cap. Dense graphs can enumerate hundreds of long zig-zags before a
  // direct X→Y edge; traverse the directed graph itself for the causal half of the report.
  const causalPaths = sourceIds.length > 0 && targetIds.length > 0 ? directedPathsBetweenSets(graph, sourceIds, targetIds, 250) : [];
  const biasingPaths = allPaths.filter((path) => !isDirectedPath(graph, path) && isPathOpen(graph, path, conditioned));
  return {
    cycle,
    semiCycle: graph.edges.some((edge) => edge.kind === "undirected") ? cycle : null,
    exposures: sourceIds,
    outcomes: targetIds,
    adjusted: adjustedIds,
    selected: selectedIds,
    latent: latentIds,
    covariateCount: Math.max(0, graph.nodes.length - sourceIds.length - targetIds.length),
    causalPathCount: causalPaths.length,
    openBiasingPathCount: biasingPaths.length,
    causalPaths,
    biasingPaths,
    conditioningRoles: buildConditioningRoles(graph, adjustedIds, selectedIds, endpoints),
    totalEffect: adjustmentReport(graph, "total", endpoints),
    directEffect: adjustmentReport(graph, "direct", endpoints),
    causalOdds: causalOddsReport(graph, endpoints),
    instruments: instrumentReport(graph, endpoints),
    implications: listImplications(graph, 12)
  };
}

export function analysisPairKey(exposure: string, outcome: string): string {
  return JSON.stringify([exposure, outcome]);
}

export function analyzeQuestionSpace(graph: GraphModel, source?: AnalysisQuestionCandidates | AnalysisIntent): AtomicAnalysisQuestionSpace {
  const intent = source && "questionSpace" in source ? source : undefined;
  const candidates = intent?.questionSpace ?? (source && "exposureCandidates" in source ? source : undefined);
  const ids = new Set(graph.nodes.map((node) => node.id));
  const sourceIds = candidates?.exposureCandidates.filter((id) => ids.has(id)) ?? exposures(graph);
  const targetIds = candidates?.outcomeCandidates.filter((id) => ids.has(id)) ?? outcomes(graph);
  return {
    exposures: sourceIds,
    outcomes: targetIds,
    pairs: sourceIds.flatMap((exposure) => targetIds.flatMap((outcome) => {
      if (exposure === outcome) return [];
      const pairGraph = intent
        ? projectAnalysisIntentToGraph(graph, intent, { treatments: [exposure], outcome }, selected(graph))
        : graph;
      return {
        key: analysisPairKey(exposure, outcome),
        exposure,
        outcome,
        analysis: analyzeGraph(pairGraph, { exposures: [exposure], outcomes: [outcome] })
      };
    }))
  };
}

// Classify a single conditioned-on variable against the exposure -> outcome estimand by
// comparing every non-causal path's openness with no conditioning versus conditioning on
// just this node. If conditioning OPENS a path it is a collider / bad control; if it CLOSES
// one it is a backdoor adjuster; otherwise it is neutral. Opening dominates (the dangerous
// case), so a node that both opens and closes paths is reported as a collider.
export function classifyConditioned(graph: GraphModel, nodeId: string, query?: AnalysisQuery): {
  classification: ConditionedClassification;
  opensBiasingPath: boolean;
  blocksBiasingPath: boolean;
} {
  const sourceIds = query?.exposures ?? exposures(graph);
  const targetIds = query?.outcomes ?? outcomes(graph);
  if (sourceIds.length === 0 || targetIds.length === 0) {
    return { classification: "neutral", opensBiasingPath: false, blocksBiasingPath: false };
  }
  const paths = simplePathsBetweenSets(graph, sourceIds, targetIds, 250);
  let opens = false;
  let blocks = false;
  for (const path of paths) {
    if (isDirectedPath(graph, path)) continue; // a causal path, never a biasing path
    const openEmpty = isPathOpen(graph, path, []);
    const openWithNode = isPathOpen(graph, path, [nodeId]);
    if (openWithNode && !openEmpty) opens = true;
    if (!openWithNode && openEmpty) blocks = true;
  }
  return {
    classification: opens ? "collider" : blocks ? "backdoor" : "neutral",
    opensBiasingPath: opens,
    blocksBiasingPath: blocks
  };
}

// A coarse, categorical structural role for a node relative to the exposure -> outcome
// estimand, for analytics. Returns only the bucket (never the node id / label), so it is
// safe to send to a privacy-preserving tracker. Priority: declared roles first, then
// mediator (interior of a causal path), then collider / confounder by conditioning effect.
export type StructuralRole =
  | "exposure"
  | "outcome"
  | "latent"
  | "mediator"
  | "collider"
  | "confounder"
  | "other";

export function structuralRoleOf(graph: GraphModel, report: AnalysisReport, nodeId: string): StructuralRole {
  if (report.exposures.includes(nodeId)) return "exposure";
  if (report.outcomes.includes(nodeId)) return "outcome";
  if (report.latent.includes(nodeId)) return "latent";
  const onCausalInterior = report.causalPaths.some(
    (path) => path.length > 2 && path.slice(1, -1).includes(nodeId)
  );
  if (onCausalInterior) return "mediator";
  const { classification } = classifyConditioned(graph, nodeId, { exposures: report.exposures, outcomes: report.outcomes });
  if (classification === "collider") return "collider";
  if (classification === "backdoor") return "confounder";
  return "other";
}

function buildConditioningRoles(graph: GraphModel, adjustedIds: string[], selectedIds: string[], query: AnalysisQuery): ConditioningRole[] {
  const seen = new Set<string>();
  const roles: ConditioningRole[] = [];
  const add = (nodeId: string, operation: AnalysisOperation) => {
    if (seen.has(nodeId)) return;
    seen.add(nodeId);
    roles.push({ node: nodeId, operation, ...classifyConditioned(graph, nodeId, query) });
  };
  // selection takes precedence in the label when a node carries both legacy flags
  for (const id of selectedIds) add(id, "select");
  for (const id of adjustedIds) {
    const node = graph.nodes.find((candidate) => candidate.id === id);
    add(id, node?.variable.adjustment.standardize === false ? "condition" : "adjust");
  }
  return roles;
}

export function findDirectedCycle(graph: GraphModel): string[] | null {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      return [...stack.slice(start), id];
    }
    if (visited.has(id)) return null;
    visiting.add(id);
    stack.push(id);
    for (const child of directedChildren(graph, id)) {
      const cycle = visit(child);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  };
  for (const node of graph.nodes) {
    const cycle = visit(node.id);
    if (cycle) return cycle;
  }
  return null;
}

export function topologicalOrder(graph: GraphModel): string[] | null {
  const indegree = new Map(graph.nodes.map((node) => [node.id, 0]));
  for (const edge of graph.edges) {
    if (edge.kind !== "directed") continue;
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  }
  const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([id]) => id);
  const out: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift();
    if (!id) break;
    out.push(id);
    for (const child of directedChildren(graph, id)) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  return out.length === graph.nodes.length ? out : null;
}

export function ancestorsOf(graph: GraphModel, ids: string[]): string[] {
  const seen = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id) continue;
    for (const parent of directedParents(graph, id)) {
      if (!seen.has(parent)) {
        seen.add(parent);
        stack.push(parent);
      }
    }
  }
  return [...seen];
}

export function descendantsOf(graph: GraphModel, ids: string[]): string[] {
  const seen = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id) continue;
    for (const child of directedChildren(graph, id)) {
      if (!seen.has(child)) {
        seen.add(child);
        stack.push(child);
      }
    }
  }
  return [...seen];
}

export function dSeparated(graph: GraphModel, left: string[], right: string[], conditioned: string[]): boolean {
  if (graph.edges.every((edge) => edge.kind === "directed")) return dSeparatedDag(graph, left, right, conditioned);
  const paths = simplePathsBetweenSets(graph, left, right, 500);
  return paths.every((path) => !isPathOpen(graph, path, conditioned));
}

/** Exact DAG d-separation via the ancestral moral graph; mixed-edge graphs retain the path fallback. */
function dSeparatedDag(graph: GraphModel, left: string[], right: string[], conditioned: string[]): boolean {
  const conditionedSet = new Set(conditioned);
  const retained = new Set([...left, ...right, ...conditioned]);
  for (const id of ancestorsOf(graph, [...retained])) retained.add(id);
  const adjacency = new Map<string, Set<string>>([...retained].map((id) => [id, new Set<string>()]));
  const connect = (a: string, b: string) => {
    if (a === b || !retained.has(a) || !retained.has(b)) return;
    adjacency.get(a)?.add(b);
    adjacency.get(b)?.add(a);
  };
  for (const edge of graph.edges) connect(edge.source, edge.target);
  for (const node of graph.nodes) {
    if (!retained.has(node.id)) continue;
    const parents = directedParents(graph, node.id).filter((id) => retained.has(id));
    for (let i = 0; i < parents.length; i += 1) {
      for (let j = i + 1; j < parents.length; j += 1) {
        const a = parents[i];
        const b = parents[j];
        if (a && b) connect(a, b);
      }
    }
  }
  const targets = new Set(right.filter((id) => !conditionedSet.has(id)));
  const seen = new Set<string>();
  const queue = left.filter((id) => !conditionedSet.has(id));
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    if (targets.has(current)) return false;
    seen.add(current);
    for (const next of adjacency.get(current) ?? []) {
      if (!conditionedSet.has(next) && !seen.has(next)) queue.push(next);
    }
  }
  return true;
}

export function isPathOpen(graph: GraphModel, path: string[], conditioned: string[]): boolean {
  if (path.length <= 2) return true;
  const conditionedSet = new Set(conditioned);
  const descendantsOfConditioned = new Set<string>();
  for (const id of conditionedSet) {
    for (const descendant of descendantsOf(graph, [id])) descendantsOfConditioned.add(descendant);
  }
  for (let index = 1; index < path.length - 1; index += 1) {
    const previous = path[index - 1];
    const current = path[index];
    const next = path[index + 1];
    if (!previous || !current || !next) continue;
    const collider = isCollider(graph, previous, current, next);
    if (collider) {
      if (!conditionedSet.has(current) && ![...conditionedSet].some((id) => descendantsOf(graph, [current]).includes(id))) return false;
    } else if (conditionedSet.has(current)) {
      return false;
    }
  }
  return true;
}

export function simplePathsBetweenSets(graph: GraphModel, starts: string[], ends: string[], limit = 100): string[][] {
  const endSet = new Set(ends);
  const paths: string[][] = [];
  // Prefer endpoints and their immediate neighbors before long detours. Directed causal paths
  // are enumerated separately above, so this capped search is now only the general/biasing half.
  const proximity = (id: string) => endSet.has(id) ? 2 : adjacentIds(graph, id).some((next) => endSet.has(next)) ? 1 : 0;
  const visit = (current: string, path: string[]) => {
    if (paths.length >= limit) return;
    if (endSet.has(current) && path.length > 1) {
      paths.push(path);
      return;
    }
    const nextIds = adjacentIds(graph, current).sort((a, b) => proximity(b) - proximity(a));
    for (const next of nextIds) {
      if (!path.includes(next)) visit(next, [...path, next]);
    }
  };
  for (const start of starts) visit(start, [start]);
  return paths;
}

function directedPathsBetweenSets(graph: GraphModel, starts: string[], ends: string[], limit: number): string[][] {
  const endSet = new Set(ends);
  const paths: string[][] = [];
  const queue = starts.map((start) => [start]);
  while (queue.length > 0 && paths.length < limit) {
    const path = queue.shift();
    if (!path) break;
    const current = path[path.length - 1];
    if (!current) continue;
    if (endSet.has(current) && path.length > 1) {
      paths.push(path);
      continue;
    }
    for (const child of directedChildren(graph, current)) {
      if (!path.includes(child)) queue.push([...path, child]);
    }
  }
  return paths;
}

export function isDirectedPath(graph: GraphModel, path: string[]): boolean {
  if (path.length < 2) return false;
  for (let index = 0; index < path.length - 1; index += 1) {
    const source = path[index];
    const target = path[index + 1];
    if (!source || !target) return false;
    const edge = graph.edges.find((candidate) => candidate.kind === "directed" && candidate.source === source && candidate.target === target);
    if (!edge) return false;
  }
  return true;
}

export function moralGraph(graph: GraphModel): GraphModel {
  const retained = new Set([...exposures(graph), ...outcomes(graph), ...adjusted(graph), ...selected(graph)]);
  for (const ancestor of ancestorsOf(graph, [...retained])) retained.add(ancestor);
  const nodes = graph.nodes.filter((node) => retained.has(node.id));
  const edges: GraphEdge[] = [];
  const addUndirected = (a: string, b: string) => {
    if (a === b) return;
    const source = a < b ? a : b;
    const target = a < b ? b : a;
    const id = `undirected:${source}->${target}`;
    if (!edges.some((edge) => edge.id === id)) edges.push({ id, source, target, kind: "undirected" });
  };
  for (const edge of graph.edges) {
    if (retained.has(edge.source) && retained.has(edge.target)) addUndirected(edge.source, edge.target);
  }
  for (const node of nodes) {
    const parents = directedParents(graph, node.id).filter((id) => retained.has(id));
    for (let i = 0; i < parents.length; i += 1) {
      for (let j = i + 1; j < parents.length; j += 1) {
        const a = parents[i];
        const b = parents[j];
        if (a && b) addUndirected(a, b);
      }
    }
  }
  return { kind: "graph", nodes, edges };
}

export function correlationGraph(graph: GraphModel): GraphModel {
  const nodes = graph.nodes.map((node) => ({ ...node, roles: { ...node.roles }, position: { ...node.position } }));
  const edges: GraphEdge[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i]?.id;
      const b = nodes[j]?.id;
      if (!a || !b) continue;
      if (!dSeparated(graph, [a], [b], [])) {
        edges.push({ id: `undirected:${a}->${b}`, source: a, target: b, kind: "undirected" });
      }
    }
  }
  return { kind: "graph", nodes, edges };
}

export function equivalenceGraph(graph: GraphModel): GraphModel {
  const next = cloneGraph(graph);
  next.kind = "pdag";
  const compelled = new Set<string>();
  for (const node of graph.nodes) {
    const parents = directedParents(graph, node.id);
    for (let i = 0; i < parents.length; i += 1) {
      for (let j = i + 1; j < parents.length; j += 1) {
        const a = parents[i];
        const b = parents[j];
        if (!a || !b || getConnectingEdge(graph, a, b)) continue;
        compelled.add(`directed:${a}->${node.id}`);
        compelled.add(`directed:${b}->${node.id}`);
      }
    }
  }
  next.edges = next.edges.map((edge) => edge.kind === "directed" && !compelled.has(edge.id) ? { ...edge, kind: "undirected" as const } : edge);
  return next;
}

function adjustmentReport(graph: GraphModel, kind: "total" | "direct", query: AnalysisQuery): AdjustmentReport {
  const sourceIds = query.exposures;
  const targetIds = query.outcomes;
  if (sourceIds.length === 0 || targetIds.length === 0) return { valid: false, message: "Exposure and outcome must be defined.", minimalSets: [] };
  if (kind === "direct" && selected(graph).length > 0) return { valid: false, message: "Direct-effect adjustment is disabled with sample-selection nodes.", minimalSets: [] };
  const conditioned = adjusted(graph).concat(selected(graph));
  const valid = kind === "direct" ? directEffectClosed(graph, conditioned, query) : dSeparated(backDoorGraph(graph, query), sourceIds, targetIds, conditioned);
  const minimalSets = listMinimalAdjustmentSets(graph, kind, query);
  return {
    valid,
    message: valid ? (conditioned.length > 0 ? "Correctly adjusted." : "No open biasing paths.") : (conditioned.length > 0 ? "Incorrectly adjusted." : "Biasing paths are open."),
    minimalSets
  };
}

function causalOddsReport(graph: GraphModel, query: AnalysisQuery): AdjustmentReport {
  const sourceIds = query.exposures;
  const targetIds = query.outcomes;
  const selectedIds = selected(graph);
  if (sourceIds.length !== 1 || targetIds.length !== 1) return { valid: false, message: "Causal odds ratio requires one exposure and one outcome.", minimalSets: [] };
  if (selectedIds.length !== 1) return { valid: false, message: "Causal odds ratio requires exactly one sample-selection node.", minimalSets: [] };
  const valid = dSeparated(graph, sourceIds, selectedIds, targetIds.concat(adjusted(graph))) && adjustmentReport(graph, "total", query).valid;
  return { valid, message: valid ? "Causal odds ratio adjustment conditions hold." : "Causal odds ratio adjustment conditions fail.", minimalSets: [] };
}

function instrumentReport(graph: GraphModel, query: AnalysisQuery): InstrumentReport {
  const sourceIds = query.exposures;
  const targetIds = query.outcomes;
  if (sourceIds.length !== 1 || targetIds.length !== 1) return { instruments: [], message: "Instrument checks require one exposure and one outcome." };
  const source = sourceIds[0];
  const target = targetIds[0];
  if (!source || !target) return { instruments: [], message: "Instrument checks require one exposure and one outcome." };
  const candidates = graph.nodes.filter((node) => !node.roles.exposure && !node.roles.outcome && !node.roles.latent);
  const instruments = candidates.filter((node) => {
    const reachesExposure = !dSeparated(graph, [node.id], [source], []);
    const graphWithoutExposureOutcome = {
      ...graph,
      edges: graph.edges.filter((edge) => !(edge.kind === "directed" && edge.source === source && edge.target === target))
    };
    const independentOutcome = dSeparated(graphWithoutExposureOutcome, [node.id], [target], [source]);
    return reachesExposure && independentOutcome;
  }).map((node) => ({ instrument: node.id, conditionedOn: [] }));
  return { instruments, message: instruments.length > 0 ? "Candidate instruments found." : "No candidate instruments found." };
}

function listMinimalAdjustmentSets(graph: GraphModel, kind: "total" | "direct", query: AnalysisQuery): string[][] {
  const forbidden = new Set([...query.exposures, ...query.outcomes, ...latent(graph)]);
  const relevantAncestors = new Set(ancestorsOf(graph, [...query.exposures, ...query.outcomes]));
  const exposureDescendants = new Set(descendantsOf(graph, query.exposures));
  // Total-effect adjustment never needs descendants of the queried exposure, and variables
  // outside the endpoints' ancestral graph cannot close a backdoor path. Pruning them is both
  // the right admissible set and what keeps an exposure×outcome matrix from repeatedly searching
  // irrelevant endpoint and mediator combinations.
  const candidates = graph.nodes
    .filter((node) => !forbidden.has(node.id))
    .filter((node) => relevantAncestors.has(node.id))
    .filter((node) => kind === "direct" || !exposureDescendants.has(node.id))
    .map((node) => node.id);
  if (candidates.length > 10) return [];
  const results: string[][] = [];
  for (let size = 0; size <= candidates.length; size += 1) {
    for (const set of combinations(candidates, size)) {
      const valid = kind === "direct" ? directEffectClosed(graph, set, query) : dSeparated(backDoorGraph(graph, query), query.exposures, query.outcomes, set.concat(selected(graph)));
      if (!valid) continue;
      if (!results.some((existing) => existing.every((id) => set.includes(id)))) results.push(set.sort());
    }
    if (results.length > 0) break;
  }
  return results.slice(0, 20);
}

function directEffectClosed(graph: GraphModel, conditioned: string[], query: AnalysisQuery): boolean {
  const sourceIds = query.exposures;
  const targetIds = query.outcomes;
  const indirectGraph = {
    ...graph,
    edges: graph.edges.filter((edge) => !(edge.kind === "directed" && sourceIds.includes(edge.source) && targetIds.includes(edge.target)))
  };
  return dSeparated(indirectGraph, sourceIds, targetIds, conditioned);
}

function backDoorGraph(graph: GraphModel, query: AnalysisQuery): GraphModel {
  const sourceSet = new Set(query.exposures);
  const targetSet = new Set(query.outcomes);
  const edges = graph.edges.filter((edge) => {
    if (edge.kind !== "directed" || !sourceSet.has(edge.source)) return true;
    return !descendantsOf(graph, [edge.target]).some((id) => targetSet.has(id)) && !targetSet.has(edge.target);
  });
  return { ...graph, edges };
}

function listImplications(graph: GraphModel, limit: number): ConditionalIndependence[] {
  const observed = graph.nodes.filter((node) => !node.roles.latent).map((node) => node.id);
  const out: ConditionalIndependence[] = [];
  for (let i = 0; i < observed.length; i += 1) {
    for (let j = i + 1; j < observed.length; j += 1) {
      const left = observed[i];
      const right = observed[j];
      if (!left || !right || getConnectingEdge(graph, left, right)) continue;
      const rest = observed.filter((id) => id !== left && id !== right);
      const candidateSets = [[] as string[], ...rest.map((id) => [id]), ...combinations(rest, 2)];
      const found = candidateSets.find((given) => dSeparated(graph, [left], [right], given));
      if (found) out.push({ left, right, given: found.sort() });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

function combinations(values: string[], size: number): string[][] {
  if (size === 0) return [[]];
  if (size > values.length) return [];
  const out: string[][] = [];
  const visit = (start: number, selectedValues: string[]) => {
    if (selectedValues.length === size) {
      out.push([...selectedValues]);
      return;
    }
    for (let index = start; index < values.length; index += 1) {
      const value = values[index];
      if (!value) continue;
      visit(index + 1, [...selectedValues, value]);
    }
  };
  visit(0, []);
  return out;
}

function isCollider(graph: GraphModel, previous: string, current: string, next: string): boolean {
  const left = getConnectingEdge(graph, previous, current);
  const right = getConnectingEdge(graph, current, next);
  if (!left || !right) return false;
  return arrowHeadAt(left, current) && arrowHeadAt(right, current);
}

function arrowHeadAt(edge: GraphEdge, nodeId: string): boolean {
  if (edge.kind === "bidirected" || edge.kind === "unspecified") return edge.source === nodeId || edge.target === nodeId;
  if (edge.kind === "directed" || edge.kind === "partialDirected") return edge.target === nodeId;
  return false;
}

export function edgeKindAllowsDirectedSemantics(kind: EdgeKind): boolean {
  return kind === "directed";
}
