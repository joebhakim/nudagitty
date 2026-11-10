import type { EffectKind, GraphModel, ModelDocument, ModelFacet, Point, ViewMode } from "@nudagitty/core";
import { applyModelFacetCommand, projectQuestionSpaceToGraph, resolveDgp, serializeModel } from "@nudagitty/core";
import { create } from "zustand";
import type { BibliographyTopic } from "../../workbench/results/diagnostics/designTypes";
import type { Selection, ToolMode } from "../../workbench/canvas/types";
import { documentMatchesExample } from "../../workbench/examples/identity";
import type { LoadedWorkbenchState } from "../persistence/formats";
import { emptyStateDocument, loadInitialWorkbenchState } from "../persistence/workspace";
import type { ScatterPair } from "../../workbench/results/question/pairs";
import { defaultScatterPair, reconcileScatterPair } from "../../workbench/results/question/pairs";
import type { WorkbenchMode } from "../workbenchMode";

type ScatterPairUpdater = ScatterPair | ((pair: ScatterPair) => ScatterPair);

type WorkbenchStore = {
  document: ModelDocument;
  modelFacet: ModelFacet;
  setModelFacet: (facet: ModelFacet) => void;
  history: ModelDocument[];
  future: ModelDocument[];
  selection: Selection;
  tool: ToolMode;
  edgeSource: string | null;
  viewMode: ViewMode;
  effectKind: EffectKind;
  bibliographyTopic: BibliographyTopic;
  showCausal: boolean;
  showBiasing: boolean;
  showAncestors: boolean;
  showNoiseNodes: boolean;
  workbenchMode: WorkbenchMode;
  basicResultsOpen: boolean;
  activeExampleId: string | null;
  workspaceModified: boolean;
  restoredWorkspace: boolean;
  modelText: string;
  modelDirty: boolean;
  scatterPair: ScatterPair;
  showProvenance: boolean;
  toggleProvenance: () => void;
  // A request to scroll the residual-test panel into view (nonce bumps so re-clicking the same ε re-fires).
  focusResidual: { id: string; nonce: number } | null;
  focusResidualPanel: (id: string) => void;
  focusProbabilityLaw: { id: string; nonce: number } | null;
  modelEditorViews: Record<string, { expanded: string[]; query: string }>;
  setModelEditorView: (key: string, view: { expanded: string[]; query: string }) => void;
  editProbabilityLaw: (id: string) => void;
  commit: (next: ModelDocument) => void;
  undo: () => void;
  redo: () => void;
  replaceGraph: (graph: GraphModel) => void;
  moveNode: (id: string, position: Point) => void;
  setSelection: (selection: Selection | ((selection: Selection) => Selection)) => void;
  setTool: (tool: ToolMode) => void;
  setEdgeSource: (nodeId: string | null) => void;
  setViewMode: (viewMode: ViewMode) => void;
  setEffectKind: (effectKind: EffectKind) => void;
  setBibliographyTopic: (topic: BibliographyTopic) => void;
  setShowCausal: (show: boolean) => void;
  setShowBiasing: (show: boolean) => void;
  setShowAncestors: (show: boolean) => void;
  setShowNoiseNodes: (show: boolean) => void;
  setWorkbenchMode: (mode: WorkbenchMode) => void;
  setBasicResultsOpen: (open: boolean) => void;
  setActiveExampleId: (id: string | null) => void;
  openDocument: (document: ModelDocument, activeExampleId: string | null, workspaceModified: boolean, restoredWorkspace?: boolean) => void;
  dismissRestoredWorkspace: () => void;
  setModelText: (text: string) => void;
  setModelDirty: (dirty: boolean) => void;
  setScatterPair: (pair: ScatterPairUpdater) => void;
};

function commitState(state: WorkbenchStore, next: ModelDocument): Partial<WorkbenchStore> {
  const document = structuredClone(next);
  // Store transactions install intent plus validation only. Commands that fit explicitly already supplied
  // their recomputed materialization; ordinary commits and history navigation never estimate.
  document.materialization = resolveDgp(document, undefined, document.materialization, { mode: "validate" }).materialization;
  return {
    history: [...state.history.slice(-80), state.document],
    future: [],
    document,
    modelText: serializeModel(projectQuestionSpaceToGraph(document.graph, document.analysis)),
    modelDirty: false,
    scatterPair: reconcileScatterPair(document.graph, state.scatterPair, document.analysis),
    workspaceModified: !documentMatchesExample(document, state.activeExampleId),
    restoredWorkspace: false,
  };
}

// The store singleton is imported all over the app, so it must exist SYNCHRONOUSLY. But decoding a share
// link is now async (native DecompressionStream is stream-based). So: seed the store with a cheap empty
// document here, and let main.tsx `await hydrateWorkbenchState()` BEFORE the first render — no flash, no
// loading state, and every module that imports the store still gets it synchronously.
const initialState: LoadedWorkbenchState = { document: emptyStateDocument(), activeExampleId: null, source: "default", workspaceModified: true };
const initialDocument = initialState.document;

/** Resolve the real initial state (hash link / localStorage / default example) and install it. */
export async function hydrateWorkbenchState(): Promise<void> {
  let loaded: LoadedWorkbenchState;
  try {
    loaded = await loadInitialWorkbenchState();
  } catch {
    return; // keep the seeded empty document rather than failing to boot
  }
  useWorkbenchStore.setState({
    document: loaded.document,
    activeExampleId: loaded.activeExampleId,
    workspaceModified: loaded.workspaceModified,
    restoredWorkspace: loaded.source === "local" && loaded.workspaceModified,
    modelText: serializeModel(projectQuestionSpaceToGraph(loaded.document.graph, loaded.document.analysis)),
    modelDirty: false,
    scatterPair: defaultScatterPair(loaded.document.graph, loaded.document.analysis),
    history: [],
    future: []
  });
}

export const useWorkbenchStore = create<WorkbenchStore>((set, get) => ({
  document: initialDocument,
  modelFacet: "analyst",
  setModelFacet: modelFacet => set({ modelFacet }),
  history: [],
  future: [],
  selection: null,
  tool: "select",
  edgeSource: null,
  viewMode: "normal",
  effectKind: "total",
  bibliographyTopic: "sem",
  showCausal: true,
  showBiasing: true,
  showAncestors: true,
  showNoiseNodes: true, // ε disturbance satellites are always shown now (they carry the residual-check light)
  // Demo (basic) mode is hidden for now — default to pro; the toggle is not rendered.
  workbenchMode: "pro",
  basicResultsOpen: true,
  activeExampleId: initialState.activeExampleId,
  workspaceModified: initialState.workspaceModified,
  restoredWorkspace: false,
  modelText: serializeModel(projectQuestionSpaceToGraph(initialDocument.graph, initialDocument.analysis)),
  modelDirty: false,
  scatterPair: defaultScatterPair(initialDocument.graph, initialDocument.analysis),
  showProvenance: false,
  toggleProvenance: () => set((state) => ({ showProvenance: !state.showProvenance })),
  focusResidual: null,
  focusResidualPanel: (id: string) => set((state) => ({ focusResidual: { id, nonce: (state.focusResidual?.nonce ?? 0) + 1 } })),
  focusProbabilityLaw: null,
  modelEditorViews: {},
  setModelEditorView: (key, view) => set(state => ({ modelEditorViews: { ...state.modelEditorViews, [key]: view } })),
  editProbabilityLaw: (id) => set((state) => ({
    selection: { kind: "node", id },
    tool: "select",
    edgeSource: null,
    focusProbabilityLaw: { id, nonce: (state.focusProbabilityLaw?.nonce ?? 0) + 1 }
  })),
  commit: (next) => set((state) => commitState(state, next)),
  undo: () => set((state) => {
    const previous = state.history.at(-1);
    if (!previous) return {};
    return {
      history: state.history.slice(0, -1),
      future: [state.document, ...state.future],
      document: previous,
      modelText: serializeModel(projectQuestionSpaceToGraph(previous.graph, previous.analysis)),
      modelDirty: false,
      scatterPair: reconcileScatterPair(previous.graph, state.scatterPair, previous.analysis),
      workspaceModified: !documentMatchesExample(previous, state.activeExampleId),
      restoredWorkspace: false
    };
  }),
  redo: () => set((state) => {
    const next = state.future[0];
    if (!next) return {};
    return {
      history: [...state.history, state.document],
      future: state.future.slice(1),
      document: next,
      modelText: serializeModel(projectQuestionSpaceToGraph(next.graph, next.analysis)),
      modelDirty: false,
      scatterPair: reconcileScatterPair(next.graph, state.scatterPair, next.analysis),
      workspaceModified: !documentMatchesExample(next, state.activeExampleId),
      restoredWorkspace: false
    };
  }),
  replaceGraph: (graph) => {
    const current = get().document;
    const result = applyModelFacetCommand(current, "analyst", { kind: "replace_graph", graph });
    if (result.ok && result.changed) get().commit(result.document);
  },
  moveNode: (id, position) => set(state => {
    const current = state.document;
    const node = current.graph.nodes.find(node => node.id === id);
    if (!node || !Number.isFinite(position.x) || !Number.isFinite(position.y)
      || node.position.x === position.x && node.position.y === position.y) return {};
    // Layout is shared by the two model facets. It needs history and autosave, but no
    // resolver transaction, dataset clone, fit invalidation, or new analysis inputs.
    const document = { ...current, updatedAt: new Date().toISOString(), graph: { ...current.graph,
      nodes: current.graph.nodes.map(node => node.id === id ? { ...node, position: { ...position } } : node)
    } };
    return {
      document, history: [...state.history.slice(-80), current], future: [],
      modelText: serializeModel(projectQuestionSpaceToGraph(document.graph, document.analysis)),
      modelDirty: false, workspaceModified: !documentMatchesExample(document, state.activeExampleId), restoredWorkspace: false
    };
  }),
  setSelection: (selection) => set((state) => ({
    selection: typeof selection === "function" ? selection(state.selection) : selection
  })),
  setTool: (tool) => set({ tool }),
  setEdgeSource: (edgeSource) => set({ edgeSource }),
  setViewMode: (viewMode) => set({ viewMode }),
  setEffectKind: (effectKind) => set({ effectKind }),
  setBibliographyTopic: (bibliographyTopic) => set({ bibliographyTopic }),
  setShowCausal: (showCausal) => set({ showCausal }),
  setShowBiasing: (showBiasing) => set({ showBiasing }),
  setShowAncestors: (showAncestors) => set({ showAncestors }),
  setShowNoiseNodes: (showNoiseNodes) => set({ showNoiseNodes }),
  setWorkbenchMode: (workbenchMode) => set({ workbenchMode }),
  setBasicResultsOpen: (basicResultsOpen) => set({ basicResultsOpen }),
  setActiveExampleId: (activeExampleId) => set({ activeExampleId }),
  openDocument: (document, activeExampleId, workspaceModified, restoredWorkspace = false) => set({
    modelFacet: "analyst",
    modelEditorViews: {},
    document: structuredClone(document),
    activeExampleId,
    workspaceModified,
    restoredWorkspace,
    history: [],
    future: [],
    selection: null,
    focusProbabilityLaw: null,
    modelText: serializeModel(projectQuestionSpaceToGraph(document.graph, document.analysis)),
    modelDirty: false,
    scatterPair: defaultScatterPair(document.graph, document.analysis)
  }),
  dismissRestoredWorkspace: () => set({ restoredWorkspace: false }),
  setModelText: (modelText) => set({ modelText }),
  setModelDirty: (modelDirty) => set({ modelDirty }),
  setScatterPair: (pair) => set((state) => ({
    scatterPair: typeof pair === "function" ? pair(state.scatterPair) : pair
  }))
}));
