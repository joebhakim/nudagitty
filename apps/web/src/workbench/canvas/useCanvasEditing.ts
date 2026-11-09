import type { AnalysisPlan, LegacyGraphDocument, ModelDocument, NodeRoleFlags, Point } from "@nudagitty/core";
import {
  addEdge,
  addNode,
  createNewNodeId,
  createNode,
  deleteEdge,
  deleteNode,
  edgeId,
  findNode,
  isExogenous,
  reconcileAnalysisOutcomeModel,
  renameAnalysisNode,
  renameNode,
  setNodeRole,
  simpleEdge,
  upsertEdge,
  withCoupling,
  withoutCoupling,
  withQuestionMembership
} from "@nudagitty/core";
import { useCallback, useMemo, useState } from "react";
import { trackAnalyticsEvent } from "../../app/telemetry/analytics";
import { useModelCommands } from "../../app/useModelCommands";
import { useWorkbenchStore } from "../../app/state/workbenchStore";
import type { CopulaCoupling } from "./types";

// Order-independent id for a coupling arc, so canvas selection matches regardless of vine direction.
function couplingId(blockId: string, a: string, b: string): string {
  return `${blockId}:${[a, b].sort().join("~")}`;
}
/** Canvas selection and graph edits share one command boundary and one pending-edge state. */
export function useCanvasEditing(
  authoringDocument: ModelDocument,
  document: LegacyGraphDocument,
  focusedPlan: AnalysisPlan,
  focusedQuestion: { treatments: string[]; outcome: string },
  updateFocusedPlan: (plan: AnalysisPlan) => void
) {
  const facet = useWorkbenchStore(state => state.modelFacet);
  const { commitCommands, commitCopulaBlock } = useModelCommands(facet);
  const selection = useWorkbenchStore(state => state.selection);
  const edgeSource = useWorkbenchStore(state => state.edgeSource);
  const setEdgeSource = useWorkbenchStore(state => state.setEdgeSource);
  const setSelection = useWorkbenchStore(state => state.setSelection);
  const replaceGraph = useCallback((graph: typeof document.graph) => commitCommands([{ kind: "replace_graph", graph }]), [commitCommands]);
  const focusResidualPanel = useWorkbenchStore(state => state.focusResidualPanel);

  const [couplingHint, setCouplingHint] = useState<string | null>(null);

  // Copula couplings (Tree-1 direct pairs) surfaced as bidirected arcs on the canvas.
  const copulaCouplings = useMemo<CopulaCoupling[]>(() => {
    const out: CopulaCoupling[] = [];
    for (const block of document.simulation.copulaBlocks ?? []) {
      const t1 = block.edges[0] ?? [];
      for (let e = 0; e < t1.length; e += 1) {
        const c0 = t1[e]?.components[0];
        if (!c0 || c0.family === "independence") continue;
        const moderated = c0.tau.by !== null;
        const tau = moderated ? null : c0.tau.constant;
        if (tau !== null && Math.abs(tau) < 0.03) continue;
        const aId = block.nodes[block.order[e]!]!, bId = block.nodes[block.order[e + 1]!]!;
        out.push({ id: couplingId(block.id, aId, bId), aId, bId, short: moderated ? "τ~" : (tau! >= 0 ? "+" : "") + tau!.toFixed(2), label: `copula ${c0.family}${moderated ? " (moderated)" : ` · τ ${tau!.toFixed(2)}`}` });
      }
    }
    return out;
  }, [document.simulation.copulaBlocks]);

  // Root covariates (confounders) — the nodes a copula block may couple: roots that aren't the
  // exposure/outcome/latent. Mirrors CopulaBlockEditor.rootCovariates so canvas + Joint Lab agree.
  // EXOGENOUS, not "parentless": a coupled variable now has a parent — its own joint source — and is still
  // exogenous. Using the naive test here would drop every coupled variable out of the Couple tool and the
  // joint editor the moment its block gained a latent. See isExogenous.
  const rootCovariateIds = useMemo(() => document.graph.nodes
    .filter((node) => isExogenous(document.graph, document.simulation, node.id) && !node.roles.exposure && !node.roles.outcome && !node.roles.latent)
    .map((node) => node.id), [document]);

  const createOrSelectCoupling = useCallback((target: string) => {
    if (!rootCovariateIds.includes(target)) {
      setCouplingHint("Couplings connect two root covariates (confounders). Pick one of those.");
      setEdgeSource(null);
      return;
    }
    if (!edgeSource) { setEdgeSource(target); setCouplingHint(null); return; }
    if (edgeSource === target) { setEdgeSource(null); return; }
    const block = document.simulation.copulaBlocks?.[0] ?? null;
    const result = withCoupling(block, rootCovariateIds, edgeSource, target, simpleEdge("gaussian", 0.4));
    setEdgeSource(null);
    if (!result.ok) { setCouplingHint(result.reason); return; }
    setCouplingHint(null);
    trackAnalyticsEvent("graph_action", { action: "add_coupling" });
    commitCopulaBlock(result.block);
    setSelection({ kind: "coupling", id: couplingId(result.block.id, edgeSource, target) });
  }, [commitCopulaBlock, document, edgeSource, rootCovariateIds, setEdgeSource, setSelection]);

  const selectCoupling = useCallback((id: string) => setSelection({ kind: "coupling", id }), [setSelection]);

  const deleteCouplingById = useCallback((id: string) => {
    const block = document.simulation.copulaBlocks?.[0];
    const coupling = copulaCouplings.find((c) => c.id === id);
    if (!block || !coupling) return;
    commitCopulaBlock(withoutCoupling(block, rootCovariateIds, coupling.aId, coupling.bId));
    setSelection(null);
  }, [commitCopulaBlock, copulaCouplings, document, rootCovariateIds, setSelection]);

  // Multi-select group actions (from the canvas action bar). Each folds into ONE commit.
  const wireManyToTarget = useCallback((sourceIds: string[], targetId: string) => {
    let graph = document.graph;
    const existing = new Set(graph.edges.map((edge) => edge.id));
    const added: string[] = [];
    for (const source of sourceIds) {
      if (source === targetId || !graph.nodes.some((node) => node.id === source)) continue;
      const id = edgeId(source, targetId, "directed");
      graph = upsertEdge(graph, { id, source, target: targetId, kind: "directed" });
      if (!existing.has(id)) added.push(id);
    }
    if (added.length === 0) return;
    commitCommands([
      { kind: "replace_graph", graph },
      ...added.map((edgeId) => ({ kind: "set_relation_semantics" as const, edgeId, statistical: true, causal: true }))
    ]);
  }, [commitCommands, document.graph]);

  const adjustMany = useCallback((ids: string[]) => {
    const eligible = ids.filter((id) => {
      const node = authoringDocument.graph.nodes.find((candidate) => candidate.id === id);
      return node && !node.roles.latent && !focusedQuestion.treatments.includes(id) && focusedQuestion.outcome !== id;
    });
    if (eligible.length === 0) return;
    const existing = focusedPlan.view.kind === "adjusted" ? focusedPlan.view.covariates : [];
    const present = new Set(existing.map((covariate) => covariate.nodeId));
    const covariates = [
      ...existing,
      ...eligible.filter((id) => !present.has(id)).map((nodeId) => ({
        nodeId,
        encoding: { kind: "native" as const }
      }))
    ];
    updateFocusedPlan({
      ...focusedPlan,
      outcomeModelSpec: reconcileAnalysisOutcomeModel(
        focusedPlan.outcomeModelSpec,
        authoringDocument.graph,
        focusedQuestion,
        covariates
      ),
      view: { kind: "adjusted", covariates }
    });
  }, [authoringDocument.graph.nodes, focusedPlan, focusedQuestion, updateFocusedPlan]);

  const deleteMany = useCallback((ids: string[]) => {
    let graph = document.graph;
    for (const id of ids) graph = deleteNode(graph, id);
    replaceGraph(graph);
  }, [document.graph, replaceGraph]);

  const coupleMany = useCallback((ids: string[]) => {
    const couplable = ids.filter((id) => rootCovariateIds.includes(id));
    if (couplable.length < 2) { setCouplingHint("Grouping into a shared cloud needs ≥2 root covariates (not the exposure/outcome)."); return; }
    let block = document.simulation.copulaBlocks?.[0] ?? null;
    for (let i = 0; i < couplable.length - 1; i += 1) {
      const result = withCoupling(block, rootCovariateIds, couplable[i]!, couplable[i + 1]!, simpleEdge("gaussian", 0.4));
      if (result.ok) block = result.block;
    }
    if (block) commitCopulaBlock(block);
  }, [commitCopulaBlock, document, rootCovariateIds, setCouplingHint]);

  const deleteNodeById = useCallback((nodeId: string) => {
    const graph = deleteNode(document.graph, nodeId);
    setSelection(null);
    replaceGraph(graph);
  }, [document.graph, replaceGraph]);

  const deleteEdgeById = useCallback((edgeId: string) => {
    setSelection(null);
    replaceGraph(deleteEdge(document.graph, edgeId));
  }, [document.graph, replaceGraph]);

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    if (selection.kind === "node") {
      deleteNodeById(selection.id);
      return;
    }
    if (selection.kind === "coupling") {
      deleteCouplingById(selection.id);
      return;
    }
    deleteEdgeById(selection.id);
  }, [deleteCouplingById, deleteEdgeById, deleteNodeById, selection]);

  const toggleRole = useCallback((nodeId: string, role: keyof NodeRoleFlags) => {
    const node = findNode(authoringDocument.graph, nodeId);
    if (!node) return;
    if (role === "exposure" || role === "outcome") {
      const field = role === "exposure" ? "exposureCandidates" : "outcomeCandidates";
      const included = authoringDocument.analysis.questionSpace[field].includes(nodeId);
      commitCommands([{
        kind: "update_analysis",
        analysis: withQuestionMembership(authoringDocument.analysis, nodeId, role, !included)
      }]);
      return;
    }
    if (role === "adjusted") {
      if (node.roles.latent || focusedQuestion.treatments.includes(nodeId) || focusedQuestion.outcome === nodeId) return;
      const current = focusedPlan.view.kind === "adjusted" ? focusedPlan.view.covariates : [];
      const present = current.some((item) => item.nodeId === nodeId);
      const covariates = present
        ? current.filter((item) => item.nodeId !== nodeId)
        : [...current, {
          nodeId,
          encoding: node.variable.adjustment.method === "bins"
            ? { kind: "bins" as const, cutpoints: [...node.variable.adjustment.cutpoints] }
            : { kind: "native" as const }
        }];
      updateFocusedPlan({
        ...focusedPlan,
        outcomeModelSpec: reconcileAnalysisOutcomeModel(
          focusedPlan.outcomeModelSpec,
          authoringDocument.graph,
          focusedQuestion,
          covariates
        ),
        view: covariates.length > 0
          ? { kind: "adjusted", covariates }
          : { kind: "crude" }
      });
      return;
    }
    if (role === "instrument") {
      updateFocusedPlan({
        ...focusedPlan,
        view: focusedPlan.view.kind === "instrumental" && focusedPlan.view.instrument === nodeId
          ? { kind: "crude" }
          : { kind: "instrumental", instrument: nodeId }
      });
      return;
    }
    replaceGraph(setNodeRole(authoringDocument.graph, nodeId, role, !node.roles[role]));
  }, [authoringDocument.analysis, authoringDocument.graph, commitCommands, focusedPlan, focusedQuestion, replaceGraph, updateFocusedPlan]);

  const renameNodeById = useCallback((nodeId: string) => {
    const nextId = window.prompt("Rename variable", nodeId);
    if (!nextId) return;
    const graph = renameNode(document.graph, nodeId, nextId);
    const renamed = graph.nodes.find((node) => node.label === nextId || node.id === nextId);
    setSelection((current) => current?.kind === "node" && current.id === nodeId ? (renamed ? { kind: "node", id: renamed.id } : null) : current);
    const nextIdResolved = renamed?.id;
    if (!nextIdResolved) return;
    commitCommands([
      { kind: "replace_graph", graph },
      { kind: "update_analysis", analysis: renameAnalysisNode(authoringDocument.analysis, nodeId, nextIdResolved) }
    ]);
  }, [authoringDocument.analysis, commitCommands, document.graph]);

  const renameSelectedNode = useCallback(() => {
    if (selection?.kind !== "node") return;
    renameNodeById(selection.id);
  }, [renameNodeById, selection]);

  const addNodeAt = useCallback((point: Point) => {
    const id = createNewNodeId(document.graph);
    const graph = addNode(document.graph, createNode(id, point));
    trackAnalyticsEvent("graph_action", { action: "add_node" });
    setSelection({ kind: "node", id });
    replaceGraph(graph);
  }, [document.graph, replaceGraph]);

  const selectNode = useCallback((id: string) => {
    setSelection({ kind: "node", id });
  }, []);

  // Clicking a disturbance (ε) satellite selects the node AND scrolls its residual-test panel into view.
  const selectNoiseNode = useCallback((id: string) => {
    setSelection({ kind: "node", id });
    focusResidualPanel(id);
  }, [focusResidualPanel]);

  const selectEdge = useCallback((id: string) => {
    setSelection({ kind: "edge", id });
  }, []);

  const createOrSelectEdge = useCallback((target: string) => {
    if (!edgeSource) {
      setEdgeSource(target);
      return;
    }
    if (edgeSource === target) {
      setEdgeSource(null);
      return;
    }
    const id = edgeId(edgeSource, target, "directed");
    selectEdge(id);
    setEdgeSource(null);
    if (document.graph.edges.some((edge) => edge.id === id)) return;
    const graph = addEdge(document.graph, edgeSource, target, "directed");
    trackAnalyticsEvent("graph_action", { action: "add_edge" });
    commitCommands([
      { kind: "replace_graph", graph },
      { kind: "set_relation_semantics", edgeId: id, statistical: true, causal: true }
    ]);
  }, [commitCommands, document.graph, edgeSource, selectEdge]);

  const setRelationSemantics = useCallback((edgeId: string, statistical: boolean, causal: boolean) => {
    commitCommands([{ kind: "set_relation_semantics", edgeId, statistical, causal }]);
  }, [commitCommands]);
  return {
    copulaCouplings,
    rootCovariateIds,
    createOrSelectCoupling,
    selectCoupling,
    deleteCouplingById,
    wireManyToTarget,
    adjustMany,
    deleteMany,
    coupleMany,
    deleteNodeById,
    deleteEdgeById,
    deleteSelection,
    toggleRole,
    renameNodeById,
    renameSelectedNode,
    addNodeAt,
    selectNode,
    selectNoiseNode,
    selectEdge,
    createOrSelectEdge,
    setRelationSemantics,
    couplingHint,
    setCouplingHint
  };
}
