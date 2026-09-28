import { addEdge, addNode, createNode, defaultEdgeMechanism, reconcileSimulationSpec, updateNode } from "../../graph/index";
import { gaussianVineFromCorrelation } from "../../stats/copula/gaussian";
import type { CopulaBlock } from "../../stats/copula/types";
import type { GraphModel, Point } from "../../graph/types";
import type { LegacyGraphDocument } from "../../compatibility/types";

/**
 * Set (or clear, with null) the document's copula blocks — the general moderated-vine dependence layer.
 *
 * The JOINT SOURCE is maintained here rather than at the call sites, so no path can create a coupling without
 * its latent node. That is the point: the graph must never again contain a dependence that identification
 * cannot see (see withJointSource).
 */
export function setCopulaBlock(document: LegacyGraphDocument, block: CopulaBlock | null): LegacyGraphDocument {
  const next: LegacyGraphDocument = {
    ...document,
    simulation: { ...document.simulation, copulaBlocks: block ? [block] : undefined }
  };
  return block ? withJointSource(next, block) : withoutJointSources(next);
}

/** Drop every joint-source node and its `copula_draw` edges — the block is gone, so its latent must be too. */
export function withoutJointSources(document: LegacyGraphDocument): LegacyGraphDocument {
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
export function withJointSource(document: LegacyGraphDocument, block: CopulaBlock): LegacyGraphDocument {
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

/**
 * THE ρ SLIDER — rung 1 of the dependence ladder: "Gaussian, one number for every pair".
 *
 * It used to drive the ONE-FACTOR engine, writing a loading λ = √ρ onto each edge and a residual
 * sd = √(1−ρ) onto each node — two objects that had to move together or the marginal broke. That engine is
 * gone (see addCopulaCovariates): the same joint is now an equicorrelated GAUSSIAN VINE, so there is no λ,
 * no residual sd, and no invariant to break. The slider writes a copula, like everything else.
 */
export function copulaCovariateIds(document: LegacyGraphDocument): string[] {
  return document.simulation.copulaBlocks?.[0]?.nodes ?? [];
}

/** Is this block a plain Gaussian vine — i.e. is it ON rung 1/2, where a single ρ knob is meaningful? */
function isPlainGaussian(block: CopulaBlock): boolean {
  return block.edges.every((tree) =>
    tree.every((edge) =>
      edge.components.length === 1 &&
      (edge.components[0]!.family === "gaussian" || edge.components[0]!.family === "independence") &&
      edge.components[0]!.tau.by === null));
}

/**
 * The block's Tree-1 correlation, or null when a single number cannot describe it.
 *
 * Returns null for a Clayton / rotated / mixture / MODERATED block — dragging one knob there would silently
 * overwrite a tail-dependent or regime-switching copula with a Gaussian, which is not a "correlation change",
 * it is a different model. The slider must not be offered where it would destroy something.
 */
export function copulaCorrelation(document: LegacyGraphDocument): number | null {
  const block = document.simulation.copulaBlocks?.[0];
  if (!block || block.nodes.length < 2 || !isPlainGaussian(block)) return null;
  const tau = block.edges[0]?.[0]?.components[0]?.tau.constant ?? 0;
  return Math.sin((Math.PI * tau) / 2);   // Gaussian: ρ = sin(πτ/2)
}

/**
 * Set ONE pairwise correlation across every member — an equicorrelated Gaussian vine.
 *
 * The honest caveat, unchanged from the old implementation: on a block with intentionally UNEQUAL dependence
 * (the rank-1 health-factor blocks, say) this FLATTENS it to a single shared value. That is the price of a
 * single slider, and it is why the ladder has rungs above this one.
 */
export function setCopulaCorrelation(document: LegacyGraphDocument, rho: number): LegacyGraphDocument {
  const block = document.simulation.copulaBlocks?.[0];
  if (!block || block.nodes.length < 2) return document;
  const clamped = Math.min(0.97, Math.max(-0.97, rho));
  const d = block.nodes.length;
  const R = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => (i === j ? 1 : clamped)));
  return setCopulaBlock(document, gaussianVineFromCorrelation(block.id, block.nodes, R, block.source));
}
