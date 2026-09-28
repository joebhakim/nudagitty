import type { AnalysisIntent, GraphModel } from "@nudagitty/core";

export type ScatterPair = { x: string; y: string };

export function scatterPairOptions(graph: GraphModel, analysis?: AnalysisIntent): { exposures: string[]; outcomes: string[] } {
  return {
    exposures: analysis?.questionSpace.exposureCandidates ?? graph.nodes.filter((node) => node.roles.exposure).map((node) => node.id),
    outcomes: analysis?.questionSpace.outcomeCandidates ?? graph.nodes.filter((node) => node.roles.outcome).map((node) => node.id)
  };
}

export function defaultScatterPair(graph: GraphModel, analysis?: AnalysisIntent): ScatterPair {
  const ids = graph.nodes.map((node) => node.id);
  const options = scatterPairOptions(graph, analysis);
  const rolePair = options.exposures.flatMap((x) => options.outcomes.map((y) => ({ x, y }))).find((pair) => pair.x !== pair.y);
  if (rolePair) return rolePair;
  // No exposure/outcome marked (a user-built graph, galton, the collider examples): GUESS a sensible
  // cause→effect pair from the DAG — a root (no incoming arrow) to a sink (no outgoing arrow) — instead
  // of arbitrarily plotting the first two nodes. The user can still switch axes from the dropdowns.
  const directed = graph.edges.filter((edge) => edge.kind === "directed" || edge.kind === "partialDirected");
  const hasIncoming = new Set(directed.map((edge) => edge.target));
  const hasOutgoing = new Set(directed.map((edge) => edge.source));
  const root = ids.find((id) => hasOutgoing.has(id) && !hasIncoming.has(id));
  const sink = ids.find((id) => hasIncoming.has(id) && !hasOutgoing.has(id));
  if (root && sink && root !== sink) return { x: root, y: sink };
  if (directed[0]) return { x: directed[0].source, y: directed[0].target };
  return { x: ids[0] ?? "", y: ids[1] ?? ids[0] ?? "" };
}

export function reconcileScatterPair(graph: GraphModel, pair: ScatterPair, analysis?: AnalysisIntent): ScatterPair {
  const options = scatterPairOptions(graph, analysis);
  if (options.exposures.length > 0 && options.outcomes.length > 0) {
    const validPairs = options.exposures.flatMap((x) => options.outcomes.map((y) => ({ x, y }))).filter((candidate) => candidate.x !== candidate.y);
    const current = validPairs.find((candidate) => candidate.x === pair.x && candidate.y === pair.y);
    const fallback = current ?? validPairs[0];
    if (!fallback) return defaultScatterPair(graph, analysis);
    const { x, y } = fallback;
    // Preserve referential identity when nothing changed: a new {x,y} object on every call would
    // churn scatterPair state on each node drag, needlessly re-running the whole estimator suite.
    return x === pair.x && y === pair.y ? pair : { x, y };
  }
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (ids.has(pair.x) && ids.has(pair.y)) return pair;
  return defaultScatterPair(graph, analysis);
}
