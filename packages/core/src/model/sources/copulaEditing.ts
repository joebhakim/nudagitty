import { simpleEdge } from "../../stats/copula/vine";
import type { CopulaBlock, MixtureEdge } from "../../stats/copula/types";

// Editing copula couplings from the DAG canvas. A coupling is a Tree-1 (direct) pair-copula between
// two root covariates. A D-vine's Tree 1 is a PATH over the variables, so the set of drawn couplings
// must form a "linear forest" (every node degree ≤ 2, no cycle) to be realizable — otherwise the
// caller should defer to the Joint Lab. These helpers add/remove a coupling and rebuild the depth-1
// vine order so every coupled pair is adjacent. Conditional (depth > 1) trees are a Joint-Lab feature
// and are NOT preserved here (the canvas is a direct-coupling tool); each direct coupling's copula IS
// preserved by node-pair across the reorder.

const SEP = "\u0000";
const pairKey = (a: string, b: string) => (a < b ? `${a}${SEP}${b}` : `${b}${SEP}${a}`);
const splitKey = (k: string) => k.split(SEP) as [string, string];

/** The Tree-1 direct couplings a block encodes: every non-independence Tree-1 edge, by node pair. */
export function blockCouplings(block: CopulaBlock): Array<{ a: string; b: string; edge: MixtureEdge }> {
  const out: Array<{ a: string; b: string; edge: MixtureEdge }> = [];
  const tree1 = block.edges[0] ?? [];
  for (let e = 0; e < tree1.length; e += 1) {
    const edge = tree1[e]!;
    const c0 = edge.components[0];
    if (!c0 || c0.family === "independence") continue;
    const a = block.nodes[block.order[e]!], b = block.nodes[block.order[e + 1]!];
    if (a && b) out.push({ a, b, edge });
  }
  return out;
}

/**
 * Order `nodeIds` into a D-vine path so every coupled pair is adjacent, or `null` if the couplings
 * are not a linear forest (a node with 3+ couplings, or a cycle) — a single D-vine Tree 1 cannot
 * realize that. Coupled path-components are laid end-to-end and isolated nodes appended; the joins
 * between them become independence edges.
 */
export function couplingOrder(nodeIds: string[], couplings: Array<{ a: string; b: string }>): number[] | null {
  const index = new Map(nodeIds.map((id, i) => [id, i]));
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const { a, b } of couplings) {
    if (a === b || !index.has(a) || !index.has(b)) continue;
    adj.get(a)!.push(b);
    adj.get(b)!.push(a);
  }
  for (const id of nodeIds) if (adj.get(id)!.length > 2) return null; // degree > 2 ⇒ not a path
  const visited = new Set<string>();
  const order: string[] = [];
  const walk = (start: string) => {
    let prev: string | null = null;
    let cur: string | null = start;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      order.push(cur);
      const next: string | null = adj.get(cur)!.find((n) => n !== prev && !visited.has(n)) ?? null;
      prev = cur;
      cur = next;
    }
  };
  for (const id of nodeIds) if (!visited.has(id) && adj.get(id)!.length <= 1) walk(id); // paths + isolated
  for (const id of nodeIds) if (!visited.has(id)) return null;                          // leftover ⇒ a cycle
  return order.map((id) => index.get(id)!);
}

function buildBlock(id: string, nodeIds: string[], order: number[], edges: Map<string, MixtureEdge>): CopulaBlock {
  const tree1: MixtureEdge[] = [];
  for (let e = 0; e < order.length - 1; e += 1) {
    const a = nodeIds[order[e]!]!, b = nodeIds[order[e + 1]!]!;
    tree1.push(edges.get(pairKey(a, b)) ?? simpleEdge("independence", 0));
  }
  return { id, nodes: nodeIds, order, depth: 1, edges: [tree1] };
}

export type CouplingResult = { ok: true; block: CopulaBlock } | { ok: false; reason: string };

/** Add (or replace) a coupling between two root covariates; rebuilds the depth-1 vine over `nodeIds`. */
export function withCoupling(
  block: CopulaBlock | null,
  nodeIds: string[],
  aId: string,
  bId: string,
  edge: MixtureEdge,
  blockId = "cov"
): CouplingResult {
  if (aId === bId) return { ok: false, reason: "Pick two different variables to couple." };
  if (!nodeIds.includes(aId) || !nodeIds.includes(bId)) return { ok: false, reason: "Couplings connect two root covariates (confounders)." };
  const edges = new Map<string, MixtureEdge>();
  if (block) for (const c of blockCouplings(block)) if (nodeIds.includes(c.a) && nodeIds.includes(c.b)) edges.set(pairKey(c.a, c.b), c.edge);
  edges.set(pairKey(aId, bId), edge);
  const couplings = [...edges.keys()].map((k) => { const [a, b] = splitKey(k); return { a, b }; });
  const order = couplingOrder(nodeIds, couplings);
  if (!order) return { ok: false, reason: "The canvas lays couplings out as a D-vine path — this one can't be (a variable would need 3+ couplings, or they'd form a loop). Use the Joint Lab for richer structure." };
  return { ok: true, block: buildBlock(blockId, nodeIds, order, edges) };
}

/** Remove a coupling; returns the rebuilt block, or `null` if no couplings remain (drop the block). */
export function withoutCoupling(block: CopulaBlock, nodeIds: string[], aId: string, bId: string): CopulaBlock | null {
  const edges = new Map<string, MixtureEdge>();
  for (const c of blockCouplings(block)) if (nodeIds.includes(c.a) && nodeIds.includes(c.b)) edges.set(pairKey(c.a, c.b), c.edge);
  edges.delete(pairKey(aId, bId));
  if (edges.size === 0) return null;
  const couplings = [...edges.keys()].map((k) => { const [a, b] = splitKey(k); return { a, b }; });
  const order = couplingOrder(nodeIds, couplings) ?? nodeIds.map((_, i) => i);
  return buildBlock(block.id, nodeIds, order, edges);
}
