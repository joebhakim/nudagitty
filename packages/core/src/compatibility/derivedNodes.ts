import {
  categoryCandidate,
  findPointMassColumn,
  pointMassColumnName,
  pointMassShare,
  withCategoryDummies,
  withPointMassIndicator
} from "../data/pointMass";
import { registerRuntimeDataset } from "../data/registry";
import {
  addEdge,
  addNode,
  cloneDocument,
  defaultEdgeMechanism,
  normalizeNodeMechanism,
  normalizeVariableModel,
  withGraph
} from "../graph/index";
import { ZERO_NOISE } from "../simulation/specEditing";
import type { LegacyGraphDocument } from "../types";
import { legacyObservedData } from "./observedData";

// ================= the point-mass indicator: the one derived column we build =================
//
// `docs/scope-boundary.md` carries the rule that admits this and rejects everything else:
//
//     Add a derived-column primitive only when the existing modelling vocabulary is STRUCTURALLY INCAPABLE
//     of expressing the thing — not when it is merely convenient.
//
// A point mass is a DISCONTINUITY, and no smooth basis function can represent one. So no edge mechanism we
// have (linear / log_linear / power_law / quadratic / spline) or could add will ever do this job — unlike
// log, sqrt, x², standardize, bin, winsorize, lag or ratio, all of which are re-expressions of the SAME
// variable and belong on an edge or in the user's spreadsheet.
//
// It becomes a NODE rather than a bend in an existing arrow because it is a different causal CONSTRUCT:
// "was this person employed in 1974?" can have different parents and different children from "how much did
// they earn in 1974?". On LaLonde it carries essentially all of the selection signal (logit coefficient
// 1.94–3.26) while the dollar amount carries none (−0.00007). See docs/lalonde-specification.md.

/** Is this node's column a point-mass candidate — i.e. does its data pile up at a single value? */
export function pointMassCandidate(document: LegacyGraphDocument, nodeId: string, at = 0): { column: string; share: number } | null {
  const observed = legacyObservedData(document);
  const col = observed.column(nodeId);
  if (!col || col.dataColumn < 0) return null;
  const ds = observed.resolve(col)?.dataset;
  const column = col.column;
  if (!ds) return null;
  const distinct = new Set(ds.rows.map((r) => r[col.dataColumn])).size;
  if (distinct <= 2) return null;                                          // already binary — nothing to indicate
  // Match an existing indicator by VALUE, not by name — lalonde's is called `u74`, not `re74_is_zero`. And
  // it is only "already handled" once a NODE actually reads it; an unused column helps nobody.
  const existing = findPointMassColumn(ds, column, at);
  const existingIndex = existing ? ds.columns.indexOf(existing) : -1;
  if (existingIndex >= 0) {
    const wired = document.graph.nodes.some((n) => {
      const c = observed.column(n.id);
      return c && c.datasetId === col.datasetId && c.column === existing;
    });
    if (wired) return null;
  }
  const share = pointMassShare(ds, column, at);
  return share > 0 ? { column, share } : null;
}

/**
 * Give a predictor's point mass its own regressor: a new binary NODE, read from a derived data column,
 * fed by the same row-source as the variable it indicates. It arrives UNWIRED — the user decides what it
 * causes, which is the whole reason it is a node and not a hidden basis term.
 */
export function addPointMassIndicator(input: LegacyGraphDocument, nodeId: string, at = 0): LegacyGraphDocument {
  const observed = legacyObservedData(input);
  const col = observed.column(nodeId);
  const node = input.graph.nodes.find((n) => n.id === nodeId);
  if (!col || col.dataColumn < 0 || !node) return input;
  const base = observed.resolve(col)?.dataset;
  const sourceColumn = col.column;
  if (!base || !sourceColumn) return input;

  // Reuse an existing indicator column if the dataset already has one (LaLonde ships `u74`/`u75`); only
  // derive a new one when it genuinely does not. Matched by value, since the name is a convention.
  const existing = findPointMassColumn(base, sourceColumn, at);
  const columnName = existing ?? pointMassColumnName(sourceColumn, at);
  let dataset = base;
  if (!existing) {
    // A derived column lives on the DATASET: extend the document's own copy AND the runtime registry, which
    // is what `table_lookup` resolves through.
    dataset = withPointMassIndicator(base, sourceColumn, { at, name: columnName });
    registerRuntimeDataset(col.dataset, dataset);
  }
  const dataColumn = dataset.columns.indexOf(columnName);
  if (dataColumn < 0) return input;

  // The row-source is whatever feeds the original column — the indicator must be read from the SAME row.
  const legacy = observed.projection.bindings.find((binding) => binding.attachment.id === col.attachmentId);
  const lookupEdge = legacy?.edge;
  if (!lookupEdge) return input;

  const indicatorId = `${nodeId}_is_zero`;
  if (input.graph.nodes.some((n) => n.id === indicatorId)) return input;

  const document = cloneDocument(input);
  if (document.simulation.datasets?.[col.dataset]) document.simulation.datasets[col.dataset] = dataset;

  let graph = addNode(document.graph, {
    id: indicatorId,
    label: `no ${node.label.toLowerCase()}`,
    position: { x: node.position.x, y: node.position.y + 90 },
    roles: { ...node.roles, exposure: false, outcome: false },
    variable: normalizeVariableModel({ ...node.variable, valueType: "binary", unit: "" })
  });
  graph = addEdge(graph, lookupEdge.source, indicatorId, "directed");
  const out = withGraph(document, graph);
  const created = out.graph.edges.find((e) => e.source === lookupEdge.source && e.target === indicatorId)!;
  out.simulation.edges[created.id] = { ...defaultEdgeMechanism("table_lookup"), dataset: col.dataset, dataColumn };
  out.simulation.nodes[indicatorId] = { ...normalizeNodeMechanism(undefined), combiner: "additive", intercept: 0, noise: ZERO_NOISE };
  return out;
}

/** Is this node's column an unordered category that needs dummies? (The OTHER thing edges cannot express.) */
export function categoryIndicatorCandidate(document: LegacyGraphDocument, nodeId: string): { levels: number[] } | null {
  const observed = legacyObservedData(document);
  const col = observed.column(nodeId);
  if (!col || col.dataColumn < 0) return null;
  const ds = observed.resolve(col)?.dataset;
  const column = col.column;
  if (!ds) return null;
  const node = document.graph.nodes.find((n) => n.id === nodeId);
  if (!node || normalizeVariableModel(node.variable).valueType !== "categorical") return null;
  const cand = categoryCandidate(ds, column);
  if (!cand) return null;
  // Already dummied? (a node reading a column that is exactly 1(x == level) for some level)
  const already = document.graph.nodes.some((n) => n.id.startsWith(`${nodeId}_is_`));
  return already ? null : cand;
}

/**
 * k−1 indicator NODES for an unordered categorical, unwired. The omitted (most common) level is the
 * REFERENCE — every other coefficient is read against it, so it is named in the label.
 *
 * A linear mechanism cannot consume an unordered category at all: there is no coefficient you can put on
 * "regimen A / B / C". This is a missing WORD in the vocabulary, like the point-mass indicator — not a
 * missing shortcut. See docs/scope-boundary.md.
 */
export function addCategoryDummies(input: LegacyGraphDocument, nodeId: string): LegacyGraphDocument {
  const observed = legacyObservedData(input);
  const col = observed.column(nodeId);
  const node = input.graph.nodes.find((n) => n.id === nodeId);
  if (!col || col.dataColumn < 0 || !node) return input;
  const base = observed.resolve(col)?.dataset;
  const sourceColumn = col.column;
  if (!base || !sourceColumn) return input;

  const variable = normalizeVariableModel(node.variable);
  const labels: Record<number, string> = {};
  variable.categories.forEach((name, i) => { labels[i] = name.replace(/\W+/g, "_").toLowerCase(); });

  const built = withCategoryDummies(base, sourceColumn, { labels });
  if (!built) return input;
  registerRuntimeDataset(col.dataset, built.dataset);

  const legacy = observed.projection.bindings.find((binding) => binding.attachment.id === col.attachmentId);
  const lookupEdge = legacy?.edge;
  if (!lookupEdge) return input;

  const document = cloneDocument(input);
  if (document.simulation.datasets?.[col.dataset]) document.simulation.datasets[col.dataset] = built.dataset;
  const refLabel = variable.categories[built.reference] ?? String(built.reference);

  let graph = document.graph;
  built.levels.forEach((level, i) => {
    const id = `${nodeId}_is_${level.value}`;
    if (graph.nodes.some((n) => n.id === id)) return;
    graph = addNode(graph, {
      id,
      label: `${variable.categories[level.value] ?? level.value} (vs ${refLabel})`,
      position: { x: node.position.x, y: node.position.y + 90 + i * 70 },
      roles: { ...node.roles, exposure: false, outcome: false },
      variable: normalizeVariableModel({ ...node.variable, valueType: "binary", categories: [], unit: "" })
    });
    graph = addEdge(graph, lookupEdge.source, id, "directed");
  });
  const out = withGraph(document, graph);
  built.levels.forEach((level) => {
    const id = `${nodeId}_is_${level.value}`;
    const created = out.graph.edges.find((e) => e.source === lookupEdge.source && e.target === id);
    if (!created) return;
    out.simulation.edges[created.id] = {
      ...defaultEdgeMechanism("table_lookup"),
      dataset: col.dataset,
      dataColumn: built.dataset.columns.indexOf(level.column)
    };
    out.simulation.nodes[id] = { ...normalizeNodeMechanism(undefined), combiner: "additive", intercept: 0, noise: ZERO_NOISE };
  });
  return out;
}
