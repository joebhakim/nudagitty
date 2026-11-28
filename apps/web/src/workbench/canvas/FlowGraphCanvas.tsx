import { ManualEmCanvas } from "../modeling/ManualEm";
import { nodeValueChoice } from "@nudagitty/core";
import { NodeSourceToggle } from "../modeling/NodeSourceToggle";
import { NodeDistributionGraphic } from "../distributions/NodeDistribution";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  applyNodeChanges,
  useReactFlow,
  useStore
} from "@xyflow/react";
import type {
  Edge as FlowEdge,
  EdgeProps as FlowEdgeProps,
  Node as FlowNode,
  NodeChange,
  NodeProps as FlowNodeProps
} from "@xyflow/react";
import { candidateInstruments, createNode, normalizeEdgeMechanism, normalizeVariableModel, modelEdgeFacets, modelNodeFacets, modelFacetDocument } from "@nudagitty/core";
import type { EdgeMechanism, EdgeMechanismKind, GraphEdge, GraphNode } from "@nudagitty/core";
import { clamp, formatSignedValue, formatValue } from "../../shared/formatting";
import { FLOW_NODE_CENTER_X, FLOW_NODE_CENTER_Y, FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH, NODE_DISTRIBUTION_PLOT_HEIGHT, NODE_DISTRIBUTION_PLOT_WIDTH, NODE_DISTRIBUTION_PLOT_X, NODE_DISTRIBUTION_PLOT_Y, PENTAGON_POINTS } from "./constants";
import type { FlowGraphEdgeData, FlowGraphNodeData, ModulationLink } from "./types";
import {
  arrowHeadGeometry,
  edgeGeometry,
  edgeMechanismDisplayStrength,
  edgeVisibleStrokePath,
  flowEdgeClassName,
  flowNodePositionToGraphPoint,
  graphPointToFlowPoint,
  nodeBoundaryPoint,
  unitVector
} from "./edgeGeometry";
import { graphViewportSignature } from "../../app/workers/graphSignatures";
import { functionGlyphPath, mechanismLabel } from "../editing/mechanisms";
import { resultPendingActive, resultPendingShortLabel } from "../results/comparison/relationSummary";
import { PendingChip } from "../../shared/controls/index";
import { useMediaQuery } from "../../shared/useMediaQuery";
import type { JointSourceCloud, CopulaCoupling, GraphCanvasProps } from "./types";
import { MultiSelectBar } from "./MultiSelectBar";
import { GraphLegend } from "./GraphLegend";
import { ModelJunctions, modelJunctionPoint } from "../modeling/ModelJunctions";
import { hasModelJunction, modelEdgeLabel } from "../modeling/modelSummary";

const FLOW_NODE_TYPES = { graphNode: FlowGraphNode, copulaCloud: FlowCopulaCloudNode };
const FLOW_EDGE_TYPES = { graphEdge: FlowGraphEdge };

type FlowGraphNode = FlowNode<FlowGraphNodeData, "graphNode">;
type FlowCloudNode = FlowNode<{ label: string; sublabel?: string; kind: "copula" | "plasmode" | "distribution"; onEdit?: () => void; nodeCount: number }, "copulaCloud">;
type AnyFlowNode = FlowGraphNode | FlowCloudNode;
type FlowGraphEdge = FlowEdge<FlowGraphEdgeData, "graphEdge">;

const CLOUD_NODE_W = 168;
const CLOUD_NODE_H = 112;

// A "joint source" rendered as a real (synthetic) node via the node engine: a cloud shape instead of a
// circle/square, ~3× a normal node. It's a VIEW (id "cloud:…", not in the model graph, non-draggable);
// its position tracks the coupled covariates. Both mechanisms use it — a COPULA block (parametric) or a
// PLASMODE row-source (empirical, the real latent node hidden behind it). Click → the Joint / DGM editor.
function FlowCopulaCloudNode(props: FlowNodeProps<FlowCloudNode>) {
  const { label, sublabel, kind, onEdit } = props.data;
  const title = kind === "distribution" ? `${sublabel} — jointly generated variables. This source groups generation; it does not assert a causal relationship. Click to inspect the fitted distribution.` : kind === "plasmode"
    ? `${label} — these variables come from the same real rows (a plasmode source), so their joint is exact. Click to edit it in the Joint / DGM editor.`
    : `${label} — the latent common cause these variables share (a copula block, the ↔ / bidirected structure). Click to edit it in the Joint / DGM editor.`;
  return (
    <div className={`copula-cloud-node copula-cloud-node--${kind}`} onClick={onEdit ? (event) => { event.stopPropagation(); onEdit(); } : undefined} title={title}>
      <svg viewBox="0 0 640 512" className="copula-cloud-node-svg" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <path className="copula-cloud-shape" d="M537.6 226.6c4.1-10.7 6.4-22.4 6.4-34.6 0-53-43-96-96-96-19.7 0-38.1 6-53.3 16.2C367 64.2 315.3 32 256 32c-88.4 0-160 71.6-160 160 0 2.7 .1 5.4 .2 8.1C40.2 219.8 0 273.2 0 336c0 79.5 64.5 144 144 144h368c70.7 0 128-57.3 128-128 0-61.9-44-113.6-102.4-125.4z" />
      </svg>
      <span className="copula-cloud-node-label">{label}</span>
      {sublabel ? <span className="copula-cloud-node-sublabel">{sublabel}</span> : null}
    </div>
  );
}

export function FlowGraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <FlowGraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function FlowGraphCanvasInner(props: GraphCanvasProps) {
  const flow = useReactFlow<FlowGraphNode, FlowGraphEdge>();
  const panZoom = useStore((state) => state.panZoom);
  const touchScrollViewport = useMediaQuery("(max-width: 700px)");
  const frameRef = useRef<HTMLDivElement | null>(null);
  const fittedViewportKey = useRef("");
  const nodesById = useMemo(() => new Map(props.graph.nodes.map((node) => [node.id, node])), [props.graph.nodes]);
  const denseEdges = props.graph.edges.length > 7;
  const modelFacets = useMemo(() => props.comparison ? modelEdgeFacets(props.comparison.document) : undefined, [props.comparison?.document]);
  const nodeFacets = useMemo(() => props.comparison ? modelNodeFacets(props.comparison.document) : undefined, [props.comparison?.document]);
  const generator = useMemo(() => props.comparison ? modelFacetDocument(props.comparison.document, "dgp") : undefined, [props.comparison?.document]);
  const emNodeIds = useMemo(() => new Set(props.comparison?.document.scenario.runBindings?.flatMap(b => b.em?.nodeIds ?? []) ?? []), [props.comparison?.document.scenario.runBindings]);
  const viewportSignature = useMemo(() => graphViewportSignature(props.graph), [props.graph]);
  // Structural "this could be an IV!" hint — advisory; never assigns the role.
  const candidateInstrumentIds = useMemo(() => new Set(candidateInstruments(props.graph)), [props.graph]);
  // Selection is owned by our click/marquee handlers and read into each node's `selected`.
  // React Flow selection changes are ignored below. `wireArmed` = the pick-a-target step.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  useEffect(() => { if (props.selectedNodeIds) setSelectedIds(new Set(props.selectedNodeIds)); }, [props.selectedNodeIds]);
  const [wireArmed, setWireArmed] = useState(false);
  const selectedRef = useRef<Set<string>>(selectedIds);
  selectedRef.current = selectedIds;
  const wireArmedRef = useRef(false);
  wireArmedRef.current = wireArmed;
  const clearMulti = useCallback(() => {
    setWireArmed(false);
    setSelectedIds(new Set());
    props.onMultiSelectionChange?.([]);
    props.onSelect(null);
  }, [props.onMultiSelectionChange, props.onSelect]);
  // The node's own click handler (below) routes here with the modifier state — react-flow's own
  // onNodeClick never fires because the node stops propagation. Plain click = single; shift/⌘ = toggle;
  // while wire-armed, a click picks the target and wires all selected into it.
  const handleNodeSelect = useCallback((id: string, event: React.MouseEvent) => {
    if (wireArmedRef.current) { props.onWireMany?.([...selectedRef.current], id); clearMulti(); return; }
    // Picking a connection source must not replace the target's open model editor.
    if (props.tool === "edge" || props.tool === "couple") { props.onNodeClick(id); return; }
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        props.onMultiSelectionChange?.([...next]);
        return next;
      });
      return;
    }
    setSelectedIds(new Set([id]));
    props.onMultiSelectionChange?.([id]);
    props.onNodeClick(id);
  }, [clearMulti, props.onMultiSelectionChange, props.onWireMany, props.onNodeClick, props.tool]);
  const computedNodes = useMemo<FlowGraphNode[]>(() => props.graph.nodes.map((node) => {
    const selected = selectedIds.has(node.id);
    return {
      id: node.id,
      type: "graphNode",
      position: graphPointToFlowPoint(node.position),
      width: FLOW_NODE_WIDTH,
      height: emNodeIds.has(node.id) ? 440 : FLOW_NODE_HEIGHT,
      initialWidth: FLOW_NODE_WIDTH,
      initialHeight: emNodeIds.has(node.id) ? 440 : FLOW_NODE_HEIGHT,
      handles: [
        { id: null, type: "target", position: Position.Left, x: FLOW_NODE_CENTER_X, y: FLOW_NODE_CENTER_Y, width: 1, height: 1 },
        { id: null, type: "source", position: Position.Right, x: FLOW_NODE_CENTER_X, y: FLOW_NODE_CENTER_Y, width: 1, height: 1 }
      ],
      data: {
        node,
        emNode: emNodeIds.has(node.id),
        modelFacets: nodeFacets?.[node.id],
        sourceChoice: props.comparison ? nodeValueChoice(props.comparison.document, node.id) : undefined,
        onValueSource: props.onValueSource,
        selected,
        edgeSource: props.edgeSource === node.id,
        ancestor: props.ancestorIds.has(node.id),
        changed: props.simulation.changedNodes.includes(node.id),
        distribution: props.distributions[node.id],
        datasetReference: props.datasetReferences?.[node.id],
        onOpenDataset: props.onOpenDataset,
        candidateInstrument: candidateInstrumentIds.has(node.id),
        showNoise: props.showNoiseNodes && (!props.comparison || !hasModelJunction(props.comparison.document, node.id)),
        showProvenance: props.showProvenance,
        provenance: props.nodeProvenanceById.get(node.id) ?? "authored",
        noiseVerdict: props.residualVerdicts.get(node.id),
        onNodeClick: handleNodeSelect,
        onNoiseClick: props.onNoiseClick
      },
      className: `prov-${props.nodeProvenanceById.get(node.id) ?? "authored"}`,
      selected,
      draggable: true,
      focusable: true
    };
  }), [emNodeIds, nodeFacets, props.onValueSource, props.comparison, props.distributions, props.datasetReferences, props.onOpenDataset, candidateInstrumentIds, handleNodeSelect, selectedIds, props.nodeProvenanceById, props.showProvenance, props.residualVerdicts, props.onNoiseClick, props.ancestorIds, props.edgeSource, props.graph.nodes, props.selection, props.simulation.changedNodes, props.showNoiseNodes]);
  const [nodes, setNodes] = useState<FlowGraphNode[]>(computedNodes);
  const [legendOpen, setLegendOpen] = useState(props.showProvenance);
  useEffect(() => {
    if (props.showProvenance) setLegendOpen(true);
  }, [props.showProvenance]);
  const [cloudPositions, setCloudPositions] = useState<Record<string, { x: number; y: number }>>({});
  // Forget manual cloud placements when the graph structure changes (e.g. a new example loads).
  useEffect(() => { setCloudPositions({}); }, [viewportSignature]);

  const liveNodesById = useMemo(() => {
    const live = new Map<string, GraphNode>();
    for (const flowNode of nodes) {
      const graphNode = nodesById.get(flowNode.id) ?? flowNode.data.node;
      live.set(flowNode.id, {
        ...graphNode,
        position: flowNodePositionToGraphPoint(flowNode.position)
      });
    }
    for (const graphNode of props.graph.nodes) {
      if (!live.has(graphNode.id)) live.set(graphNode.id, graphNode);
    }
    return live;
  }, [nodes, nodesById, props.graph.nodes]);

  // A joint source hides its REAL latent node and the edges out of it — the CLOUD stands in for them. Both
  // kinds now have one: plasmode's row-index source, and (since the copula gained a latent so identification
  // could see it) the copula's joint source. That is the point of the redesign — all three dependence
  // mechanisms are now the same object, so they hide the same way and the cloud finally depicts a node that
  // EXISTS. It used to be painted over nothing.
  const hiddenNodeIds = useMemo(() => {
    const hidden = new Set<string>(props.hiddenSourceNodeIds ?? []);
    for (const cloud of props.jointSources) if (cloud.sourceId) hidden.add(cloud.sourceId);
    return hidden;
  }, [props.jointSources, props.hiddenSourceNodeIds]);

  // Synthetic cloud nodes (one per joint source), floating above their coupled covariates by default but
  // freely DRAGGABLE (aesthetic only) — a manual drag position (kept in `cloudPositions`) overrides the
  // computed one. Appended to the render prop only (not the model `nodes` state), so model sync is untouched.
  const cloudLayout = useMemo(() => {
    if (!props.jointSources || props.jointSources.length === 0) return [] as Array<{ cloud: JointSourceCloud; position: { x: number; y: number }; center: { x: number; y: number } }>;
    const centerOf = (id: string) => { const n = nodes.find((item) => item.id === id); return n ? { x: n.position.x + FLOW_NODE_CENTER_X, y: n.position.y + FLOW_NODE_CENTER_Y } : null; };
    const out: Array<{ cloud: JointSourceCloud; position: { x: number; y: number }; center: { x: number; y: number } }> = [];
    for (const cloud of props.jointSources) {
      // Observed tables are referenced locally at each variable instead of spanning the DAG.
      if (cloud.kind === "plasmode" && cloud.nodeIds.every(id => props.datasetReferences?.[id])) continue;
      const centers = cloud.nodeIds.map(centerOf).filter((c): c is { x: number; y: number } => Boolean(c));
      if (centers.length === 0) continue;
      const cx = centers.reduce((sum, c) => sum + c.x, 0) / centers.length;
      const topY = Math.min(...centers.map((c) => c.y));
      const position = cloudPositions[`cloud:${cloud.id}`] ?? { x: cx - CLOUD_NODE_W / 2, y: topY - 100 - CLOUD_NODE_H / 2 };
      out.push({ cloud, position, center: { x: position.x + CLOUD_NODE_W / 2, y: position.y + CLOUD_NODE_H / 2 } });
    }
    return out;
  }, [props.jointSources, props.datasetReferences, nodes, cloudPositions]);
  const cloudNodes = useMemo<FlowCloudNode[]>(() => cloudLayout.map(({ cloud, position }) => ({
    id: `cloud:${cloud.id}`,
    type: "copulaCloud",
    position,
    width: CLOUD_NODE_W, height: CLOUD_NODE_H,
    data: {
      label: cloud.label, sublabel: cloud.sublabel, kind: cloud.kind, nodeCount: cloud.nodeIds.length,
      onEdit: props.onOpenJointLab ? () => props.onOpenJointLab!({ id: cloud.id, kind: cloud.kind }) : undefined
    },
    draggable: true, selectable: false, connectable: false, deletable: false, focusable: false
  })), [cloudLayout, props.onOpenJointLab]);
  const allNodes = useMemo<AnyFlowNode[]>(() => {
    const visible = hiddenNodeIds.size > 0 ? nodes.filter((node) => !hiddenNodeIds.has(node.id)) : nodes;
    return cloudNodes.length > 0 ? [...cloudNodes, ...visible] : visible;
  }, [cloudNodes, nodes, hiddenNodeIds]);

  const computedEdges = useMemo<FlowGraphEdge[]>(() => props.graph.edges.filter((edge) => !hiddenNodeIds.has(edge.source) && !hiddenNodeIds.has(edge.target)).map((edge) => {
    const source = liveNodesById.get(edge.source);
    const target = liveNodesById.get(edge.target);
    const statisticalDisplay = props.statisticalEdgeDisplays?.[edge.id];
    const mechanism = statisticalDisplay?.mechanism ?? normalizeEdgeMechanism(props.edgeMechanisms[edge.id]);
    const enabled = !props.disabledEdgeIds.has(edge.id);
    const edgeStrength = edgeMechanismDisplayStrength(mechanism);
    const width = edgeStrokeWidth(edgeStrength, denseEdges);
    const geometry = source && target ? edgeGeometry(edge, source, target, width, props.graph.edges, liveNodesById) : {
      path: "M0 0L0 0", control: { x: 0, y: 0 }, label: { x: 0, y: 0 }, start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, curved: false
    };
    const edgeFacets = props.comparison && hasModelJunction(props.comparison.document, edge.target) ? modelFacets?.[edge.id] : undefined;
    if (edgeFacets && target && edge.kind === "directed") {
      geometry.end = modelJunctionPoint(target);
      geometry.curved = true;
      geometry.path = `M${geometry.start.x} ${geometry.start.y} Q${geometry.control.x} ${geometry.control.y} ${geometry.end.x} ${geometry.end.y}`;
      const t = .38, u = 1 - t;
      geometry.label = { x: u * u * geometry.start.x + 2 * t * u * geometry.control.x + t * t * geometry.end.x,
        y: u * u * geometry.start.y + 2 * t * u * geometry.control.y + t * t * geometry.end.y };
    }
    return {
      id: edge.id,
      type: "graphEdge",
      source: edge.source,
      target: edge.target,
      selected: props.selection?.kind === "edge" && props.selection.id === edge.id,
      data: {
        modelFacets: edgeFacets,
        modelLabels: edgeFacets && generator && props.comparison ? { dgp: modelEdgeLabel(generator, edge.id), analyst: modelEdgeLabel(props.comparison.document, edge.id) } : undefined,
        edge,
        source: source ?? createNode(edge.source, { x: 0, y: 0 }),
        target: target ?? createNode(edge.target, { x: 0, y: 0 }),
        mechanism,
        statisticalDisplay,
        geometry,
        semantic: props.highlightedEdges.get(edge.id),
        enabled,
        denseEdges,
        pinned: props.edgeProvenanceById.get(edge.id) === "fitted",
        showProvenance: props.showProvenance,
        causalBasis: props.causalAssertionsByEdgeId.get(edge.id),
        relationSemantics: props.relationSemanticsByEdgeId.get(edge.id),
        inert: props.inertEdgeIds?.has(edge.id) ?? false,
        onSelect: props.onEdgeClick
      },
      className: `prov-${props.edgeProvenanceById.get(edge.id) ?? "authored"}`
    };
  }), [modelFacets, generator, props.comparison, denseEdges, hiddenNodeIds, liveNodesById, props.causalAssertionsByEdgeId, props.disabledEdgeIds, props.edgeMechanisms, props.statisticalEdgeDisplays, props.edgeProvenanceById, props.graph.edges, props.highlightedEdges, props.inertEdgeIds, props.onEdgeClick, props.relationSemanticsByEdgeId, props.selection, props.showProvenance]);

  useEffect(() => {
    setNodes(computedNodes); // computedNodes.selected already reflects selectedIds — no merge needed
  }, [computedNodes]);

  // With ≥2 selected, the multi-select bar owns the stage — clear the single-node editor.
  useEffect(() => { if (selectedIds.size >= 2) props.onSelect(null); }, [selectedIds, props.onSelect]);

  useEffect(() => {
    if (!panZoom || !frameRef.current || props.graph.nodes.length === 0) return undefined;
    const key = JSON.stringify([props.documentId, viewportSignature, [...hiddenNodeIds].sort(),
      props.jointSources.map(source => source.id), [...emNodeIds]]);
    if (fittedViewportKey.current === key) return;
    const timer = window.setTimeout(() => {
      const rect = frameRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const positions = props.graph.nodes.filter(node => !hiddenNodeIds.has(node.id)).map((node) => graphPointToFlowPoint(node.position));
      if (positions.length === 0) return;
      const notePad = emNodeIds.size ? 25 : 0;
      const minX = Math.min(...positions.map((point) => point.x)) - notePad;
      // Joint-source clouds float above their covariates — reserve room so the fit frames them too.
      const cloudPad = props.jointSources.some(cloud => cloud.kind !== "plasmode" || !cloud.nodeIds.every(id => props.datasetReferences?.[id])) ? 132 : 0;
      const minY = Math.min(...positions.map((point) => point.y)) - cloudPad;
      const maxX = Math.max(...positions.map((point) => point.x + FLOW_NODE_WIDTH)) + notePad;
      const maxY = Math.max(...positions.map((point) => point.y + (emNodeIds.size ? 440 : FLOW_NODE_HEIGHT)));
      const graphWidth = Math.max(1, maxX - minX);
      const graphHeight = Math.max(1, maxY - minY);
      const unconnectedData = props.graph.nodes.filter(node => !hiddenNodeIds.has(node.id)).every(node => props.datasetReferences?.[node.id]) &&
        !props.graph.edges.some(edge => !hiddenNodeIds.has(edge.source) && !hiddenNodeIds.has(edge.target));
      const padding = unconnectedData ? 24 : Math.min(rect.width, rect.height) * 0.12;
      const availableHeight = rect.height - (emNodeIds.size ? 140 : 0);
      const zoom = clamp(Math.min((rect.width - padding * 2) / graphWidth, (availableHeight - padding * 2) / graphHeight), unconnectedData ? 0.7 : 0.25, unconnectedData ? 1.2 : 3);
      // Large imports start at the first row at a readable scale; the rest remains reachable by panning.
      const x = (unconnectedData ? Math.max(padding, (rect.width - graphWidth * zoom) / 2) : (rect.width - graphWidth * zoom) / 2) - minX * zoom;
      const y = (unconnectedData ? Math.max(padding, (availableHeight - graphHeight * zoom) / 2) : (availableHeight - graphHeight * zoom) / 2) - minY * zoom + (emNodeIds.size ? 18 : 0);
      const viewport = { x, y, zoom };
      fittedViewportKey.current = key;
      void flow.setViewport(viewport);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [emNodeIds, flow, panZoom, props.documentId, props.graph.nodes, props.graph.edges, viewportSignature, props.jointSources, props.datasetReferences, hiddenNodeIds]);

  const onNodesChange = useCallback((changes: NodeChange<AnyFlowNode>[]) => {
    // Cloud drags update their own aesthetic position; selection is driven explicitly by onNodeClick
    // (this app manages selection itself — react-flow's own select events aren't emitted here), so
    // SELECT changes are dropped and everything else drives the model node state.
    const cloudMoves: Record<string, { x: number; y: number }> = {};
    for (const change of changes) {
      if (change.type === "position" && change.id.startsWith("cloud:") && change.position) cloudMoves[change.id] = change.position;
    }
    if (Object.keys(cloudMoves).length > 0) setCloudPositions((prev) => ({ ...prev, ...cloudMoves }));
    setNodes((items) => {
      const ids = new Set(items.map((item) => item.id));
      const modelChanges = changes.filter((change) => change.type !== "select" && (!("id" in change) || ids.has(change.id))) as NodeChange<FlowGraphNode>[];
      return applyNodeChanges(modelChanges, items);
    });
  }, []);
  const onCanvasDoubleClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof Element && target.closest(".react-flow__node, .react-flow__edge")) return;
    const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    props.onAddNode(point);
  }, [flow, props]);

  // Modifier+drag selects visible node bodies. Keep the release click out of the pane/node
  // handlers, which would otherwise immediately clear or replace the completed selection.
  const [marquee, setMarquee] = useState<{ sx: number; sy: number; cx: number; cy: number } | null>(null);
  const marqueeRef = useRef(marquee);
  const suppressMarqueeClick = useRef(false);
  marqueeRef.current = marquee;
  const onFramePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    suppressMarqueeClick.current = false;
    if (!(event.shiftKey || event.ctrlKey || event.metaKey) || event.button !== 0) return;
    const target = event.target as Element;
    if (target.closest(".react-flow__edge, .react-flow__controls, .multiselect-bar, button, .canvas-legend-toggle, input, select, .react-flow__handle")) return;
    // The SVG has generous transparent space around the glyph and histogram. That space is
    // available for starting a box; actual node content still receives modifier-click/drag.
    if (target.closest(".react-flow__node") && !target.matches(".react-flow__node, .flow-graph-node, .flow-node-svg")) return;
    event.preventDefault();
    event.stopPropagation();
    setWireArmed(false);
    setMarquee({ sx: event.clientX, sy: event.clientY, cx: event.clientX, cy: event.clientY });
  }, []);
  useEffect(() => {
    if (!marquee) return undefined;
    const move = (e: PointerEvent) => setMarquee((m) => (m ? { ...m, cx: e.clientX, cy: e.clientY } : m));
    const up = (event: PointerEvent) => {
      const m = marqueeRef.current;
      setMarquee(null);
      if (!m) return;
      const left = Math.min(m.sx, event.clientX), right = Math.max(m.sx, event.clientX), top = Math.min(m.sy, event.clientY), bottom = Math.max(m.sy, event.clientY);
      if (right - left < 4 && bottom - top < 4) return;
      suppressMarqueeClick.current = true;
      const ids: string[] = [];
      frameRef.current?.querySelectorAll(".react-flow__node").forEach((el) => {
        const id = el.getAttribute("data-id");
        if (!id || id.startsWith("cloud:")) return;
        const b = el.querySelector(".node-base")?.getBoundingClientRect();
        if (!b) return;
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (x >= left && x <= right && y >= top && y <= bottom) ids.push(id);
      });
      setSelectedIds(new Set(ids));
      props.onMultiSelectionChange?.(ids);
      props.onSelect(ids.length === 1 ? { kind: "node", id: ids[0]! } : null);
    };
    const cancel = () => setMarquee(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", cancel, { once: true });
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cancel); };
  }, [marquee, props.onMultiSelectionChange, props.onSelect]);
  const marqueeBox = marquee && frameRef.current ? (() => {
    const r = frameRef.current.getBoundingClientRect();
    return { left: Math.min(marquee.sx, marquee.cx) - r.left, top: Math.min(marquee.sy, marquee.cy) - r.top, width: Math.abs(marquee.cx - marquee.sx), height: Math.abs(marquee.cy - marquee.sy) };
  })() : null;

  return (
    <section className="canvas-shell flow-canvas-shell" aria-label="Graph editor">
      <div className="canvas-distribution-controls">
        {props.comparison && <><span className="shared-model-key">{props.comparison.document.referenceDgp && <><i />Both models · </>}<span className="observation-key">● Observations</span></span></>}
        <label>Model<select aria-label="Model distribution context" value={props.distributionContext} onChange={e => props.onDistributionContext(e.target.value as GraphCanvasProps["distributionContext"])}>
          <option value="reference">Recorded inputs</option><option value="scenario">Current scenario</option>
        </select></label>
      </div>
      <div ref={frameRef} className="flow-canvas-frame" role="application" aria-label="Editable causal graph" onDoubleClick={onCanvasDoubleClick} onPointerDownCapture={onFramePointerDown}
        onClickCapture={event => {
          if (!suppressMarqueeClick.current || event.detail === 0) return;
          suppressMarqueeClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}>
        {marqueeBox && <div className="canvas-marquee" style={{ left: marqueeBox.left, top: marqueeBox.top, width: marqueeBox.width, height: marqueeBox.height }} />}
        <ReactFlow<AnyFlowNode, FlowGraphEdge>
          className={`graph-canvas flow-graph-canvas ${denseEdges ? "dense-edges" : ""} ${props.showProvenance ? "show-provenance" : ""}`}
          nodes={allNodes}
          edges={computedEdges}
          nodeTypes={FLOW_NODE_TYPES}
          edgeTypes={FLOW_EDGE_TYPES}
          minZoom={0.25}
          maxZoom={3}
          nodesDraggable={!touchScrollViewport}
          nodesConnectable={false}
          elementsSelectable
          panOnDrag={!touchScrollViewport}
          preventScrolling={!touchScrollViewport}
          selectNodesOnDrag={false}
          zoomOnDoubleClick={!touchScrollViewport}
          zoomOnPinch={!touchScrollViewport}
          zoomOnScroll={!touchScrollViewport}
          onNodesChange={onNodesChange}
          selectionKeyCode={null}
          onNodeDragStop={(_, node) => props.onMoveNode(node.id, flowNodePositionToGraphPoint(node.position))}
          onEdgeClick={(_, edge) => props.onEdgeClick(edge.id)}
          onPaneClick={(event) => {
            // With the "Variable" tool active, a single click on the canvas drops a new node (the
            // toolbar button was otherwise inert on the React-Flow canvas — only double-click added).
            if (props.tool === "node") props.onAddNode(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
            else {
              setSelectedIds(new Set());
              props.onMultiSelectionChange?.([]);
              props.onSelect(null);
            }
          }}
          proOptions={{ hideAttribution: true }}
        >
          {props.comparison && <ManualEmCanvas document={props.comparison.document} nodes={liveNodesById} selectedIds={props.selectedNodeIds ?? []} onCommit={props.comparison.onCommit} />}
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} />
          <Controls className="canvas-zoom-controls react-flow-controls" showInteractive={false} fitViewOptions={{ padding: emNodeIds.size ? .25 : .1 }} />
          <FlowCopulaCloudLinks layout={cloudLayout} nodesById={liveNodesById} />
          <FlowGraphArrowLayer edges={computedEdges} />
          {props.comparison && <ModelJunctions document={props.comparison.document} nodes={liveNodesById} selection={props.tool === "select" ? props.selection : null} onOpen={props.comparison.onOpen} />}
          <FlowModulationLayer modulations={props.modulations} edges={computedEdges} nodesById={liveNodesById} />
          <FlowCopulaLayer couplings={props.copulaCouplings} nodesById={liveNodesById} onEdit={props.onOpenJointLab} onSelect={props.onSelectCoupling} selectedId={props.selection?.kind === "coupling" ? props.selection.id : null} interactive={props.tool === "select"} />
        </ReactFlow>
        {selectedIds.size >= 2 && (
          <MultiSelectBar
            count={selectedIds.size}
            wireArmed={wireArmed}
            onWire={() => setWireArmed(true)}
            onAdjust={() => { props.onAdjustMany?.([...selectedRef.current]); clearMulti(); }}
            onCouple={() => { props.onCoupleMany?.([...selectedRef.current]); clearMulti(); }}
            onDelete={() => { props.onDeleteMany?.([...selectedRef.current]); clearMulti(); }}
            onClear={clearMulti}
          />
        )}
      </div>
      <button
        type="button"
        className={`canvas-legend-toggle ${legendOpen ? "active" : ""}`}
        aria-expanded={legendOpen}
        onClick={() => setLegendOpen((current) => !current)}
      >
        Legend
      </button>
      {props.showProvenance && <span className={`causal-graph-status ${props.causalGraphStatus}`}>{props.causalGraphStatus === "partial" ? "partial causal graph" : "working causal graph"}</span>}
      {legendOpen && <GraphLegend
        showNoise={props.showNoiseNodes}
        showProvenance={props.showProvenance}
        causalGraphStatus={props.causalGraphStatus}
        onCausalGraphStatusChange={props.onCausalGraphStatusChange}
      />}
      <div className="canvas-status">
        <span>{props.tool === "edge" ? (props.edgeSource ? `connect from ${props.edgeSource}` : "click a source variable")
          : props.tool === "couple" ? (props.edgeSource ? `couple from ${props.edgeSource} — click another confounder` : "click two confounders to couple")
          : "double-click canvas to add variable"}</span>
      </div>
      {resultPendingActive(props.pending) && (
        <div className="canvas-computation-status" role="status">
          <PendingChip pending label={resultPendingShortLabel(props.pending)} />
        </div>
      )}
    </section>
  );
}

// Pentagon (intervention) circumradius 25, vertex up — distinguishes do()-able exposures from
// square outcomes and circular covariates by SHAPE rather than colour.

function FlowGraphNode(props: FlowNodeProps<FlowGraphNode>) {
  const { node, modelFacets: membership, selected, edgeSource, ancestor, changed, distribution, datasetReference, onOpenDataset, candidateInstrument, showNoise, showProvenance, provenance, noiseVerdict, onNodeClick, onNoiseClick } = props.data;
  const showInstrumentHint = candidateInstrument && !node.roles.instrument;
  const variable = useMemo(() => normalizeVariableModel(node.variable), [node.variable]);
  const labelLines = nodeLabelLines(node.label);
  const labelY = labelLines.length === 1 ? 4 : -((labelLines.length - 1) * 6);
  const className = [
    "flow-graph-node",
    props.data.emNode ? "em-graph-node" : "",
    props.data.sourceChoice ? `values-${props.data.sourceChoice.active ?? "none"}` : "",
    membership ? `membership-${membership.dgp ? membership.analyst ? "both" : "dgp" : membership.analyst ? "analyst" : "data"}` : "",
    "node",
    selected || props.selected ? "selected" : "",
    node.roles.exposure ? "exposure" : "",
    node.roles.outcome ? "outcome" : "",
    node.roles.latent ? "latent" : "",
    node.roles.instrument ? "instrument" : "",
    ancestor ? "ancestor" : "",
    changed ? "changed" : "",
    edgeSource ? "edge-source" : ""
  ].filter(Boolean).join(" ");
  const handleSelect = (event: React.MouseEvent) => {
    event.stopPropagation();
    onNodeClick(node.id, event);
  };
  return (
    <div
      className={className}
      onClick={handleSelect}
    >
      {props.data.sourceChoice && props.data.onValueSource && <NodeSourceToggle state={props.data.sourceChoice} label={node.label || node.id} showLabels={props.data.emNode} onChange={choice => props.data.onValueSource!(node.id, choice)} />}
      <Handle type="target" position={Position.Left} className="flow-node-handle" />
      <Handle type="source" position={Position.Right} className="flow-node-handle" />
      <svg viewBox="-87 -42 174 184" className="flow-node-svg" onClick={handleSelect}>
        {showNoise && (
          <g
            className={`noise-satellite${noiseVerdict ? ` resid-${noiseVerdict} clickable` : ""}`}
            onClick={noiseVerdict ? (event) => { event.stopPropagation(); onNoiseClick?.(node.id); } : undefined}
          >
            {noiseVerdict && <circle className="noise-hit" cx={-37} cy={-30} r={12} />}
            <title>{noiseVerdict
              ? `Estimated disturbance ε for this fit. Residual-independence test (ε ⊥ parents): ${noiseVerdict === "ok" ? "INDEPENDENT ✓ — the exogenous-noise (causal-sufficiency) assumption holds." : noiseVerdict === "weak" ? "BORDERLINE — mild dependence; the additive-noise fit is approximate." : "VIOLATED ⚠ — ε depends on the parents; suspect an unmeasured confounder or a mis-specified form."} Select the node for the full RESIT diagnostics.`
              : "Implicit disturbance (U) — every variable has one: all the unmodeled causes that make it stochastic. DAGs conventionally omit them, assuming they're independent (the Markovian / causal-sufficiency assumption); a shared one would be latent confounding. Fit a continuous data node to test this."}</title>
            <line x1={-29} y1={-23} x2={-16} y2={-14} />
            {noiseVerdict === "weak" || noiseVerdict === "violated" ? (
              // A failing residual check reads as a warning ⚠, not a quiet ε.
              <>
                <path className="noise-tri" d="M -37 -38.5 L -30 -25.5 L -44 -25.5 Z" />
                <text className="noise-bang" x={-37} y={-27.5}>!</text>
              </>
            ) : (
              <>
                <circle cx={-37} cy={-30} r={6} />
                <text x={-37} y={-27.5}>&epsilon;</text>
              </>
            )}
          </g>
        )}
        {datasetReference && <g className="dataset-satellite nodrag nopan" role="button" tabIndex={0}
          aria-label={`Dataset ${datasetReference.index}: ${datasetReference.name}, column ${datasetReference.column}`}
          onPointerDown={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); onOpenDataset?.(datasetReference.id, datasetReference.column); }}
          onKeyDown={event => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault(); event.stopPropagation();
              onOpenDataset?.(datasetReference.id, datasetReference.column);
            }
          }}>
          <title>{`Dataset ${datasetReference.index}: ${datasetReference.name}\nColumn: ${datasetReference.column}\nMatching subscripts refer to the same dataset.`}</title>
          <rect className="dataset-hit" x={42} y={-41} width={32} height={27} rx={3} />
          <line className="dataset-link" x1={45} y1={-23} x2={18} y2={-14} />
          <rect className="dataset-table" x={46} y={-36} width={14} height={12} rx={1.5} />
          <path className="dataset-grid" d="M46 -32 H60 M46 -28 H60 M51 -32 V-24" />
          <text x={62} y={-21}>{datasetReference.index}</text>
        </g>}
        {node.roles.exposure ? (
          <polygon className="node-base" points={PENTAGON_POINTS}><title>Intervention — the cause you do()</title></polygon>
        ) : node.roles.outcome ? (
          <rect className="node-base" x={-22} y={-22} width={44} height={44} rx={4}><title>Outcome — the effect measured</title></rect>
        ) : (
          <circle className="node-base" r={21} />
        )}
        {membership && <g className="node-membership" aria-label={`${membership.dgp ? "Generator; " : ""}${membership.analyst ? "Analyst; " : ""}${membership.observed ? "Observed" : "Unobserved"}`}>
          {membership.dgp && <circle className="membership-dgp" r={27} strokeDasharray={membership.analyst ? "7 7" : undefined} />}
          {membership.observed && <circle className="membership-observed" cx={-24} cy={20} r={4}><title>Recorded observations attached</title></circle>}
        </g>}
        {showInstrumentHint && (
          <g className="instrument-candidate-flag">
            <title>This could be an instrument (IV) — it feeds the exposure with no other path to the outcome. Assign the instrument role to estimate via 2SLS.</title>
            <rect x="11" y="-36" width="30" height="16" rx="8" />
            <text x="26" y="-24">IV?</text>
          </g>
        )}
        {showProvenance && (provenance === "data" && !datasetReference || provenance === "authored") && (
          <g className={`prov-node-badge prov-${provenance}`} transform="translate(-30,-30)">
            <title>{provenance === "data"
              ? "Observed column attached. This node badge says nothing about whether generation replays that column or uses an equation."
              : "No observed column is attached. This node is defined entirely by the model."}</title>
            <circle r="9" />
            {provenance === "data" ? (
              // a mini data table (rows + a divider) → "from a real column"
              <g className="prov-badge-icon">
                <rect x="-5" y="-4.5" width="10" height="9" rx="1.2" />
                <line x1="-5" y1="-0.5" x2="5" y2="-0.5" />
                <line x1="0" y1="-4.5" x2="0" y2="4.5" />
              </g>
            ) : (
              // an ƒ → "defined by a formula/model"
              <text className="prov-badge-glyph" x="0" y="3.4">&fnof;</text>
            )}
          </g>
        )}
        {node.roles.adjusted && <rect className="adjusted-ring" x="-27" y="-27" width="54" height="54" rx="6" />}
        {node.roles.selected && <path className="selected-mark" d="M -20 24 L 0 34 L 20 24" />}
        <text className="node-label" y={labelY} onClick={handleSelect}>
          {labelLines.map((line, index) => (
            <tspan x="0" dy={index === 0 ? 0 : 12} key={`${line}-${index}`}>
              {line}{index < labelLines.length - 1 ? " " : ""}
            </tspan>
          ))}
        </text>
        {distribution && <g className="node-distribution-plot" transform={`translate(${NODE_DISTRIBUTION_PLOT_X} ${NODE_DISTRIBUTION_PLOT_Y})`}>
          <NodeDistributionGraphic view={distribution} variable={variable} width={NODE_DISTRIBUTION_PLOT_WIDTH} height={NODE_DISTRIBUTION_PLOT_HEIGHT} compact />
          <text className="distribution-context" x={NODE_DISTRIBUTION_PLOT_WIDTH / 2} y={NODE_DISTRIBUTION_PLOT_HEIGHT + 17} textAnchor="middle">
            {distribution.referenceModel !== undefined ? distribution.model ? "over recorded inputs" : distribution.analystRole === "input" ? "observed input" : "model not fitted"
              : distribution.model ? distribution.model.method === "density" || distribution.model.method === "mass" ? "model distribution" : "scenario draws" : "model unavailable"}
          </text>
        </g>}
      </svg>
    </div>
  );
}

function FlowGraphEdge(props: FlowEdgeProps<FlowGraphEdge>) {
  const data = props.data;
  if (!data) return null;
  const { path, control, start, end } = data.geometry;
  const edgeStrength = edgeMechanismDisplayStrength(data.mechanism);
  const width = edgeStrokeWidth(edgeStrength, data.denseEdges);
  const showEndArrow = data.edge.kind === "directed" || data.edge.kind === "bidirected";
  const showStartArrow = data.edge.kind === "bidirected";
  const startReference = control;
  const endReference = control;
  const startArrow = showStartArrow ? arrowHeadGeometry(start, startReference, width) : null;
  const endArrow = showEndArrow ? arrowHeadGeometry(end, endReference, width) : null;
  const visiblePath = edgeVisibleStrokePath(data.geometry, startArrow, endArrow);
  return (
    <g className={flowEdgeClassName(data, props.selected)}>
      <title>{data.statisticalDisplay?.title ?? edgeMechanismTitle(data.edge, data.source, data.target, data.mechanism)}{data.relationSemantics
        ? ` Relation semantics: ${data.relationSemantics.statistical && data.relationSemantics.causal ? "statistical and causal" : data.relationSemantics.statistical ? "statistical only" : "causal only"}.`
        : ""}</title>
      <path
        d={path}
        className="edge-hit"
        onPointerDown={(event) => {
          event.stopPropagation();
          data.onSelect(props.id);
        }}
      />
      <path
        d={visiblePath}
        className={`edge-line ${data.edge.kind === "directed" || data.edge.kind === "bidirected" ? "with-arrow" : ""}`}
        style={{ strokeWidth: width }}
      />
      {data.modelFacets?.dgp && data.modelFacets.analyst && <path d={visiblePath} className="edge-dgp-overlay" />}
    </g>
  );
}

function FlowGraphArrowLayer({ edges }: { edges: FlowGraphEdge[] }) {
  return (
    <ViewportPortal>
      <svg className="edge-arrow-layer" aria-hidden="true">
        {edges.map((edge) => {
          const data = edge.data;
          if (!data) return null;
          const edgeStrength = edgeMechanismDisplayStrength(data.mechanism);
          const width = edgeStrokeWidth(edgeStrength, data.denseEdges);
          const showEndArrow = !data.modelFacets && (data.edge.kind === "directed" || data.edge.kind === "bidirected");
          const showStartArrow = data.edge.kind === "bidirected";
          const startArrow = showStartArrow ? arrowHeadGeometry(data.geometry.start, data.geometry.control, width) : null;
          const endArrow = showEndArrow ? arrowHeadGeometry(data.geometry.end, data.geometry.control, width) : null;
          const label = data.geometry.label;
          const edgeLabel = data.statisticalDisplay ?? edgeMechanismCanvasLabel(data.mechanism);
          const showEdgeLabel = data.enabled && (data.statisticalDisplay || data.inert || data.mechanism.kind !== "linear" || Math.abs(edgeStrength) > 0.001);
          if (!startArrow && !endArrow && !showEdgeLabel) return null;
          return (
            <g key={edge.id} className={flowEdgeClassName(data, edge.selected)}>
              {startArrow && <path className="edge-arrow-head" d={startArrow.path} />}
              {endArrow && <path className="edge-arrow-head" d={endArrow.path} />}
              {data.modelLabels && (!data.denseEdges || edge.selected) ? <text className="edge-value model-edge-values" x={label.x} y={label.y - 10}>
                {data.modelFacets?.dgp && <tspan className="facet-dgp-text" x={label.x}>{data.modelLabels.dgp}</tspan>}
                {data.modelFacets?.analyst && <tspan className="facet-analyst-text" x={label.x} dy={data.modelFacets.dgp ? 14 : 0}>{data.modelLabels.analyst}</tspan>}
              </text> : !data.modelFacets && showEdgeLabel && (
                <text className="edge-value" x={label.x} y={label.y - 12}>
                  <tspan className="edge-value-context" x={label.x}>{edgeLabel.context}</tspan>
                  <tspan className="edge-value-number" x={label.x} dy="10">{edgeLabel.value}</tspan>
                </text>
              )}
              {!data.modelFacets && showEdgeLabel && (!data.statisticalDisplay || data.statisticalDisplay.hasCoefficients) && <EdgeFunctionGlyph kind={data.mechanism.kind} x={label.x} y={label.y} />}
              {data.showProvenance && edge.selected && data.causalBasis && (
                <text className="edge-causal-basis" x={label.x} y={label.y + 18}>
                  {causalBasisLabel(data.causalBasis)}
                </text>
              )}
              {!data.modelFacets && edge.selected && data.relationSemantics && (
                <text className="edge-relation-semantics" x={label.x} y={label.y + (data.showProvenance && data.causalBasis ? 32 : 18)}>
                  {data.relationSemantics.statistical ? "P · statistical" : ""}
                  {data.relationSemantics.statistical && data.relationSemantics.causal ? "   " : ""}
                  {data.relationSemantics.causal ? "do · causal" : ""}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}

function causalBasisLabel(assertion: NonNullable<FlowGraphEdgeData["causalBasis"]>): string {
  const origin = assertion.origin === "source_supported" ? "source supported"
    : assertion.origin === "analyst_authored" ? "analyst assumption"
      : assertion.origin === "user_authored" ? "your assumption" : "basis unspecified";
  return assertion.certainty === "timing_uncertain" ? `${origin} · timing?` : origin;
}

// A moderator/effect-modifier rendered structurally: the `gate` node acts upon the `source → target`
// edge. Drawn as a dashed arrow from the gate to a small junction marker sitting on that edge — the
// visual primitive that distinguishes moderation from confounding (fork) and mediation (chain).

// How a gate reshapes the edge it sits on, judged against that edge's own baseline strength.
// Opposite-sign gates that roughly cancel the edge "mask" it (recessive epistasis); a stronger
// opposite gate "flips" the sign (crossover interaction); a same-sign gate "amplifies".
function modulationVerb(baseline: number, gateCoefficient: number): string {
  if (gateCoefficient === 0) return "gates";
  if (baseline === 0) return "gates"; // no main effect — the gate IS the whole effect
  const sameSign = Math.sign(baseline) === Math.sign(gateCoefficient);
  if (sameSign) return "amplifies";
  const ratio = Math.abs(gateCoefficient) / Math.abs(baseline);
  if (ratio > 1.25) return "flips";
  if (ratio < 0.75) return "dampens";
  return "masks";
}

// Dotted "latent projection" links from a copula-block cloud NODE down to each coupled covariate
// (U → Cᵢ), plus a moderator of a non-simplified edge feeding INTO the cloud. The cloud centre matches
// the FlowCopulaCloudNode's position (centroid-x of the coupled nodes, min-y − 100). The inter-node
// coupling itself is the dashed τ arc drawn by FlowCopulaLayer.
function FlowCopulaCloudLinks({ layout, nodesById }: { layout: Array<{ cloud: JointSourceCloud; center: { x: number; y: number } }>; nodesById: Map<string, GraphNode> }) {
  if (!layout || layout.length === 0) return null;
  return (
    <ViewportPortal>
      <svg className="copula-cloud-links" aria-hidden="true">
        {layout.map(({ cloud, center }) => {
          const coupled = cloud.nodeIds.map((id) => nodesById.get(id)).filter((n): n is GraphNode => Boolean(n));
          if (coupled.length === 0) return null;
          return (
            <g key={cloud.id}>
              {coupled.map((n) => { const p = nodeBoundaryPoint(n, center, 6, { includeDistribution: false }); return <line key={`c-${n.id}`} className="copula-cloud-link" x1={center.x} y1={center.y + 30} x2={p.x} y2={p.y} />; })}
              {cloud.moderatorIds.map((mid) => { const m = nodesById.get(mid); if (!m) return null; const p = nodeBoundaryPoint(m, center, 6, { includeDistribution: false }); return <line key={`m-${mid}`} className="copula-cloud-mod" x1={p.x} y1={p.y} x2={center.x} y2={center.y + 14} />; })}
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}

// Copula couplings: dashed bidirected arcs between covariates that share a copula block, labelled τ.
// Makes the authored dependence a visible part of the DAG rather than a hidden simulation setting.
function FlowCopulaLayer({ couplings, nodesById, onEdit, onSelect, selectedId, interactive: interactiveMode = true }: { couplings: CopulaCoupling[]; nodesById: Map<string, GraphNode>; onEdit?: () => void; onSelect?: (id: string) => void; selectedId?: string | null; interactive?: boolean }) {
  if (!couplings || couplings.length === 0) return null;
  // Arcs take pointer events only in select mode, so node clicks pass through while drawing couplings.
  const interactive = interactiveMode && Boolean(onEdit || onSelect);
  return (
    <ViewportPortal>
      <svg className={`copula-coupling-layer${interactive ? " editable" : ""}`} aria-hidden={interactive ? undefined : "true"}>
        {couplings.map((c) => {
          const a = nodesById.get(c.aId), b = nodesById.get(c.bId);
          if (!a || !b) return null;
          const pa = nodeBoundaryPoint(a, b.position, 6, { includeDistribution: false });
          const pb = nodeBoundaryPoint(b, a.position, 6, { includeDistribution: false });
          const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
          const dx = pb.x - pa.x, dy = pb.y - pa.y, len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len, ny = dx / len, bow = Math.min(30, len * 0.2);
          const cx = mid.x + nx * bow, cy = mid.y + ny * bow;
          const d = `M ${pa.x} ${pa.y} Q ${cx} ${cy} ${pb.x} ${pb.y}`;
          const selected = selectedId === c.id;
          return (
            <g key={c.id} className={`copula-coupling${selected ? " selected" : ""}`}
              onClick={onSelect ? (e) => { e.stopPropagation(); onSelect(c.id); } : undefined}
              onDoubleClick={onEdit ? (e) => { e.stopPropagation(); onEdit(); } : undefined}>
              <title>{interactive ? `${c.label} — click to select, double-click to edit in the Joint Lab` : c.label}</title>
              {/* wide transparent hit-target so the thin dashed arc is easy to click */}
              {interactive && <path className="copula-coupling-hit" d={d} />}
              <path className="copula-coupling-line" d={d} />
              <text className="copula-coupling-label" x={cx + nx * 7} y={cy + ny * 7} textAnchor="middle">{c.short}</text>
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}

function FlowModulationLayer({ modulations, edges, nodesById }: { modulations: ModulationLink[]; edges: FlowGraphEdge[]; nodesById: Map<string, GraphNode> }) {
  if (modulations.length === 0) return null;
  return (
    <ViewportPortal>
      <svg className="modulation-arrow-layer" aria-hidden="true">
        {modulations.map((modulation) => {
          const edge = edges.find((candidate) => candidate.data?.edge.source === modulation.sourceId && candidate.data?.edge.target === modulation.targetId);
          const gate = nodesById.get(modulation.gateId);
          if (!edge?.data || !gate) return null;
          // The junction sits at the edge's control point (its visual midpoint); the arrow runs from
          // the gate's perimeter to just short of the junction so the head reads cleanly.
          const junction = edge.data.geometry.control;
          const start = nodeBoundaryPoint(gate, junction, 4, { includeDistribution: false });
          // Stop the cap just outside the junction marker so it stays visible, not buried.
          const toward = unitVector(start, junction);
          const tip = { x: junction.x - toward.x * 7, y: junction.y - toward.y * 7 };
          const baseline = edgeMechanismDisplayStrength(edge.data.mechanism);
          const verb = modulationVerb(baseline, modulation.coefficient);
          const suppresses = verb !== "amplifies"; // masks / flips / dampens / gates all read as suppression
          const signClass = modulation.sign > 0 ? "mod-positive" : modulation.sign < 0 ? "mod-negative" : "mod-zero";
          // A blunt ⊣ cap (universal "inhibits/blocks" notation) when the gate suppresses the edge;
          // a normal arrowhead when it reinforces it.
          const normal = { x: -toward.y, y: toward.x };
          const barHalf = 6.2;
          const capBase = suppresses
            ? { x: tip.x - toward.x * 2, y: tip.y - toward.y * 2 }
            : null;
          const head = suppresses ? null : arrowHeadGeometry(tip, start, 2.2);
          const lineEnd = head ? head.base : capBase!;
          // Label sits at the line midpoint, nudged off the line so it doesn't sit on the dashes.
          const mid = { x: (start.x + junction.x) / 2 + normal.x * 11, y: (start.y + junction.y) / 2 + normal.y * 11 };
          return (
            <g key={modulation.id} className={`modulation ${signClass} ${suppresses ? "modulation-suppress" : "modulation-boost"}`}>
              <title>{`${gate.label} ${verb} the ${nodesById.get(edge.data.edge.source)?.label ?? edge.data.edge.source} → ${nodesById.get(edge.data.edge.target)?.label ?? edge.data.edge.target} effect`}</title>
              <path className="modulation-line" d={`M ${start.x} ${start.y} L ${lineEnd.x} ${lineEnd.y}`} />
              {head ? <path className="modulation-arrow-head" d={head.path} /> : (
                <path className="modulation-cap-bar" d={`M ${tip.x + normal.x * barHalf} ${tip.y + normal.y * barHalf} L ${tip.x - normal.x * barHalf} ${tip.y - normal.y * barHalf}`} />
              )}
              <circle className="modulation-junction" cx={junction.x} cy={junction.y} r={5.5} />
              <text className="modulation-label" x={mid.x} y={mid.y} textAnchor="middle">{verb}</text>
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}

function EdgeFunctionGlyph({ kind, x, y }: { kind: EdgeMechanismKind; x: number; y: number }) {
  return (
    <g className="edge-function-glyph" transform={`translate(${x - 11}, ${y + 4})`} aria-hidden="true">
      <rect className="edge-function-glyph-card" x="0" y="0" width="22" height="14" rx="3" />
      <g transform="translate(1 0) scale(0.65 0.68)">
        <path className="edge-function-glyph-axis" d="M 3 17 H 29 M 4 18 V 3" />
        <path className="edge-function-glyph-curve" d={functionGlyphPath(kind)} />
      </g>
    </g>
  );
}

function nodeLabelLines(label: string): string[] {
  const normalized = label.replace(/_/g, " ").trim();
  if (normalized.length <= 11) return [normalized];
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [normalized];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= 11 || current.length === 0) {
      current = next;
      continue;
    }
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  if (lines.length <= 3) return lines;
  return [lines[0]!, lines[1]!, lines.slice(2).join(" ")];
}

function edgeMechanismTitle(edge: GraphEdge, source: GraphNode, target: GraphNode, mechanism: EdgeMechanism): string {
  const connector = edge.kind === "bidirected" ? "<->" : edge.kind === "undirected" ? "--" : "->";
  const label = edgeMechanismCanvasLabel(mechanism);
  return `${source.label} ${connector} ${target.label}: ${mechanismLabel(mechanism.kind)} mechanism, ${label.value}. Select the edge to inspect or edit it.`;
}

function edgeMechanismCanvasLabel(mechanism: EdgeMechanism): { context: string; value: string } {
  if (mechanism.kind === "linear") return { context: "linear coef", value: formatSignedValue(mechanism.coefficient) };
  if (mechanism.kind === "absorbing") return { context: "absorbing", value: "deterministic" };
  if (mechanism.kind === "threshold") return { context: "threshold", value: `t ${formatValue(mechanism.threshold)}` };
  if (mechanism.kind === "smooth_threshold") return { context: "smooth thresh", value: `t ${formatValue(mechanism.threshold)}` };
  if (mechanism.kind === "saturating") return { context: "saturating", value: `scale ${formatSignedValue(mechanism.scale)}` };
  if (mechanism.kind === "quadratic") return { context: "quadratic", value: `b2 ${formatSignedValue(mechanism.beta2)}` };
  if (mechanism.kind === "piecewise_linear") return { context: "piecewise", value: `${mechanism.points.length} knots` };
  if (mechanism.kind === "hill_emax") return { context: "Hill / Emax", value: `max ${formatSignedValue(mechanism.maxEffect)}` };
  if (mechanism.kind === "log_linear") return { context: "log-linear", value: `coef ${formatSignedValue(mechanism.coefficient)}` };
  if (mechanism.kind === "power_law") return { context: "power law", value: `pow ${formatValue(mechanism.exponent)}` };
  if (mechanism.kind === "table_lookup") return { context: "data replay", value: mechanism.dataset ?? "real rows" };
  return { context: "spline", value: `${mechanism.points.length} knots` };
}

function edgeStrokeWidth(edgeStrength: number, denseEdges: boolean): number {
  const strength = Math.abs(edgeStrength);
  return denseEdges
    ? Math.min(5.6, 1.55 + strength * 0.72)
    : Math.min(7.2, 1.8 + strength * 1.05);
}
