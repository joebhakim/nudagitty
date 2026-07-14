import { addEdge, addNode, createNode, defaultEdgeMechanism, reconcileSimulationSpec, updateNode } from "./graph";
import type { CopulaBlock, GraphDocument, GraphModel, Point } from "./types";

/**
 * Set (or clear, with null) the document's copula blocks — the general moderated-vine dependence layer.
 *
 * The JOINT SOURCE is maintained here rather than at the call sites, so no path can create a coupling without
 * its latent node. That is the point: the graph must never again contain a dependence that identification
 * cannot see (see withJointSource).
 */
export function setCopulaBlock(document: GraphDocument, block: CopulaBlock | null): GraphDocument {
  const next: GraphDocument = {
    ...document,
    simulation: { ...document.simulation, copulaBlocks: block ? [block] : undefined }
  };
  return block ? withJointSource(next, block) : withoutJointSources(next);
}

/** Drop every joint-source node and its `copula_draw` edges — the block is gone, so its latent must be too. */
export function withoutJointSources(document: GraphDocument): GraphDocument {
  const sources = document.graph.nodes.filter((n) => n.id.startsWith("joint:")).map((n) => n.id);
  if (sources.length === 0) return document;
  const graph: GraphModel = {
    ...document.graph,
    nodes: document.graph.nodes.filter((n) => !sources.includes(n.id)),
    edges: document.graph.edges.filter((e) => !sources.includes(e.source) && !sources.includes(e.target))
  };
  return { ...document, graph, simulation: reconcileSimulationSpec(graph, document.simulation) };
}

/**
 * GIVE A COPULA BLOCK ITS LATENT NODE — the change that makes the graph tell the truth.
 *
 * A copula coupling IS a latent common cause. The engine has always known it: a do() on a coupled node severs
 * that node's coupling, and the comment says why — "the copula is a latent common cause (a bidirected edge),
 * so do(X) cuts that edge at X". But the GRAPH contained no such cause, and `analysis.ts` reads the graph. So
 * the copula opened backdoor paths that identification could not see. Measured on X1→T, X2→Y, T→Y with a
 * coupling on (X1,X2) — neither variable is individually a confounder, so the DAG correctly reports no
 * backdoor path FOR THE GRAPH IT CAN SEE, and is wrong:
 *
 *     DAG's adjustment set   []              truth (do-oracle)  +1.000
 *     AIPW using that set    +3.352          adjust [X1] or [X2] instead:  +1.03 / +1.00
 *
 * A 235% bias, inherited by every estimator, with the structural diagnosis saying "no confounding".
 *
 * The fix is to stop hiding the latent. It becomes a real node — `unobserved`, drawn as the cloud the canvas
 * was ALREADY painting — with a `copula_draw` edge to each member. Structurally an ordinary directed edge, so
 * d-separation works with no new machinery. Generatively it contributes NOTHING: the vine still draws the
 * block as a unit, exactly as a plasmode node IS its data cell. The edge is the STRUCTURE; the vine is the
 * PARAMETER. All three dependence mechanisms now have the same shape.
 *
 * THE APPROXIMATION, stated because it is real: one latent over the block is not exactly d-separation
 * equivalent to a TRUNCATED vine. A depth-1 chain X1–X2–X3 implies X1 ⊥ X3 | X2; one shared latent does not.
 * (The exact structure is a Markov network, which a DAG cannot express.) The error is CONSERVATIVE — it
 * over-asks for adjustment and can never MISS confounding — and over-adjusting for pre-treatment covariates
 * costs efficiency, not unbiasedness. Conservative and representable beats exact and unrepresentable.
 *
 * (A bidirected edge is NOT the alternative it looks like: X1 ↔ X2 ↔ X3 makes X2 a COLLIDER, implying
 *  X1 ⊥ X3 marginally and OPENING on conditioning — the opposite of what a vine chain means, and
 *  anti-conservative. The latent node is the better approximation, which was not obvious.)
 */
export function jointSourceId(block: CopulaBlock): string {
  return `joint:${block.id}`;
}

function centroid(graph: GraphModel, ids: string[]): Point {
  const points = graph.nodes.filter((n) => ids.includes(n.id)).map((n) => n.position);
  if (points.length === 0) return { x: 0, y: 0 };
  const x = points.reduce((s, p) => s + p.x, 0) / points.length;
  const y = points.reduce((s, p) => s + p.y, 0) / points.length;
  return { x, y: y - 1.4 };   // float it above the variables it couples, where the cloud is drawn
}

/** Idempotent: adds the latent node + its `copula_draw` edges, and stamps `source` on the block. */
export function withJointSource(document: GraphDocument, block: CopulaBlock): GraphDocument {
  const sourceId = block.source ?? jointSourceId(block);
  let graph = document.graph;
  if (!graph.nodes.some((n) => n.id === sourceId)) {
    graph = addNode(graph, createNode(sourceId, centroid(graph, block.nodes), { latent: true }));
    graph = updateNode(graph, sourceId, { label: "shared hidden causes" });
  }
  // PRUNE first: a variable dropped from the block must lose its copula_draw edge, or the latent keeps
  // claiming to be a common cause of something it no longer couples — and identification would believe it.
  const members = new Set(block.nodes);
  graph = {
    ...graph,
    edges: graph.edges.filter((e) => !(e.source === sourceId && !members.has(e.target)))
  };
  for (const member of block.nodes) graph = addEdge(graph, sourceId, member, "directed");

  const simulation = reconcileSimulationSpec(graph, {
    ...document.simulation,
    copulaBlocks: (document.simulation.copulaBlocks ?? []).map((b) =>
      b.id === block.id ? { ...b, source: sourceId } : b)
  });
  // The latent carries NO value: the vine draws the members, not a scalar factor. A `constant` root is the
  // honest encoding of "there is a common cause here, and we do not model its value" — and it consumes no
  // rng, so adding it cannot desynchronise the seeded stream.
  simulation.nodes[sourceId] = {
    ...simulation.nodes[sourceId]!,
    distribution: { kind: "constant", value: 0 },
    noise: { kind: "constant", value: 0 },
    intercept: 0
  };
  for (const member of block.nodes) {
    const edge = graph.edges.find((e) => e.source === sourceId && e.target === member && e.kind === "directed");
    if (edge) simulation.edges[edge.id] = { ...defaultEdgeMechanism("copula_draw") };
  }
  return { ...document, graph, simulation };
}

// Gaussian-copula covariates are nodes whose value is drawn from a marginal mapped through a shared
// latent Gaussian source (combiner "copula_marginal"). Their pairwise correlation ≈ loading², where the
// loading is the source→covariate edge coefficient; the residual sd = √(1−loading²) keeps each marginal
// calibrated. These helpers let the UI tune that correlation while moving BOTH together (editing the
// edge coefficient alone would silently break the marginal).

export function copulaCovariateIds(document: GraphDocument): string[] {
  return document.graph.nodes
    .filter((node) => document.simulation.nodes[node.id]?.combiner === "copula_marginal")
    .map((node) => node.id);
}

function loadingEdgeId(document: GraphDocument, covariateId: string): string | null {
  const edge = document.graph.edges.find((candidate) => candidate.target === covariateId && candidate.kind === "directed");
  return edge?.id ?? null;
}

/** Current uniform copula correlation (≈ loading² of the first covariate), or null if no copula. */
export function copulaCorrelation(document: GraphDocument): number | null {
  const ids = copulaCovariateIds(document);
  if (ids.length === 0) return null;
  const edgeId = loadingEdgeId(document, ids[0]!);
  if (!edgeId) return null;
  const lambda = document.simulation.edges[edgeId]?.coefficient ?? 0;
  return Math.min(1, Math.max(0, lambda * lambda));
}

/**
 * Set a uniform pairwise correlation across the copula covariates: every loading → √ρ and every residual
 * sd → √(1−ρ). Exact for symmetric copulas (equal loadings); for a copula with intentionally unequal
 * loadings this flattens them to one shared value (the price of a single slider).
 */
export function setCopulaCorrelation(document: GraphDocument, rho: number): GraphDocument {
  const ids = copulaCovariateIds(document);
  if (ids.length === 0) return document;
  const clamped = Math.min(0.97, Math.max(0, rho));
  const lambda = Math.sqrt(clamped);
  const residualSd = Math.sqrt(Math.max(0, 1 - clamped));
  const edges = { ...document.simulation.edges };
  const nodes = { ...document.simulation.nodes };
  for (const id of ids) {
    const edgeId = loadingEdgeId(document, id);
    if (edgeId && edges[edgeId]) edges[edgeId] = { ...edges[edgeId], coefficient: lambda };
    const node = nodes[id];
    if (node) nodes[id] = { ...node, noise: { kind: "normal", mean: 0, sd: residualSd } };
  }
  return { ...document, simulation: { ...document.simulation, edges, nodes } };
}
