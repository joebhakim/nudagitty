import type {
  AnalysisReport,
  CausalEdgeAssertion,
  EdgeMechanism,
  GraphEdge,
  GraphModel,
  GraphNode,
  Point,
  Provenance,
  SimulationResult
} from "@nudagitty/core";
import type { ResultPendingState } from "../../app/workers/useDerivedGraphs";
import type { StatisticalEdgeDisplay } from "./statisticalEdgeDisplay";

/** A pairwise copula coupling to draw on the canvas (a bidirected dependence link). */
export interface CopulaCoupling { id: string; aId: string; bId: string; short: string; label: string }

/** Repeated dataset references beside observed variables, independent of generation. */
export interface DatasetReference { id: string; index: number; name: string; column: string }

/** A shared source rendered as a cloud, or local dataset references for observed row sources.
 *  `sourceId` names the real source node hidden from the canvas along with its source edges. */
export interface JointSourceCloud {
  id: string;
  kind: "copula" | "plasmode" | "distribution";
  nodeIds: string[];
  moderatorIds: string[];
  label: string;
  /** Short mechanism tag shown under the label (e.g. "copula" vs "real rows"). */
  sublabel?: string;
  /** Plasmode only: the real latent source node this cloud replaces on the canvas. */
  sourceId?: string;
}

// Prop shape for the canvas surface. Extracted verbatim from the (now-deleted) legacy
// GraphCanvas so FlowGraphCanvas/FlowGraphCanvasInner keep their exact prop type.
export interface GraphCanvasProps {
  comparison?: {
    document: import("@nudagitty/core").ModelDocument;
    facet: import("@nudagitty/core").ModelFacet;
    onCommit: (document: import("@nudagitty/core").ModelDocument) => void;
    onFacet: (facet: import("@nudagitty/core").ModelFacet) => void;
    onOpen: (nodeId: string, facet: import("@nudagitty/core").ModelFacet, part: import("../modeling/ModelComparisonEditor").ModelPart) => void;
  };
  onValueSource?: (nodeId: string, source: "data" | "dgp") => void;
  documentId: string;
  graph: GraphModel;
  sourceGraph: GraphModel;
  selection: Selection;
  tool: ToolMode;
  edgeSource: string | null;
  analysis: AnalysisReport;
  simulation: SimulationResult;
  edgeMechanisms: Record<string, EdgeMechanism>;
  distributions: Record<string, import("@nudagitty/core").NodeDistributionView>;
  distributionContext: import("@nudagitty/core").DistributionModelContext;
  onDistributionContext: (context: import("@nudagitty/core").DistributionModelContext) => void;
  statisticalEdgeDisplays?: Record<string, StatisticalEdgeDisplay>;
  modulations: ModulationLink[];
  copulaCouplings: CopulaCoupling[];
  jointSources: JointSourceCloud[];
  datasetReferences?: Record<string, DatasetReference>;
  onOpenDataset?: (datasetId: string, column: string) => void;
  hiddenSourceNodeIds?: string[];
  showProvenance: boolean;
  nodeProvenanceById: Map<string, Provenance>;
  edgeProvenanceById: Map<string, Provenance>;
  causalAssertionsByEdgeId: Map<string, CausalEdgeAssertion>;
  relationSemanticsByEdgeId: Map<string, { statistical: boolean; causal: boolean }>;
  causalGraphStatus: "partial" | "working_complete";
  onCausalGraphStatusChange?: (status: "partial" | "working_complete") => void;
  residualVerdicts: Map<string, "ok" | "weak" | "violated">;
  onNoiseClick: (id: string) => void;
  disabledEdgeIds: Set<string>;
  /** Edges that are drawn but contribute NOTHING to generation, because their target replays its data
   *  column. Not the same as disabled — the user never switched these off; the engine just ignores them. */
  inertEdgeIds?: Set<string>;
  highlightedEdges: Map<string, "causal" | "biasing">;
  ancestorIds: Set<string>;
  showNoiseNodes: boolean;
  pending: ResultPendingState;
  onSelect: (selection: Selection) => void;
  /** Mirrors the canvas' shift/marquee selection for graph-scoped operations such as inference. */
  onMultiSelectionChange?: (ids: string[]) => void;
  selectedNodeIds?: string[];
  onAddNode: (point: Point) => void;
  onMoveNode: (id: string, position: Point) => void;
  onNodeClick: (id: string) => void;
  onEdgeClick: (id: string) => void;
  onEdgeControl: (edge: GraphEdge) => void;
  onResample: () => void;
  /** Open the Joint / DGM editor for the confounder joint. Passing a joint source routes to its
   *  mechanism tab; called with no arg (e.g. double-clicking a coupling arc) opens the default tab. */
  onOpenJointLab?: (source?: { id: string; kind: "copula" | "plasmode" | "distribution" }) => void;
  /** Select a coupling arc (single click) so it can be deleted / highlighted. */
  onSelectCoupling?: (id: string) => void;
  /** Multi-select group actions (Shift/Ctrl/Cmd+drag or modifier-click selects ≥2 nodes). */
  onWireMany?: (sourceIds: string[], targetId: string) => void;
  onAdjustMany?: (ids: string[]) => void;
  onCoupleMany?: (ids: string[]) => void;
  onDeleteMany?: (ids: string[]) => void;
}

export type CanvasViewport = { cx: number; cy: number; zoom: number };

export type DragState =
  | { kind: "node"; id: string; offset: Point }
  | { kind: "edge-control"; id: string }
  | { kind: "pan"; pointerId: number; lastPoint: Point; moved: boolean }
  | null;

export type PointerScreenPoint = { clientX: number; clientY: number };

export type EdgeGeometry = { path: string; control: Point; label: Point; start: Point; end: Point; curved: boolean };

export type FlowGraphNodeData = Record<string, unknown> & {
  emNode?: boolean;
  sourceChoice?: import("@nudagitty/core").NodeValueChoice;
  onValueSource?: (nodeId: string, source: "data" | "dgp") => void;
  modelFacets?: { dgp: boolean; analyst: boolean; observed: boolean };
  distribution?: import("@nudagitty/core").NodeDistributionView;
  datasetReference?: DatasetReference;
  onOpenDataset?: (datasetId: string, column: string) => void;
  node: GraphNode;
  selected: boolean;
  edgeSource: boolean;
  ancestor: boolean;
  changed: boolean;
  candidateInstrument: boolean;
  showNoise: boolean;
  showProvenance?: boolean;
  provenance?: "data" | "not-learned" | "fitted" | "authored";
  noiseVerdict?: "ok" | "weak" | "violated";
  onNodeClick: (id: string, event: import("react").MouseEvent) => void;
  onNoiseClick?: (id: string) => void;
};

export type FlowGraphEdgeData = Record<string, unknown> & {
  modelFacets?: { dgp: boolean; analyst: boolean };
  modelLabels?: { dgp: string; analyst: string };
  statisticalDisplay?: import("./statisticalEdgeDisplay").StatisticalEdgeDisplay;
  edge: GraphEdge;
  source: GraphNode;
  target: GraphNode;
  mechanism: EdgeMechanism;
  geometry: EdgeGeometry;
  semantic?: "causal" | "biasing";
  enabled: boolean;
  denseEdges: boolean;
  pinned?: boolean;
  showProvenance?: boolean;
  causalBasis?: import("@nudagitty/core").CausalEdgeAssertion;
  relationSemantics?: { statistical: boolean; causal: boolean };
  /** INERT: drawn, but contributing nothing to generation because its target is replaying its data column.
   *  Distinct from `enabled: false` (which the user switched off deliberately) — this one the user never
   *  chose, and the canvas used to render it as a live `linear coef +1.00`. See core's replay.ts. */
  inert?: boolean;
  onSelect: (id: string) => void;
};

export type ModulationLink = { id: string; gateId: string; sourceId: string; targetId: string; sign: number; coefficient: number };

export type ArrowHeadGeometry = { path: string; base: Point };

export type ToolMode = "select" | "node" | "edge" | "couple";

export type Selection = { kind: "node"; id: string } | { kind: "edge"; id: string } | { kind: "coupling"; id: string } | null;
