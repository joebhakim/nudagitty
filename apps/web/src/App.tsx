import { fittedMarginals } from "./sources/fittedMarginals";
import { DistributionResults } from "./sources/DistributionResults";
import { activeDistributionSources, sourceFamilyLabel } from "@nudagitty/core";
import { DistributionSummary } from "./sources/DistributionSummary";
import { DistributionSourcePanel } from "./sources/DistributionSourcePanel";
import CodeMirror from "@uiw/react-codemirror";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  Handle,
  Position,
  useReactFlow,
  useStore,
  ViewportPortal
} from "@xyflow/react";
import type { Edge as FlowEdge, EdgeProps as FlowEdgeProps, Node as FlowNode, NodeChange, NodeProps as FlowNodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Group as PanelGroup, Panel, Separator as PanelResizeHandle } from "react-resizable-panels";
import {
  ArrowRight,
  Braces,
  Camera,
  CirclePlus,
  Download,
  FilePlus2,
  Info,
  MousePointer2,
  Presentation,
  Redo2,
  Share2,
  Sigma,
  Waypoints,
  Table,
  FileUp,
  FlaskConical,
  GraduationCap,
  Lightbulb,
  Palette,
  Blend,
  BookOpen,
  Trash2,
  Undo2,
  Upload,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EXAMPLES,
  addEdge,
  applyDgpCommand,
  addNode,
  orphanDataColumns,
  plasmodeSources,
  residualDiagnostics,
  documentDgpProvenance,
  isExogenous,
  replayState,
  addCategoryDummiesV3,
  addPointMassIndicatorV3,
  analysisIntentFromLegacyGraph,
  analysisPlanForQuestion,
  withCoupling,
  withoutCoupling,
  simpleEdge,
  directedParents,
  analyzeGraph,
  analyzeQuestionSpace,
  causalGraphProjection,
  coerceVariableValue,
  createNewNodeId,
  createNode,
  defaultNodeDistribution,
  deleteEdge,
  deleteNode,
  edgeId,
  exampleDenouement,
  exampleDocument,
  exampleDocumentV3,
  findEdge,
  findNode,
  normalizeVariableModel,
  parseModel,
  reconcileAnalysisOutcomeModel,
  readTemplateParameter,
  renameAnalysisNode,
  renameNode,
  normalizeEdgeMechanism,
  normalizeNodeMechanism,
  ownableResponseParameters,
  mergeStatisticalModels,
  statisticalModelFromEquationDgp,
  runSimulation,
  runGraphDocumentSimulation,
  resolveDgp,
  legacyComputationDocumentV3,
  serializeModel,
  setNodeRole,
  updateNode,
  upsertEdge,
  withAnalysisPlan,
  withQuestionMembership,
  withGraph
} from "@nudagitty/core";
import type {
  AnalysisPlan,
  AnalysisReport,
  CopulaBlock,
  EdgeMechanism,
  EffectKind,
  OutcomeModelSpec,
  GraphDocument,
  GraphDocumentV3,
  DgpAuthoringCommand,
  EquationFitFamily,
  ParameterRef,
  GraphEdge,
  GraphModel,
  InferenceRunArtifact,
  NodeMechanism,
  NodeResponseLaw,
  NodeRoleFlags,
  Point,
  SimulationResult,
  SimulationSelectionCondition,
  StatisticalModelIntent,
  VariableModel,
  ViewMode
} from "@nudagitty/core";
import {
  CategoryOutcomePlot,
  RiskCurvePlot,
  binaryOutcomeSummaries,
  binnedBinaryRiskSummaries,
  categoryOutcomeDomain,
  continuousOutcomeSummaries,
  weightedPointMoments
} from "./charts/CategoryOutcomePlot";
import type { RiskBin, ScatterPoint } from "./charts/CategoryOutcomePlot";
import { chartFrame, niceTicks, paddedDomain } from "./charts/chartFrame";
import { startEngagementMilestones, trackAnalyticsEvent, trackEditCommitted, trackInfoOverlayOpened } from "./analytics";
import { DataTablePanel } from "./data/DataTablePanel";
import { PlasmodeSourcePanel } from "./data/PlasmodeSourcePanel";
import { ImportDataModal } from "./data/ImportDataModal";
import { TutorialController } from "./tutorial/TutorialController";
import { LALONDE_TUTORIAL, LALONDE_CONFOUNDERS, LALONDE_TREATMENT, LALONDE_OUTCOME } from "./tutorial/lalondeTutorial";
import { displayNodeName } from "./outputs/estimand";
import { EstimandFormula, NodeName } from "./outputs/EstimandFormula";
import { NodeNamesProvider } from "./shared/NodeNames";
import { WhatIfStrategySurvivalCurve } from "./outputs/modules";
import type { BasicOutputPunchline, BasicOutputPunchlineMetric, ComputedCompletedOutput } from "./outputs/modules";
import { DisambiguationMap } from "./outputs/DisambiguationMap";
import { DgpInspector } from "./outputs/DgpInspector";
import { CopulaBlockEditor } from "./copula/CopulaBlockEditor";
import { ExampleInsightModal } from "./insights/ExampleInsightModal";
import { exampleInsight } from "./insights/exampleInsights";
import { OverlapInspector } from "./outputs/OverlapInspector";
import type { OutputContext } from "./outputs/types";
import { QuestionSpacePanel } from "./outputs/QuestionSpacePanel";
import { ExampleExplanation } from "./examples/ExampleExplanation";
import { ExampleMenu } from "./examples/ExampleMenu";
import { PaperNetworkView } from "./papers/PaperNetworkView";
import { K562_NETWORK_STUDY } from "./papers/k562Study";
import type { WorkbenchMode } from "./shared/workbench";
import {
  SHARE_EXAMPLE_HASH_KEY,
  WORKBENCH_ROUTE_PATH,
  WORKSPACE_STORAGE_KEY,
  createWorkbenchAutosave,
  createWorkbenchSnapshot,
  documentMatchesExample,
  emptyStateDocument,
  exampleIdFromPath,
  exampleRoutePath,
  hasDocumentShareHash,
  loadPersistedWorkbenchState,
  missingDatasets,
  parseWorkbenchSnapshotText,
  shareDropsImportedData,
  snapshotFilename
} from "./shared/appState";
import type { BibliographyTopic, Selection, ToolMode } from "./shared/appState";
import { reconcileScatterPair } from "./shared/pairs";
import { useWorkbenchStore } from "./store/workbenchStore";
import type {
  ShareStatus
} from "./app/types";
import {
  CUSTOM_DENOUEMENT,
  EMPIRICAL_DRAW_DEFAULT,
  EMPIRICAL_DRAW_MIN,
  MAX_SHARE_URL_LENGTH
} from "./app/constants";
import {
  arrowHeadGeometry,
  edgeGeometry,
  edgeMechanismDisplayStrength,
  edgeVisibleStrokePath,
  flowEdgeClassName,
  flowNodePositionToGraphPoint,
  graphPointToFlowPoint,
  midpoint,
  nodeBoundaryPoint,
  unitVector
} from "./canvas/edgeGeometry";
import { useDerivedGraphs } from "./hooks/useDerivedGraphs";
import { useCanvasOverlays } from "./hooks/useCanvasOverlays";
import { useOutputComputations } from "./hooks/useOutputComputations";
import { useAppTelemetry } from "./hooks/useAppTelemetry";
import { useComputationWorkers } from "./hooks/useComputationWorkers";
import { useUnifiedAdjustment } from "./hooks/useUnifiedAdjustment";
import { useContinuousEffect } from "./hooks/useContinuousEffect";
import { useBasicOutputs } from "./hooks/useBasicOutputs";
import { useOverlapDiagnostic } from "./hooks/useOverlapDiagnostic";
import {
  adjustmentCutStep,
  conditioningSliderBounds,
  conditioningSliderStep,
  defaultQuantileCuts,
  positivityRows,
  roundToStep,
  sanitizeCutpoints
} from "./compute/conditioning";
import {
  compactShareUrlForDocument,
  downloadText,
  exportBitmap,
  exportSvg,
  fullShareUrlForDocument,
  hashMatchesPaperNetwork,
  shareStatusLabel,
  tikzDocument
} from "./share/exportDocument";
import {
  buildSimulationDerivedCache
} from "./compute/scatterStats";
import {
  inferValueTypeFromMechanism
} from "./compute/distributionPlot";
import {
  nodeDisplayName
} from "./compute/format";
import {
  binaryAdjustmentExpander,
  binaryAdjustmentStrata,
  binaryContinuousAdjustmentStrata,
  binaryContinuousGap,
  binnedAdjustmentExpander,
  binnedAdjustmentNode,
  standardizedBinaryContinuousGap
} from "./compute/stratification";
import {
  shouldShowAdjustedOutputColumn
} from "./compute/adjustmentOutput";
import {
  basicDemoRecommendedAdjustmentId,
  nodeAdjusted,
  resultPendingActive
} from "./compute/relationSummary";
import { Checkbox, IconButton, ModuleFrame, RadioGroup, Section } from "./controls";
import { FlowGraphCanvas } from "./canvas/FlowGraphCanvas";
import { statisticalEdgeDisplays } from "./canvas/statisticalEdgeDisplay";
import type { JointSourceCloud, CopulaCoupling } from "./canvas/types";
import { applyFamilyChange } from "./editors/familyChange";
import { DataPrepNote } from "./panels/DataPrepNote";
import { SelectionEditor } from "./editors/VariableEditor";
import { GraphInferencePanel } from "./modeling/GraphInferencePanel";
import { loadInferenceArtifacts, saveInferenceArtifact } from "./modeling/runStore";
import { useMediaQuery } from "./app/useMediaQuery";
import { BibliographyPanel, EffectPanel, ImplicationPanel, SummaryPanel } from "./panels/analysis";
import { AnalysisSampleBanner, DesignModulePanel, RoadmapTodoPanel, ScenarioPanel, SimulationDiagnosticsPanel, clampDrawCount } from "./panels/diagnostics";
import { ScatterplotPanel } from "./panels/ScatterplotPanel";
import { AnalysisQuestionEditor } from "./panels/AnalysisPlanEditor";
import { ChecksPanel } from "./panels/ChecksPanel";
import { AdjustedOutputPanel } from "./panels/output";
import { BasicExampleTabs, DemoResultPanel } from "./panels/demo";




// Order-independent id for a coupling arc, so canvas selection matches regardless of vine direction.
function couplingId(blockId: string, a: string, b: string): string {
  return `${blockId}:${[a, b].sort().join("~")}`;
}

function fitFamilyFor(node: GraphDocument["graph"]["nodes"][number], mechanism: NodeMechanism): EquationFitFamily {
  const valueType = normalizeVariableModel(node.variable).valueType;
  if (valueType === "binary") return "binary_logit";
  if (valueType === "proportion") return "proportion_logit";
  if (valueType === "semicontinuous") return mechanism.combiner === "positive_softplus" ? "two_part_identity" : "two_part_log";
  if (valueType === "positive") return mechanism.combiner === "positive_softplus" ? "positive_identity" : "positive_log";
  return "continuous_identity";
}

function equationFitCommandForNode(
  intent: GraphDocumentV3,
  projection: GraphDocument,
  nodeId: string,
  requested?: ParameterRef[]
): DgpAuthoringCommand | null {
  const outcome = intent.data.attachments.find((attachment) => attachment.nodeId === nodeId);
  const node = intent.graph.nodes.find((candidate) => candidate.id === nodeId);
  if (!outcome || !node) return null;
  const existing = intent.dgp.fits.find((fit) => fit.kind === "equation" && fit.nodeId === nodeId);
  const outputs: ParameterRef[] = requested
    ? [...new Map([...(existing?.kind === "equation" ? existing.outputs : []), ...requested]
      .map((item) => [JSON.stringify(item), item])).values()]
    : intent.dgp.parameters.flatMap((parameter): ParameterRef[] => {
      if (parameter.authority.kind === "derived") return [];
      if ("nodeId" in parameter.ref && parameter.ref.nodeId === nodeId) return [parameter.ref];
      if (parameter.ref.kind === "edge_coefficient") {
        const edgeId = parameter.ref.edgeId;
        if (intent.graph.edges.some((edge) => edge.id === edgeId && edge.target === nodeId)) return [parameter.ref];
      }
      return [];
    });
  const predictors = intent.graph.edges
    .filter((edge) => edge.kind === "directed" && edge.target === nodeId && intent.dgp.edgeRealizations[edge.id]?.kind === "equation")
    .flatMap((edge) => {
      const attachment = intent.data.attachments.find((candidate) =>
        candidate.nodeId === edge.source && candidate.datasetId === outcome.datasetId);
      return attachment ? [{ nodeId: edge.source, attachmentId: attachment.id, edgeIds: [edge.id] }] : [];
    });
  return {
    kind: "fit_parameters",
    fit: {
      kind: "equation",
      id: existing?.id ?? `fit:equation:${encodeURIComponent(nodeId)}`,
      nodeId,
      datasetId: outcome.datasetId,
      outcome: { nodeId, attachmentId: outcome.id },
      predictors,
      outputs,
      family: fitFamilyFor(node, normalizeNodeMechanism(projection.simulation.nodes[nodeId]))
    }
  };
}

function fittableDgpIntent(intent: GraphDocumentV3): boolean {
  return intent.graph.nodes.some((node) => {
    const outcome = intent.data.attachments.find((attachment) => attachment.nodeId === node.id);
    if (!outcome || intent.dgp.nodeSources[node.id]?.kind !== "empirical") return false;
    return intent.graph.edges.some((edge) => edge.kind === "directed" && edge.target === node.id &&
      intent.dgp.edgeRealizations[edge.id]?.kind === "equation" &&
      intent.data.attachments.some((attachment) =>
        attachment.nodeId === edge.source && attachment.datasetId === outcome.datasetId));
  });
}

export function App() {
  const authoringDocument = useWorkbenchStore((state) => state.document);
  const scatterPair = useWorkbenchStore((state) => state.scatterPair);
  const focusedPair = useMemo(
    () => reconcileScatterPair(authoringDocument.graph, scatterPair, authoringDocument.analysis),
    [authoringDocument.analysis, authoringDocument.graph, scatterPair]
  );
  const focusedQuestion = useMemo(
    () => ({ treatments: [focusedPair.x], outcome: focusedPair.y }),
    [focusedPair.x, focusedPair.y]
  );
  const focusedCausalScope = useMemo(() => authoringDocument.metadata.causal.completeFor.find((scope) =>
    scope.treatments.length === focusedQuestion.treatments.length &&
    scope.treatments.every((id) => focusedQuestion.treatments.includes(id)) &&
    scope.outcomes.length === 1 && scope.outcomes[0] === focusedQuestion.outcome
  ), [authoringDocument.metadata.causal.completeFor, focusedQuestion]);
  const focusedCausalGraphStatus = authoringDocument.metadata.causal.status === "working_complete" && focusedCausalScope
    ? "working_complete" as const
    : "partial" as const;
  // Temporary public-type bridge for estimator/output modules. It contains resolved execution, never v2
  // pins/authored authority; all live authoring and provenance queries read authoringDocument directly.
  const document = useMemo(
    () => legacyComputationDocumentV3(authoringDocument, focusedQuestion),
    [authoringDocument, focusedQuestion]
  );
  const history = useWorkbenchStore((state) => state.history);
  const future = useWorkbenchStore((state) => state.future);
  const selection = useWorkbenchStore((state) => state.selection);
  const tool = useWorkbenchStore((state) => state.tool);
  const edgeSource = useWorkbenchStore((state) => state.edgeSource);
  const viewMode = useWorkbenchStore((state) => state.viewMode);
  const effectKind = useWorkbenchStore((state) => state.effectKind);
  const showProvenance = useWorkbenchStore((state) => state.showProvenance);
  const toggleProvenance = useWorkbenchStore((state) => state.toggleProvenance);
  const bibliographyTopic = useWorkbenchStore((state) => state.bibliographyTopic);
  const showCausal = useWorkbenchStore((state) => state.showCausal);
  const showBiasing = useWorkbenchStore((state) => state.showBiasing);
  const showAncestors = useWorkbenchStore((state) => state.showAncestors);
  const showNoiseNodes = useWorkbenchStore((state) => state.showNoiseNodes);
  const workbenchMode = useWorkbenchStore((state) => state.workbenchMode);
  const basicResultsOpen = useWorkbenchStore((state) => state.basicResultsOpen);
  const activeExampleId = useWorkbenchStore((state) => state.activeExampleId);
  const workspaceModified = useWorkbenchStore((state) => state.workspaceModified);
  const restoredWorkspace = useWorkbenchStore((state) => state.restoredWorkspace);
  const [migrationNoticeDismissed, setMigrationNoticeDismissed] = useState(false);
  const modelText = useWorkbenchStore((state) => state.modelText);
  const modelDirty = useWorkbenchStore((state) => state.modelDirty);
  const commitAuthoring = useWorkbenchStore((state) => state.commit);
  const commitCommands = useCallback((commands: DgpAuthoringCommand[]) => {
    let next = authoringDocument;
    for (const command of commands) {
      const result = applyDgpCommand(next, command);
      if (!result.ok) {
        window.alert(result.conflict.message);
        return;
      }
      next = result.document;
    }
    if (next !== authoringDocument) commitAuthoring(next);
  }, [authoringDocument, commitAuthoring]);
  const commitCopulaBlock = useCallback((block: CopulaBlock | null) => {
    commitCommands([{ kind: "set_copula_block", block }]);
  }, [commitCommands]);
  const focusedPlan = useMemo(
    () => analysisPlanForQuestion(authoringDocument.analysis, focusedQuestion, authoringDocument.graph),
    [authoringDocument.analysis, authoringDocument.graph, focusedQuestion]
  );
  const updateFocusedPlan = useCallback((plan: AnalysisPlan) => {
    commitCommands([{
      kind: "update_analysis",
      analysis: withAnalysisPlan(authoringDocument.analysis, plan)
    }]);
  }, [authoringDocument.analysis, commitCommands]);
  const updateCausalGraphStatus = useCallback((status: "partial" | "working_complete") => {
    const remaining = authoringDocument.metadata.causal.completeFor.filter((scope) =>
      !(scope.treatments.length === focusedQuestion.treatments.length &&
        scope.treatments.every((id) => focusedQuestion.treatments.includes(id)) &&
        scope.outcomes.length === 1 && scope.outcomes[0] === focusedQuestion.outcome));
    const completeFor = status === "working_complete"
      ? [...remaining, { treatments: [...focusedQuestion.treatments], outcomes: [focusedQuestion.outcome] }]
      : remaining;
    commitCommands([{
      kind: "set_causal_model",
      causal: {
        ...authoringDocument.metadata.causal,
        status: completeFor.length > 0 ? "working_complete" : "partial",
        completeFor
      }
    }]);
  }, [authoringDocument.metadata.causal, commitCommands, focusedQuestion]);
  const undo = useWorkbenchStore((state) => state.undo);
  const redo = useWorkbenchStore((state) => state.redo);
  const replaceGraph = useWorkbenchStore((state) => state.replaceGraph);
  const setSelection = useWorkbenchStore((state) => state.setSelection);
  const focusResidualPanel = useWorkbenchStore((state) => state.focusResidualPanel);
  const setTool = useWorkbenchStore((state) => state.setTool);
  const setEdgeSource = useWorkbenchStore((state) => state.setEdgeSource);
  const setViewMode = useWorkbenchStore((state) => state.setViewMode);
  const setEffectKind = useWorkbenchStore((state) => state.setEffectKind);
  const setBibliographyTopic = useWorkbenchStore((state) => state.setBibliographyTopic);
  const setShowCausal = useWorkbenchStore((state) => state.setShowCausal);
  const setShowBiasing = useWorkbenchStore((state) => state.setShowBiasing);
  const setShowAncestors = useWorkbenchStore((state) => state.setShowAncestors);
  const setWorkbenchMode = useWorkbenchStore((state) => state.setWorkbenchMode);
  const setBasicResultsOpen = useWorkbenchStore((state) => state.setBasicResultsOpen);
  const openDocument = useWorkbenchStore((state) => state.openDocument);
  const dismissRestoredWorkspace = useWorkbenchStore((state) => state.dismissRestoredWorkspace);
  const setModelText = useWorkbenchStore((state) => state.setModelText);
  const setModelDirty = useWorkbenchStore((state) => state.setModelDirty);
  const setScatterPair = useWorkbenchStore((state) => state.setScatterPair);
  const [simulation, setSimulation] = useState<SimulationResult>(() =>
    runGraphDocumentSimulation(authoringDocument));

  const [analysis, setAnalysis] = useState<AnalysisReport>(() => analyzeGraph(causalGraphProjection(authoringDocument, document.graph)));
  const snapshotInputRef = useRef<HTMLInputElement | null>(null);
  const [compactShareStatus, setCompactShareStatus] = useState<ShareStatus>("idle");
  const [fullShareStatus, setFullShareStatus] = useState<ShareStatus>("idle");
  const [paperNetworkOpen, setPaperNetworkOpen] = useState(() => hashMatchesPaperNetwork(window.location.hash));
  const [showExplanation, setShowExplanation] = useState(false);
  const [showDgp, setShowDgp] = useState(false);
  const [showInference, setShowInference] = useState(false);
  const [inferenceSelectionIds, setInferenceSelectionIds] = useState<string[]>([]);
  const [inferencePanelNodeIds, setInferencePanelNodeIds] = useState<string[]>([]);
  const [inferenceArtifacts, setInferenceArtifacts] = useState<Record<string, InferenceRunArtifact>>({});
  const [showInsight, setShowInsight] = useState(false);
  // The DGP module is now tabbed: structural equations · the confounder joint (copula) · replay (plasmode).
  // This merges the former separate "Joint / DGM" modal — same object, so they belong under one roof.
  const [dgpTab, setDgpTab] = useState<"structural" | "joint" | "replay">("structural");
  const [tutorialStep, setTutorialStep] = useState<number | null>(null);
  const [couplingHint, setCouplingHint] = useState<string | null>(null);
  const [relationPrompt, setRelationPrompt] = useState<{ edgeIds: string[]; targetId: string } | null>(null);
  const [showGlossary, setShowGlossary] = useState(false);
  const [showOverlap, setShowOverlap] = useState(false);
  const [showData, setShowData] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showDistributionSources, setShowDistributionSources] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const artifactRefs = useMemo(() => [...new Set((authoringDocument.scenario.runBindings ?? [])
    .flatMap((binding) => [binding.artifactHash, binding.runId]))].sort(), [authoringDocument.scenario.runBindings]);
  const artifactRefsSignature = artifactRefs.join("|");
  useEffect(() => {
    let cancelled = false;
    void loadInferenceArtifacts(artifactRefs).then((artifacts) => {
      if (!cancelled) setInferenceArtifacts((current) => ({ ...current, ...artifacts }));
    });
    return () => { cancelled = true; };
  }, [artifactRefsSignature]);
  const artifactReadinessSignature = (authoringDocument.scenario.runBindings ?? []).map((binding) =>
    `${binding.id}:${inferenceArtifacts[binding.artifactHash]?.hash ?? inferenceArtifacts[binding.runId]?.hash ?? "missing"}`).sort().join("|");
  const nativeSimulationIntent = useMemo(() => ({
    distributionSources: authoringDocument.scenario.distributionSources,
    statisticalModel: authoringDocument.dgp.statisticalModel,
    valueSources: authoringDocument.scenario.valueSources,
    runBindings: authoringDocument.scenario.runBindings,
    generatedRows: authoringDocument.scenario.generatedRows,
    artifactReadinessSignature
  }), [artifactReadinessSignature, authoringDocument.scenario.distributionSources, authoringDocument.dgp.statisticalModel, authoringDocument.scenario.generatedRows, authoringDocument.scenario.runBindings, authoringDocument.scenario.valueSources]);
  const causalAnalysisGraph = useMemo(
    () => causalGraphProjection(authoringDocument, document.graph),
    [authoringDocument.metadata.causal.edgeAssertions, document.graph]
  );
  const {
    visibleGraph,
    analysisSignature,
    analysisGraph,
    setAnalysisResultSignature,
    simulationGraph,
    simulationSignature,
    setSimulationResultSignature,
    outputSimulation,
    analysisPending,
    simulationPending,
    resultsPending,
    pairwisePending,
    computationDocument
  } = useDerivedGraphs(document, viewMode, nativeSimulationIntent, causalAnalysisGraph);
  const simulationAuthoringDocument = useMemo(() => authoringDocument, [simulationSignature]);
  const estimatorPair = useMemo(
    () => reconcileScatterPair(computationDocument.graph, scatterPair, authoringDocument.analysis),
    [authoringDocument.analysis, computationDocument.graph, scatterPair]
  );
  const questionSpace = useMemo(
    () => analyzeQuestionSpace(analysisGraph, authoringDocument.analysis),
    [analysisGraph, authoringDocument.analysis]
  );
  const focusedAnalysis = useMemo(() => questionSpace.pairs.find((pair) => pair.exposure === estimatorPair.x && pair.outcome === estimatorPair.y)?.analysis ?? analysis,
    [analysis, estimatorPair.x, estimatorPair.y, questionSpace.pairs]);
  const outcomeModelSpec = focusedPlan.outcomeModelSpec;
  const setOutcomeModelSpec = useCallback((model: OutcomeModelSpec) => {
    updateFocusedPlan({ ...focusedPlan, outcomeModelSpec: model });
  }, [focusedPlan, updateFocusedPlan]);
  const outputContext = useMemo<OutputContext>(() => ({
    analysis: focusedAnalysis,
    document: computationDocument,
    simulation,
    outcomeModelSpec
  }), [focusedAnalysis, computationDocument, simulation, outcomeModelSpec]);
  const simulationDerived = useMemo(() => buildSimulationDerivedCache(simulation), [simulation]);
  const selectedNode = selection?.kind === "node" ? findNode(document.graph, selection.id) : undefined;
  const selectedEdge = selection?.kind === "edge" ? findEdge(document.graph, selection.id) : undefined;
  const activeExample = EXAMPLES.find((example) => example.id === activeExampleId) ?? null;
  const activeDenouement = activeExample ? exampleDenouement(activeExample.id) : null;
  // TEMP per-example "surprising finding" card (see insights/exampleInsights.ts) — its own top-bar button,
  // shown only when the current example has one. The seed of an example-specific tutorial.
  const activeInsight = exampleInsight(activeExampleId);
  const isBasicMode = workbenchMode === "basic";
  const presentationActive = presentationMode && !paperNetworkOpen && !isBasicMode;
  const compactWorkspace = useMediaQuery("(max-width: 1120px)");
  const empiricalDraws = graphEmpiricalDraws(document.graph);
  const { highlightedEdges, ancestorIds, modulations } = useCanvasOverlays(analysisGraph, focusedAnalysis, showCausal, showBiasing, showAncestors, document);
  const {
    completedOutput,
    structuralAux,
    auxEstimandTrustworthy,
    observedSurvival,
    activeOutputPair,
    defaultOutputPair,
    binaryAdjustmentOutput,
    binaryContinuousAdjustmentOutput,
    frameOperation
  } = useOutputComputations(outputContext, simulationDerived, activeExample, computationDocument, scatterPair, document, focusedPlan);

  useEffect(() => startEngagementMilestones(), []);
  const outputPresentation = completedOutput?.module.presentation;
  const outputFrame = outputPresentation?.frame?.(completedOutput?.result ?? null);
  const showAnalysisControls = outputPresentation?.analysisControls !== "hidden";
  const focusedPairUnidentified = focusedAnalysis.exposures.length > 0 && focusedAnalysis.outcomes.length > 0 && !focusedAnalysis.totalEffect.valid;
  const adjustedFrameTitle = outputFrame?.title
    ?? (focusedPairUnidentified ? "Effect not identified"
    : frameOperation === "adjust" ? "Effect estimate"
      : frameOperation === "condition" ? "Conditioned (stratified) output"
        : frameOperation === "select" ? "Selected-sample output"
          : "Structural diagnosis");
  const adjustedFrameDetail = outputFrame?.detail
    ?? (focusedPairUnidentified ? "The current adjustment operations leave a biasing path open for this pair"
    : frameOperation === "adjust" ? "Stratify on every level of the adjustment set, then standardize to the population"
      : frameOperation === "condition" ? "Each stratum shown separately — not combined or standardized"
        : frameOperation === "select" ? "Restricted to the selected sub-population; the complement is unobserved"
          : "Derived from the DAG structure — set an operation on a variable to refine the estimand");
  const { demoBinaryAdjustmentOutput, basicRelationSummary, basicDemoContext } = useBasicOutputs(outputContext, simulationDerived, defaultOutputPair, activeExample, completedOutput, isBasicMode, document, simulation);
  const showAdjustedOutputColumn = shouldShowAdjustedOutputColumn(computationDocument, simulation, activeExample?.outputModule ?? null, activeOutputPair);
  // Keep the raw scatter visible for continuous exposures (the cloud IS the teaching view, e.g. the
  // collider examples) even when the adjusted column also shows its estimand/structure; hide it only
  // for binary adjustment, where it would just duplicate the adjusted estimate.
  const exposureNodeForLayout = computationDocument.graph.nodes.find((node) => node.id === activeOutputPair.x);
  const exposureBinaryForLayout = exposureNodeForLayout ? normalizeVariableModel(exposureNodeForLayout.variable).valueType === "binary" : true;
  const showPairwiseScatter = outputPresentation?.pairwise !== "hidden" && (!showAdjustedOutputColumn || !exposureBinaryForLayout);

  const { unifiedAdjustment, demoUnifiedAdjustment } = useUnifiedAdjustment(
    activeExample,
    computationDocument,
    authoringDocument.analysis,
    authoringDocument.graph,
    simulationDerived,
    activeOutputPair,
    defaultOutputPair
  );
  const { continuousEffect, categoricalEffect } = useContinuousEffect(activeExample, document.graph, document.simulation, simulation, activeOutputPair, outcomeModelSpec);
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

  // The document's "joint sources" as clouds — one unified visual for however the covariates' shared
  // dependence is generated. Two mechanisms today: a COPULA block (parametric — the latent projection
  // of the coupling; coupled nodes are children, a moderated edge's conditioner feeds INTO the cloud)
  // and a PLASMODE row-source (empirical — a latent source relation fanning out to the covariates).
  // Both render as the same cloud; plasmode's real source node + edges are hidden by the canvas.
  const jointSources = useMemo<JointSourceCloud[]>(() => {
    const clouds: JointSourceCloud[] = [];
    for (const block of document.simulation.copulaBlocks ?? []) {
      const coupled = new Set<string>();
      const moderators = new Set<string>();
      for (let t = 0; t < block.edges.length; t += 1) {
        const tree = block.edges[t] ?? [];
        for (let e = 0; e < tree.length; e += 1) {
          const c0 = tree[e]?.components[0];
          if (!c0 || c0.family === "independence") continue;
          const a = block.nodes[block.order[e]!], b = block.nodes[block.order[e + t + 1]!];
          if (a) coupled.add(a);
          if (b) coupled.add(b);
          for (let m = e + 1; m <= e + t; m += 1) { const mid = block.nodes[block.order[m]!]; if (mid) moderators.add(mid); }
          if (c0.tau.by !== null) { const mid = block.nodes[block.order[c0.tau.by]!]; if (mid) moderators.add(mid); }
        }
      }
      // sourceId: the block's REAL latent node — the canvas hides it and draws this cloud in its place,
      // exactly as it does for a plasmode row-index source. The cloud now depicts a node that exists.
      if (coupled.size > 0) clouds.push({ id: block.id, kind: "copula", nodeIds: [...coupled], moderatorIds: [...moderators].filter((m) => !coupled.has(m)), label: "shared hidden causes", sublabel: "copula", ...(block.source ? { sourceId: block.source } : {}) });
    }
    for (const source of plasmodeSources(document)) {
      // A cloud represents a SHARED joint — needs ≥2 coupled covariates. A single-target source (e.g. the
      // independent variant's per-covariate `Src_*` nodes) has no joint to show, so it stays a plain node.
      if (source.covariates.length < 2) continue;
      clouds.push({ id: `plasmode:${source.sourceId}`, kind: "plasmode", nodeIds: source.covariates.map((c) => c.nodeId), moderatorIds: [], label: "shared hidden causes", sublabel: "real rows", sourceId: source.sourceId });
    }
    const active = activeDistributionSources(authoringDocument);
    const generated = new Set(active.flatMap(s => s.members.map(m => m.nodeId)));
    const remaining = clouds.map(cloud => ({ ...cloud, nodeIds: cloud.nodeIds.filter(id => !generated.has(id)) })).filter(cloud => cloud.nodeIds.length);
    for (const source of active) remaining.push({ id: source.id, kind: "distribution", nodeIds: source.members.map(m => m.nodeId), moderatorIds: [], label: "fitted distribution", sublabel: sourceFamilyLabel(source.fit.family) });
    return remaining;
  }, [document, authoringDocument.scenario.distributionSources, authoringDocument.scenario.valueSources]);
  const hasCopulaSource = jointSources.some((cloud) => cloud.kind === "copula");
  // Any plasmode wiring — true even when the joint is BROKEN (independent per-covariate sources, no cloud),
  // so the Plasmode tab stays reachable to restore the shared joint.
  const hasPlasmodeSource = useMemo(() =>
    Object.keys(authoringDocument.dgp.empiricalBlocks).length > 0, [authoringDocument.dgp.empiricalBlocks]);
  // Open the DGP module on its joint editor. A clicked cloud routes to its mechanism tab; otherwise default
  // to the mechanism actually present (so a plasmode-only model doesn't land on an empty Copula tab).
  const openJointLab = useCallback((mechanism?: "copula" | "plasmode") => {
    setDgpTab(mechanism === "plasmode" ? "replay" : mechanism === "copula" ? "joint"
      : hasPlasmodeSource && !hasCopulaSource ? "replay" : "joint");
    setShowDgp(true);
  }, [hasCopulaSource, hasPlasmodeSource]);

  // Tutorial per-step helper: the "wire the confounders" one-click (16 edges by hand is the tour's
  // roughest step). Adds each confounder → treatment and → outcome, then commits once.
  const runTutorialAction = useCallback((stepId: string) => {
    if (stepId !== "wire") return;
    let graph = document.graph;
    const has = (id: string) => graph.nodes.some((node) => node.id === id);
    for (const confounder of LALONDE_CONFOUNDERS) {
      if (!has(confounder)) continue;
      for (const target of [LALONDE_TREATMENT, LALONDE_OUTCOME]) {
        if (has(target)) graph = upsertEdge(graph, { id: edgeId(confounder, target, "directed"), source: confounder, target, kind: "directed" });
      }
    }
    replaceGraph(graph);
  }, [document.graph, replaceGraph]);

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
    replaceGraph(graph);
    if (added.length > 0) setRelationPrompt({ edgeIds: added, targetId });
  }, [document.graph, replaceGraph]);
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

  // Provenance overlay: each node/edge's origin (authored / read-from-data / pinned-by-fit) + the
  // elements whose pinned numbers just moved (for the change flash).
  const provenance = useMemo(() => {
    return documentDgpProvenance(authoringDocument);
  }, [authoringDocument]);
  const causalAssertionsByEdgeId = useMemo(
    () => new Map(Object.entries(document.metadata.causal.edgeAssertions)),
    [document.metadata.causal.edgeAssertions]
  );
  const relationSemanticsByEdgeId = useMemo(() => {
    const factorRelations = new Set(Object.values(authoringDocument.dgp.statisticalModel?.factors ?? {})
      .flatMap((factor) => factor.relationIds));
    return new Map(authoringDocument.graph.edges.map((edge) => {
      const realization = authoringDocument.dgp.edgeRealizations[edge.id];
      const statistical = factorRelations.has(edge.id) || Boolean(realization && realization.kind !== "structural_only" && realization.kind !== "legacy_noop");
      return [edge.id, { statistical, causal: Boolean(authoringDocument.metadata.causal.edgeAssertions[edge.id]) }] as const;
    }));
  }, [authoringDocument.dgp.edgeRealizations, authoringDocument.dgp.statisticalModel?.factors, authoringDocument.graph.edges, authoringDocument.metadata.causal.edgeAssertions]);
  // The residual IS the estimated disturbance ε, so its check verdict lives on the always-shown ε satellites.
  // residualDiagnostics caches by fit signature, so recomputing every commit is cheap (only changed fits re-run).
  const [diagnosticsRunNonce, setDiagnosticsRunNonce] = useState(0);
  const residualDiagnosticsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof residualDiagnostics>>();
    for (const node of document.graph.nodes) {
      const d = residualDiagnostics(authoringDocument, node.id, undefined, undefined, diagnosticsRunNonce);
      if (d.available) map.set(node.id, d);
    }
    return map;
  }, [authoringDocument, diagnosticsRunNonce, document.graph.nodes]);
  const residualVerdicts = useMemo(() => {
    const map = new Map<string, "ok" | "weak" | "violated">();
    for (const [id, d] of residualDiagnosticsMap) map.set(id, d.severity);
    return map;
  }, [residualDiagnosticsMap]);
  const diagnosticsEntries = useMemo(() => {
    const labelOf = new Map(document.graph.nodes.map((n) => [n.id, n.label]));
    return [...residualDiagnosticsMap.entries()].map(([id, d]) => ({ id, label: labelOf.get(id) ?? id, d }));
  }, [residualDiagnosticsMap, document.graph.nodes]);
  const dataOrphans = useMemo(() => orphanDataColumns(document), [document]);
  const { overlapDiagnostic, positivity } = useOverlapDiagnostic(computationDocument);
  const basicRecommendedAdjustmentId = basicDemoRecommendedAdjustmentId(activeExample?.outputModule ?? null, document.graph);

  useAppTelemetry(activeExample, focusedAnalysis, completedOutput, document, selection, simulation, activeOutputPair, focusedPlan);

  useComputationWorkers({
    analysisSignature,
    analysisGraph,
    setAnalysis,
    setAnalysisResultSignature,
    simulationSignature,
    simulationDocument: simulationAuthoringDocument,
    simulationArtifacts: inferenceArtifacts,
    setSimulation,
    setSimulationResultSignature
  });

  useEffect(() => {
    setScatterPair((pair) => reconcileScatterPair(document.graph, pair, authoringDocument.analysis));
  }, [authoringDocument.analysis, document.graph, setScatterPair]);

  useEffect(() => {
    // Catalog examples are immutable destinations, not autosaved workspaces. Keep the last mutable draft
    // while the user browses examples so Back can return to it instead of finding that it was overwritten.
    if (!workspaceModified) return;
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(createWorkbenchAutosave(authoringDocument, activeExampleId))
    );
  }, [activeExampleId, authoringDocument, workspaceModified]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (paperNetworkOpen) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      } else if (event.key === "Escape") {
        setSelection(null);
        setEdgeSource(null);
        setCouplingHint(null);
      } else if (event.key === "Delete" || event.key.toLowerCase() === "d") {
        event.preventDefault();
        deleteSelection();
      } else if (selection?.kind === "node") {
        const roleMap: Record<string, keyof NodeRoleFlags> = { e: "exposure", o: "outcome", a: "adjusted", s: "selected", u: "latent", i: "instrument" };
        const role = roleMap[event.key.toLowerCase()];
        if (role) {
          event.preventDefault();
          toggleRole(selection.id, role);
        }
        if (event.key.toLowerCase() === "r") {
          event.preventDefault();
          renameSelectedNode();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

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

  const openGraphInference = useCallback(() => {
    const factors = Object.values(authoringDocument.dgp.statisticalModel?.factors ?? {});
    const available = new Set(factors.map((factor) => factor.nodeId));
    const observed = new Set(authoringDocument.data.attachments.map((attachment) => attachment.nodeId));
    const selectable = (id: string) => observed.has(id) && (available.size === 0 || available.has(id));
    let chosen = inferenceSelectionIds.filter(selectable);
    if (chosen.length === 0 && selection?.kind === "node" && selectable(selection.id)) chosen = [selection.id];
    if (chosen.length === 0 && available.size > 0) {
      chosen = factors.filter((factor) => observed.has(factor.nodeId)).map((factor) => factor.nodeId);
    }
    setInferencePanelNodeIds(chosen);
    setShowInference(true);
  }, [authoringDocument.data.attachments, authoringDocument.dgp.statisticalModel?.factors, inferenceSelectionIds, selection]);

  const setStatisticalModel = useCallback((model: StatisticalModelIntent) => {
    commitCommands([{ kind: "set_statistical_model", model }]);
  }, [commitCommands]);

  const addStatisticalFactor = useCallback((nodeId: string) => {
    try {
      const addition = statisticalModelFromEquationDgp(authoringDocument, [nodeId]);
      const current = authoringDocument.dgp.statisticalModel ?? {
        schemaVersion: 2 as const,
        parameters: [],
        factors: {},
        plates: [],
        relations: {}
      };
      const model = mergeStatisticalModels(current, addition);
      const factor = Object.values(model.factors).find((candidate) => candidate.nodeId === nodeId);
      if (!factor) throw new Error(`Could not create a probability factor for ${nodeId}.`);
      commitCommands([
        { kind: "set_statistical_model", model },
        { kind: "set_scenario_value_source", nodeId, source: { kind: "statistical_model", factorId: factor.id } }
      ]);
    } catch (caught) {
      window.alert(caught instanceof Error ? caught.message : String(caught));
    }
  }, [authoringDocument, commitCommands]);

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
    const graph = addEdge(document.graph, edgeSource, target, "directed");
    trackAnalyticsEvent("graph_action", { action: "add_edge" });
    selectEdge(id);
    setEdgeSource(null);
    replaceGraph(graph);
    setRelationPrompt({ edgeIds: [id], targetId: target });
  }, [document.graph, edgeSource, replaceGraph, selectEdge]);

  const chooseRelationSemantics = useCallback((statistical: boolean, causal: boolean) => {
    if (!relationPrompt) return;
    commitCommands(relationPrompt.edgeIds.map((edgeId) => ({
      kind: "set_relation_semantics" as const,
      edgeId,
      statistical,
      causal
    })));
    setRelationPrompt(null);
  }, [commitCommands, relationPrompt]);

  const updateModelFromText = useCallback(() => {
    const parsed = parseModel(modelText, document.title);
    commitCommands([
      { kind: "replace_graph", graph: parsed.document.graph },
      { kind: "update_analysis", analysis: analysisIntentFromLegacyGraph(parsed.document.graph) }
    ]);
  }, [commitCommands, document.title, modelText]);

  const loadExample = useCallback((id: string, navigation: "push" | "none" = "push") => {
    const document = exampleDocumentV3(id);
    if (!document) return;
    const example = EXAMPLES.find((candidate) => candidate.id === id);
    trackAnalyticsEvent("example_loaded", {
      example_id: id,
      domain: example?.domain,
      mode: workbenchMode
    });
    setPaperNetworkOpen(false);
    openDocument(document, id, false);
    if (navigation === "push") window.history.pushState(null, "", exampleRoutePath(id));
  }, [openDocument, workbenchMode]);

  const loadSnapshotState = useCallback((nextDocument: GraphDocumentV3, nextExampleId: string | null, artifacts: InferenceRunArtifact[] = []) => {
    const canonical = documentMatchesExample(nextDocument, nextExampleId);
    openDocument(nextDocument, nextExampleId, !canonical);
    if (artifacts.length > 0) {
      setInferenceArtifacts(Object.fromEntries(artifacts.flatMap((artifact) => [[artifact.hash, artifact], [artifact.run.id, artifact]])));
      for (const artifact of artifacts) void saveInferenceArtifact(artifact, nextDocument.title);
    }
    setTool("select");
    setEdgeSource(null);
    setCompactShareStatus("idle");
    setFullShareStatus("idle");
    setPaperNetworkOpen(false);
    window.history.replaceState(null, "", canonical && nextExampleId ? exampleRoutePath(nextExampleId) : WORKBENCH_ROUTE_PATH);
  }, [openDocument, setEdgeSource, setTool]);

  const openSnapshotFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const text = await file.text();
    const loaded = parseWorkbenchSnapshotText(text);
    if (!loaded) {
      window.alert("This is not a valid Nudagitty snapshot.");
      return;
    }
    loadSnapshotState(loaded.document, loaded.activeExampleId, loaded.inferenceArtifacts);
  }, [loadSnapshotState]);

  const downloadSnapshot = useCallback(() => {
    const uniqueArtifacts = new Map<string, InferenceRunArtifact>();
    for (const binding of authoringDocument.scenario.runBindings ?? []) {
      const artifact = inferenceArtifacts[binding.artifactHash] ?? inferenceArtifacts[binding.runId];
      if (artifact) uniqueArtifacts.set(artifact.hash, artifact);
    }
    const snapshot = createWorkbenchSnapshot(authoringDocument, activeExampleId, [...uniqueArtifacts.values()]);
    downloadText(snapshotFilename(authoringDocument), JSON.stringify(snapshot, null, 2), "application/json");
  }, [activeExampleId, authoringDocument, inferenceArtifacts]);

  const copyCompactShareLink = useCallback(async () => {
    const url = await compactShareUrlForDocument(authoringDocument, activeExampleId);
    trackAnalyticsEvent("share_clicked", { kind: "compact" });
    if (url.length > MAX_SHARE_URL_LENGTH) {
      setCompactShareStatus("too-large");
      return;
    }
    try {
      await copyTextToClipboard(url);
      const shared = new URL(url);
      window.history.replaceState(null, "", `${shared.pathname}${shared.search}${shared.hash}`);
      // A compact link cannot carry an imported table (it would blow the URL cap), so say so rather than
      // handing over a model whose data columns silently resolve to nothing.
      setCompactShareStatus(shareDropsImportedData(authoringDocument) ? "copied-no-data" : "copied");
    } catch {
      setCompactShareStatus("failed");
    }
  }, [activeExampleId, authoringDocument]);

  const copyFullShareLink = useCallback(async () => {
    const url = await fullShareUrlForDocument(authoringDocument, activeExampleId);
    trackAnalyticsEvent("share_clicked", { kind: "full" });
    if (url.length > MAX_SHARE_URL_LENGTH) {
      setFullShareStatus("too-large");
      return;
    }
    try {
      await copyTextToClipboard(url);
      const shared = new URL(url);
      window.history.replaceState(null, "", `${shared.pathname}${shared.search}${shared.hash}`);
      setFullShareStatus("copied");
    } catch {
      setFullShareStatus("failed");
    }
  }, [activeExampleId, authoringDocument]);

  const closePaperNetwork = useCallback(() => {
    setPaperNetworkOpen(false);
    if (hashMatchesPaperNetwork(window.location.hash)) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  }, []);

  // Normalize old #example= links and the bare entry URL into the first-class route model. Exact-state
  // share hashes stay intact: they identify a document payload, whereas the pathname identifies a place.
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const legacyExampleId = params.get(SHARE_EXAMPLE_HASH_KEY);
    if (legacyExampleId && activeExampleId === legacyExampleId && !workspaceModified) {
      window.history.replaceState(null, "", exampleRoutePath(legacyExampleId));
      return;
    }
    if (hasDocumentShareHash(window.location.hash)) return;
    const desired = activeExampleId && !workspaceModified
      ? exampleRoutePath(activeExampleId)
      : WORKBENCH_ROUTE_PATH;
    if (window.location.pathname !== desired || window.location.hash) {
      const editingCanonicalExample = workspaceModified && Boolean(exampleIdFromPath(window.location.pathname));
      if (editingCanonicalExample) window.history.pushState(null, "", desired);
      else window.history.replaceState(null, "", desired);
    }
  }, [activeExampleId, workspaceModified]);

  // Path navigation is application navigation: Back/Forward reloads canonical examples, while returning to
  // /workbench restores the last mutable autosave that browsing examples deliberately did not overwrite.
  useEffect(() => {
    const applyLocation = () => {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const id = exampleIdFromPath(window.location.pathname) ?? params.get(SHARE_EXAMPLE_HASH_KEY);
      if (id) {
        if (id !== activeExampleId || workspaceModified) loadExample(id, "none");
        return;
      }
      if (window.location.pathname !== WORKBENCH_ROUTE_PATH && window.location.pathname !== "/") return;
      if (hasDocumentShareHash(window.location.hash)) return;
      const restored = loadPersistedWorkbenchState();
      if (restored) {
        openDocument(restored.document, restored.activeExampleId, restored.workspaceModified, true);
      } else {
        openDocument(emptyStateDocument(), null, true);
      }
    };
    window.addEventListener("popstate", applyLocation);
    window.addEventListener("hashchange", applyLocation);
    return () => {
      window.removeEventListener("popstate", applyLocation);
      window.removeEventListener("hashchange", applyLocation);
    };
  }, [activeExampleId, loadExample, openDocument, workspaceModified]);

  useEffect(() => {
    if (compactShareStatus === "idle") return undefined;
    const timer = window.setTimeout(() => setCompactShareStatus("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [compactShareStatus]);

  useEffect(() => {
    if (fullShareStatus === "idle") return undefined;
    const timer = window.setTimeout(() => setFullShareStatus("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [fullShareStatus]);

  const updateNodeMechanism = useCallback((nodeId: string, patch: Partial<NodeMechanism>) => {
    trackEditCommitted("node");
    const current = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
    const nextMechanism = normalizeNodeMechanism({ ...current, ...patch });
    const currentNode = findNode(document.graph, nodeId);
    const isRoot = document.graph.edges.every((edge) => edge.kind !== "directed" || edge.target !== nodeId);
    const graph = currentNode && ("distribution" in patch || "noise" in patch || "combiner" in patch)
      ? updateNode(document.graph, nodeId, {
        variable: normalizeVariableModel({
          ...normalizeVariableModel(currentNode.variable),
          valueType: inferValueTypeFromMechanism(isRoot, nextMechanism, normalizeVariableModel(currentNode.variable).valueType)
        })
      })
      : document.graph;
    const overrides = { ...document.simulation.overrides };
    const nextVariable = normalizeVariableModel(findNode(graph, nodeId)?.variable);
    if (Object.hasOwn(overrides, nodeId)) overrides[nodeId] = coerceVariableValue(overrides[nodeId] ?? 0, nextVariable);
    const authoredRefs = [] as import("@nudagitty/core").ParameterRef[];
    if ("intercept" in patch) authoredRefs.push({ kind: "node_intercept", nodeId });
    if ("response" in patch) {
      for (const parameter of ownableResponseParameters(nextMechanism.response)) {
        authoredRefs.push({ kind: "node_response", nodeId, parameter });
      }
    }
    const commands: DgpAuthoringCommand[] = [];
    if (graph !== document.graph) commands.push({ kind: "replace_graph", graph });
    commands.push({ kind: "set_node_equation", nodeId, template: nextMechanism, authoredRefs });
    if (JSON.stringify(overrides) !== JSON.stringify(authoringDocument.scenario.overrides)) {
      commands.push({ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides } });
    }
    commitCommands(commands);
  }, [authoringDocument.scenario, commitCommands, document]);

  const updateVariableModel = useCallback((nodeId: string, variable: VariableModel) => {
    trackEditCommitted("node");
    const currentNode = findNode(document.graph, nodeId);
    const previous = normalizeVariableModel(currentNode?.variable);
    const nextVariable = normalizeVariableModel(variable);
    const graph = updateNode(document.graph, nodeId, { variable: nextVariable });
    const overrides = { ...authoringDocument.scenario.overrides };
    if (Object.hasOwn(overrides, nodeId)) overrides[nodeId] = coerceVariableValue(overrides[nodeId] ?? 0, nextVariable);
    const currentMechanism = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
    const becameBinary = previous.valueType !== "binary" && nextVariable.valueType === "binary";
    const becameDistributional = previous.valueType !== "distributional" && nextVariable.valueType === "distributional";
    const isRoot = graph.edges.every((edge) => edge.kind !== "directed" || edge.target !== nodeId);
    const nextMechanism = becameBinary && isRoot
      ? { ...currentMechanism, distribution: defaultNodeDistribution("bernoulli") }
      : becameBinary
        ? { ...currentMechanism, combiner: "bernoulli_logit" as const }
        : isRoot && currentMechanism.distribution.kind === "constant"
          ? { ...currentMechanism, distribution: defaultNodeDistribution("normal") }
          : currentMechanism;
    const commands: DgpAuthoringCommand[] = [{ kind: "replace_graph", graph }];
    if (becameBinary || becameDistributional) commands.push({ kind: "set_node_equation", nodeId, template: nextMechanism });
    if (JSON.stringify(overrides) !== JSON.stringify(authoringDocument.scenario.overrides)) {
      commands.push({ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides } });
    }
    commitCommands(commands);
  }, [authoringDocument.scenario, commitCommands, document]);

  const updateEdgeMechanism = useCallback((edge: GraphEdge, patch: Partial<EdgeMechanism>) => {
    trackEditCommitted("edge");
    const current = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    const nextMechanism = normalizeEdgeMechanism({ ...current, ...patch });
    commitCommands([{
      kind: "set_edge_equation",
      edgeId: edge.id,
      template: nextMechanism,
      // The function/basis is authored separately from the scale parameter. Only a direct scale edit takes
      // ownership away from a fit; changing a basis leaves the fitted slot fitted and explicitly stale.
      authorCoefficient: Object.hasOwn(patch, "coefficient")
    }]);
  }, [commitCommands, document]);

  const updateEdgeCoefficient = useCallback((edge: GraphEdge, coefficient: number) => {
    updateEdgeMechanism(edge, { coefficient, beta1: coefficient, scale: coefficient });
  }, [updateEdgeMechanism]);

  const changeNodeFamily = useCallback((nodeId: string, kind: VariableModel["valueType"]) => {
    const next = applyFamilyChange(document, nodeId, kind);
    const template = next.simulation.nodes[nodeId];
    if (!template) return;
    commitCommands([
      { kind: "replace_graph", graph: next.graph },
      {
        kind: "set_node_equation",
        nodeId,
        template,
        authoredRefs: ownableResponseParameters(template.response).map((parameter) => ({ kind: "node_response" as const, nodeId, parameter }))
      }
    ]);
  }, [commitCommands, document]);

  const changeNodeResponseLaw = useCallback((nodeId: string, family: VariableModel["valueType"], response: NodeResponseLaw) => {
    const currentNode = findNode(document.graph, nodeId);
    if (!currentNode) return;
    const variable = normalizeVariableModel(currentNode.variable);
    const patch: Partial<VariableModel> = { valueType: family };
    if ((family === "ordinal" || family === "categorical") && variable.categories.length < 2) {
      patch.categories = ["level 1", "level 2", "level 3"];
    }
    const graph = updateNode(document.graph, nodeId, {
      variable: normalizeVariableModel({ ...variable, ...patch })
    });
    const template = normalizeNodeMechanism({
      ...document.simulation.nodes[nodeId],
      response
    });
    commitCommands([
      { kind: "replace_graph", graph },
      {
        kind: "set_node_equation",
        nodeId,
        template,
        authoredRefs: ownableResponseParameters(response).map((parameter) => ({ kind: "node_response" as const, nodeId, parameter }))
      }
    ]);
  }, [commitCommands, document]);

  const setOverride = useCallback((nodeId: string, value: number | null) => {
    const overrides = { ...authoringDocument.scenario.overrides };
    if (value === null) delete overrides[nodeId];
    else {
      const variable = normalizeVariableModel(findNode(document.graph, nodeId)?.variable);
      overrides[nodeId] = coerceVariableValue(value, variable);
    }
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides } }]);
  }, [authoringDocument.scenario, commitCommands, document.graph]);

  const resample = useCallback(() => {
    trackAnalyticsEvent("graph_action", { action: "resample" });
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, seed: authoringDocument.scenario.seed + 1 } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const setSeed = useCallback((seed: number) => {
    if (!Number.isFinite(seed) || seed === authoringDocument.scenario.seed) return;
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, seed: Math.max(0, Math.trunc(seed)) } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const clearOverrides = useCallback(() => {
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides: {} } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const clearSelections = useCallback(() => {
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, selections: {} } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const updateEmpiricalDraws = useCallback((sampleSize: number) => {
    const nextSampleSize = clampDrawCount(sampleSize);
    replaceGraph({
      ...document.graph,
      nodes: document.graph.nodes.map((node) => {
          const variable = normalizeVariableModel(node.variable);
          return {
            ...node,
            variable: {
              ...variable,
              simulation: {
                ...variable.simulation,
                sampleSize: nextSampleSize
              }
            }
          };
      })
    });
  }, [document.graph, replaceGraph]);

  const setSelectionCondition = useCallback((nodeId: string, condition: SimulationSelectionCondition | null) => {
    const selections = { ...(document.simulation.selections ?? {}) };
    if (condition === null) delete selections[nodeId];
    else selections[nodeId] = condition;
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, selections } }]);
  }, [authoringDocument.scenario, commitCommands, document.simulation.selections]);

  const updateImposedEffectIntent = useCallback((patch: { target?: number; extensiveShare?: number }) => {
    const constraint = authoringDocument.dgp.constraints.find((item) => item.kind === "imposed_effect");
    if (!constraint) return;
    commitCommands([{
      kind: "update_imposed_effect",
      constraintId: constraint.id,
      patch: {
        ...(patch.target === undefined ? {} : { target: patch.target }),
        ...(patch.extensiveShare === undefined ? {} : { extensiveShare: patch.extensiveShare })
      }
    }]);
  }, [authoringDocument.dgp.constraints, commitCommands]);

  const imposeEffectIntent = useCallback((spec: { exposure: string; outcome: string; target: number; extensiveShare?: number }) => {
    const edge = authoringDocument.graph.edges.find((candidate) =>
      candidate.kind === "directed" && candidate.source === spec.exposure && candidate.target === spec.outcome);
    if (!edge) return;
    const outputs: import("@nudagitty/core").ParameterRef[] = [{ kind: "edge_coefficient", edgeId: edge.id }];
    const equation = authoringDocument.dgp.nodeEquations[spec.outcome]?.template;
    if (equation?.gate?.coefficients[spec.exposure] !== undefined) {
      outputs.push({ kind: "gate_coefficient", nodeId: spec.outcome, sourceId: spec.exposure });
    }
    const existing = authoringDocument.dgp.constraints.find((item) => item.kind === "imposed_effect");
    const datasetId = authoringDocument.data.attachments.find((item) => item.nodeId === spec.outcome)?.datasetId;
    commitCommands([{
      kind: "impose_constraint",
      constraint: {
        id: existing?.id ?? `constraint:imposed:${encodeURIComponent(edge.id)}`,
        kind: "imposed_effect",
        exposure: spec.exposure,
        outcome: spec.outcome,
        target: spec.target,
        ...(spec.extensiveShare === undefined ? {} : { extensiveShare: spec.extensiveShare }),
        ...(datasetId ? { datasetId } : {}),
        outputs
      }
    }]);
  }, [authoringDocument, commitCommands]);

  const clearImposedEffectIntent = useCallback(() => {
    const constraint = authoringDocument.dgp.constraints.find((item) => item.kind === "imposed_effect");
    if (constraint) commitCommands([{ kind: "clear_constraint", constraintId: constraint.id }]);
  }, [authoringDocument.dgp.constraints, commitCommands]);

  const fitParameterIntent = useCallback((ref: ParameterRef) => {
    const nodeId = ref.kind === "edge_coefficient"
      ? authoringDocument.graph.edges.find((edge) => edge.id === ref.edgeId)?.target
      : ref.nodeId;
    if (!nodeId) return;
    const outcome = authoringDocument.data.attachments.find((attachment) => attachment.nodeId === nodeId);
    const node = authoringDocument.graph.nodes.find((candidate) => candidate.id === nodeId);
    if (!outcome || !node) {
      window.alert("Fit requires an observed outcome attachment.");
      return;
    }
    const predictors = authoringDocument.graph.edges
      .filter((edge) => edge.kind === "directed" && edge.target === nodeId && authoringDocument.dgp.edgeRealizations[edge.id]?.kind === "equation")
      .flatMap((edge) => {
        const attachment = authoringDocument.data.attachments.find((candidate) =>
          candidate.nodeId === edge.source && candidate.datasetId === outcome.datasetId);
        return attachment ? [{ nodeId: edge.source, attachmentId: attachment.id, edgeIds: [edge.id] }] : [];
      });
    const existing = authoringDocument.dgp.fits.find((fit) => fit.kind === "equation" && fit.nodeId === nodeId);
    const outputs = [...new Map([...(existing?.kind === "equation" ? existing.outputs : []), ref]
      .map((item) => [JSON.stringify(item), item])).values()];
    commitCommands([{
      kind: "fit_parameters",
      fit: {
        kind: "equation",
        id: existing?.id ?? `fit:equation:${encodeURIComponent(nodeId)}`,
        nodeId,
        datasetId: outcome.datasetId,
        outcome: { nodeId, attachmentId: outcome.id },
        predictors,
        outputs,
        family: fitFamilyFor(node, normalizeNodeMechanism(document.simulation.nodes[nodeId]))
      }
    }]);
  }, [authoringDocument, commitCommands, document.simulation.nodes]);

  const authorParameterIntent = useCallback((ref: ParameterRef) => {
    const nodeMechanism = ref.kind === "edge_coefficient" ? null : normalizeNodeMechanism(document.simulation.nodes[ref.nodeId]);
    const value = ref.kind === "edge_coefficient"
      ? normalizeEdgeMechanism(document.simulation.edges[ref.edgeId]).coefficient
      : ref.kind === "node_intercept"
        ? nodeMechanism!.intercept
        : ref.kind === "node_response"
          ? readTemplateParameter(authoringDocument.dgp, ref)
          : null;
    if (value !== null) commitCommands([{ kind: "set_parameter", ref, value }]);
  }, [commitCommands, document.simulation]);

  const unsetParameterIntent = useCallback((ref: ParameterRef) => {
    commitCommands([{ kind: "unset_parameter", ref }]);
  }, [commitCommands]);

  const setNodeDataModeIntent = useCallback((nodeId: string, mode: "read" | "fit" | "author") => {
    let block = Object.values(authoringDocument.dgp.empiricalBlocks).find((candidate) =>
      candidate.members.some((member) => member.nodeId === nodeId));
    const attachment = authoringDocument.data.attachments.find((item) => item.nodeId === nodeId);
    if (mode === "read" && !block && attachment) {
      const sibling = Object.values(authoringDocument.dgp.empiricalBlocks).find((candidate) =>
        candidate.datasetId === attachment.datasetId && candidate.sourceNodeId);
      block = sibling ? {
        ...sibling,
        members: [...sibling.members, { nodeId, column: attachment.column, attachmentId: attachment.id }]
      } : {
        id: `empirical:rows:${encodeURIComponent(attachment.datasetId)}:${encodeURIComponent(nodeId)}`,
        datasetId: attachment.datasetId,
        sourceFingerprint: null,
        members: [{ nodeId, column: attachment.column, attachmentId: attachment.id }],
        sampling: "independent_rows"
      };
    }
    const sourceRelationEdgeIds = authoringDocument.graph.edges
      .filter((edge) => edge.target === nodeId && (
        authoringDocument.dgp.edgeRealizations[edge.id]?.kind === "source_relation" ||
        Boolean(block?.sourceNodeId && edge.source === block.sourceNodeId)))
      .map((edge) => edge.id);
    if (mode === "read") {
      if (block) commitCommands([{ kind: "use_observed_rows", block, relationEdgeIds: sourceRelationEdgeIds }]);
      return;
    }
    if (mode === "author") {
      commitCommands([{ kind: "use_equation", nodeId, sourceRelationEdgeIds }]);
      return;
    }
    const outcome = authoringDocument.data.attachments.find((attachment) => attachment.nodeId === nodeId);
    const node = authoringDocument.graph.nodes.find((candidate) => candidate.id === nodeId);
    if (!outcome || !node) return;
    const outputs: ParameterRef[] = [];
    for (const parameter of authoringDocument.dgp.parameters) {
      if (parameter.authority.kind === "derived") continue;
      if ("nodeId" in parameter.ref && parameter.ref.nodeId === nodeId) {
        outputs.push(parameter.ref);
        continue;
      }
      if (parameter.ref.kind === "edge_coefficient") {
        const edgeId = parameter.ref.edgeId;
        if (authoringDocument.graph.edges.some((edge) => edge.id === edgeId && edge.target === nodeId)) outputs.push(parameter.ref);
      }
    }
    const predictors = authoringDocument.graph.edges
      .filter((edge) => edge.kind === "directed" && edge.target === nodeId && authoringDocument.dgp.edgeRealizations[edge.id]?.kind === "equation")
      .flatMap((edge) => {
        const attachment = authoringDocument.data.attachments.find((candidate) =>
          candidate.nodeId === edge.source && candidate.datasetId === outcome.datasetId);
        return attachment ? [{ nodeId: edge.source, attachmentId: attachment.id, edgeIds: [edge.id] }] : [];
      });
    const existing = authoringDocument.dgp.fits.find((fit) => fit.kind === "equation" && fit.nodeId === nodeId);
    commitCommands([{
      kind: "fit_parameters",
      fit: {
        kind: "equation",
        id: existing?.id ?? `fit:equation:${encodeURIComponent(nodeId)}`,
        nodeId,
        datasetId: outcome.datasetId,
        outcome: { nodeId, attachmentId: outcome.id },
        predictors,
        outputs,
        family: fitFamilyFor(node, normalizeNodeMechanism(document.simulation.nodes[nodeId]))
      }
    }]);
  }, [authoringDocument, commitCommands, document.simulation.nodes]);

  const changeWorkbenchMode = useCallback((mode: WorkbenchMode) => {
    trackAnalyticsEvent("mode_changed", { mode });
    setWorkbenchMode(mode);
  }, [setWorkbenchMode]);

  const createNewDocument = useCallback(() => {
    trackAnalyticsEvent("graph_action", { action: "new_graph" });
    closePaperNetwork();
    openDocument(emptyStateDocument(), null, true);
    window.history.pushState(null, "", WORKBENCH_ROUTE_PATH);
  }, [closePaperNetwork, openDocument]);

  const importDataDocument = useCallback((nextDocument: GraphDocumentV3) => {
    trackAnalyticsEvent("graph_action", { action: "import_csv" });
    closePaperNetwork();
    openDocument(nextDocument, null, true);
    window.history.pushState(null, "", WORKBENCH_ROUTE_PATH);
    setShowImport(false);
  }, [closePaperNetwork, openDocument]);

  const exportGraphSvg = useCallback(() => {
    trackAnalyticsEvent("export_clicked", { format: "svg" });
    exportSvg();
  }, []);

  const exportGraphBitmap = useCallback((format: "png" | "jpeg") => {
    trackAnalyticsEvent("export_clicked", { format });
    exportBitmap(format);
  }, []);

  const renderWorkspaceHandle = (key: string, vertical = compactWorkspace) => (
    <PanelResizeHandle key={key} className={vertical ? "workspace-resize-handle vertical" : "workspace-resize-handle"} />
  );

  const renderEditorPane = (order: number) => (
    <Panel id="editor" defaultSize={compactWorkspace ? 30 : isBasicMode ? 22 : 28} minSize={compactWorkspace ? 22 : 18} className="workspace-panel editor-pane" key="editor">
      <aside className={`side-panel module-pane editor-column${diagnosticsEntries.length > 0 ? " with-diagnostics" : ""}`} aria-label="Editor">
        {diagnosticsEntries.length > 0 && (
          <ChecksPanel entries={diagnosticsEntries} onRun={() => setDiagnosticsRunNonce((n) => n + 1)} onOpen={selectNoiseNode} />
        )}
        <ModuleFrame
          tone="edit"
          label="Edit"
          title={selectedNode ? "Node editor" : selectedEdge ? "Connection editor" : "DAG editor"}
          detail={selectedNode ? nodeDisplayName(selectedNode) : selectedEdge ? `${displayNodeName(selectedEdge.source)} → ${displayNodeName(selectedEdge.target)}` : "Select a node or arrow"}
        >
          {isBasicMode && !basicResultsOpen && (
            <button type="button" className="demo-show-result-button" onClick={() => setBasicResultsOpen(true)}>
              Show result
            </button>
          )}
          <SelectionEditor
            mode={workbenchMode}
            node={selectedNode}
            edge={selectedEdge}
            simulation={simulation}
            derived={simulationDerived}
            document={document}
            intent={authoringDocument}
            outputPair={isBasicMode ? defaultOutputPair : activeOutputPair}
            onToggleRole={toggleRole}
            onRename={renameNodeById}
            onDeleteNode={deleteNodeById}
            onNodeMechanism={updateNodeMechanism}
            onNodeResponseLaw={changeNodeResponseLaw}
            onVariableChange={updateVariableModel}
            onOverride={setOverride}
            onSelectionCondition={setSelectionCondition}
            onCoefficient={updateEdgeCoefficient}
            onEdgeMechanism={updateEdgeMechanism}
            onDeleteEdge={deleteEdgeById}
            onSetDataMode={setNodeDataModeIntent}
            onPinNumber={fitParameterIntent}
            onUnpinKey={authorParameterIntent}
            onUnlearnNumber={unsetParameterIntent}
            // Re-author the imposed ESTIMAND (target and/or how the story splits across the two margins).
            // We never set coefficients: the v3 constraint transaction DERIVES gamma/delta from the estimand.
            onImposedEffect={updateImposedEffectIntent}
            // CREATE one. The target comes from outside the data (an experiment, a policy goal); the split is
            // seeded from what the data can honestly say about the SHAPE. Coefficients are never touched.
            onImposeEffect={imposeEffectIntent}
            onClearImposedEffect={clearImposedEffectIntent}
            // Family + its canonical link move together, in one commit — shared with the guardrail's fix.
            onChangeFamily={changeNodeFamily}
            // A point mass is a discontinuity; no edge mechanism can represent it. It gets its own NODE,
            // unwired — the user decides what it causes. See docs/scope-boundary.md.
            onAddIndicator={(id) => commitAuthoring(addPointMassIndicatorV3(authoringDocument, id))}
            onAddDummies={(id) => commitAuthoring(addCategoryDummiesV3(authoringDocument, id))}
            onAuthorNumber={authorParameterIntent}
            onAddStatisticalFactor={addStatisticalFactor}
            onStatisticalModel={setStatisticalModel}
            // A DERIVED gate coefficient is changed by moving the STORY, on the effect's pad.
            onSelectEdge={selectEdge}
          />
        </ModuleFrame>
      </aside>
    </Panel>
  );

  // A compact shared link can omit carried rows while retaining attachment fingerprints. Previously that was
  // silent (empty columns, a broken fit); now we say it and offer exact reattachment.
  const missingData = useMemo(() => missingDatasets(authoringDocument), [authoringDocument]);

  // REPLAY: which nodes are reading their data column, and therefore which drawn arrows are dead. The
  // targets are the nodes with dead arrows pointing INTO them — those, and only those, are what the banner
  // offers to fit. A plain covariate replaying its column is CORRECT (that is the whole point of a plasmode);
  // it only becomes a problem once you draw a structural edge into it and expect that edge to do something.
  const replay = useMemo(() => {
    const state = replayState(document);
    const factorGenerated = new Set(Object.entries(authoringDocument.scenario.valueSources ?? {}).flatMap(([nodeId, source]) =>
      source.kind === "statistical_model" || source.kind === "fitted_model" || source.kind === "distribution_source" ? [nodeId] : []));
    const replayNodes = state.replayNodes.filter((nodeId) => !factorGenerated.has(nodeId));
    const replaying = new Set(replayNodes);
    const inertEdges = state.inertEdges.filter((id) => {
      const target = document.graph.edges.find((edge) => edge.id === id)?.target;
      return target !== undefined && replaying.has(target);
    });
    const outcome = document.graph.nodes.find((node) => node.roles?.outcome)?.id;
    const outcomeReplays = outcome !== undefined && replaying.has(outcome);
    const targets = [...new Set(inertEdges
      .map((id) => document.graph.edges.find((e) => e.id === id)?.target)
      .filter((t): t is string => t !== undefined))];
    return { ...state, replayNodes, inertEdges, outcomeReplays, targets, any: targets.length > 0 || outcomeReplays };
  }, [activeExampleId, authoringDocument, inferenceArtifacts]);
  const labelOf = useCallback(
    (id: string) => document.graph.nodes.find((n) => n.id === id)?.label ?? id,
    [document]
  );
  const modelReplayTargets = useCallback((ids: string[]) => {
    const requested = new Set(ids);
    for (const edge of authoringDocument.graph.edges) {
      if (edge.kind !== "directed" || !requested.has(edge.target)) continue;
      if (authoringDocument.dgp.edgeRealizations[edge.id]?.kind !== "equation") continue;
      if (authoringDocument.data.attachments.some((attachment) => attachment.nodeId === edge.source)) {
        requested.add(edge.source);
      }
    }
    const selected = authoringDocument.graph.nodes
      .map((node) => node.id)
      .filter((id) => requested.has(id) && authoringDocument.data.attachments.some((attachment) => attachment.nodeId === id));
    setInferenceSelectionIds(selected);
    const modeled = new Set(Object.values(authoringDocument.dgp.statisticalModel?.factors ?? {}).map((factor) => factor.nodeId));
    const next = selected.find((id) => !modeled.has(id)) ?? selected[0];
    if (next) setSelection({ kind: "node", id: next });
  }, [authoringDocument.data.attachments, authoringDocument.dgp.edgeRealizations, authoringDocument.dgp.statisticalModel?.factors, authoringDocument.graph.edges, authoringDocument.graph.nodes]);
  const fitDgpIntent = useCallback(() => {
    const nodeIds = Object.entries(authoringDocument.dgp.nodeSources).flatMap(([nodeId, source]) => {
      if (source.kind !== "empirical") return [];
      const hasEquationParent = authoringDocument.graph.edges.some((edge) =>
        edge.target === nodeId && authoringDocument.dgp.edgeRealizations[edge.id]?.kind === "equation");
      return hasEquationParent ? [nodeId] : [];
    });
    const commands = nodeIds.flatMap((nodeId) => {
      const command = equationFitCommandForNode(authoringDocument, document, nodeId);
      return command ? [command] : [];
    });
    if (commands.length > 0) commitCommands(commands);
  }, [authoringDocument, commitCommands, document]);

  const canvasFittedMarginals = useMemo(() => fittedMarginals(authoringDocument), [authoringDocument.data, authoringDocument.scenario.distributionSources, authoringDocument.scenario.valueSources, authoringDocument.graph.nodes]);
  const statisticalCanvasEdges = useMemo(() => statisticalEdgeDisplays(authoringDocument, inferenceArtifacts), [authoringDocument, inferenceArtifacts]);
  const renderCanvasPane = (order: number) => (
    <Panel id="canvas" defaultSize={compactWorkspace ? 42 : isBasicMode ? (basicResultsOpen ? 48 : 78) : presentationActive ? 58 : 44} minSize={compactWorkspace ? 32 : 32} className="workspace-panel canvas-panel" key="canvas">
      <FlowGraphCanvas
        mode={workbenchMode}
        graph={visibleGraph}
        sourceGraph={document.graph}
        selection={selection}
        tool={tool}
        edgeSource={edgeSource}
        analysis={focusedAnalysis}
        simulation={simulation}
        derived={simulationDerived}
        edgeMechanisms={document.simulation.edges}
        fittedMarginals={canvasFittedMarginals}
        statisticalEdgeDisplays={statisticalCanvasEdges}
        modulations={modulations}
        copulaCouplings={copulaCouplings}
        jointSources={jointSources}
        hiddenSourceNodeIds={Object.values(authoringDocument.dgp.empiricalBlocks).filter(b => b.sourceNodeId && b.members.every(m => authoringDocument.scenario.valueSources?.[m.nodeId]?.kind === "distribution_source")).map(b => b.sourceNodeId!)}
        showProvenance={showProvenance}
        nodeProvenanceById={provenance.nodes}
        edgeProvenanceById={provenance.edges}
        causalAssertionsByEdgeId={causalAssertionsByEdgeId}
        relationSemanticsByEdgeId={relationSemanticsByEdgeId}
        causalGraphStatus={focusedCausalGraphStatus}
        onCausalGraphStatusChange={updateCausalGraphStatus}
        residualVerdicts={residualVerdicts}
        disabledEdgeIds={new Set(Object.entries(document.simulation.edges).filter(([, mechanism]) => !mechanism.enabled).map(([id]) => id))}
        inertEdgeIds={new Set(replay.inertEdges)}
        highlightedEdges={highlightedEdges}
        ancestorIds={ancestorIds}
        showNoiseNodes={showNoiseNodes}
        pending={resultsPending}
        onSelect={setSelection}
        onMultiSelectionChange={setInferenceSelectionIds}
        onAddNode={addNodeAt}
        onMoveNode={(id, position) => replaceGraph(updateNode(document.graph, id, { position }))}
        onNodeClick={(id) => tool === "edge" ? createOrSelectEdge(id) : tool === "couple" ? createOrSelectCoupling(id) : selectNode(id)}
        onNoiseClick={selectNoiseNode}
        onEdgeClick={selectEdge}
        onEdgeControl={(edge) => replaceGraph(upsertEdge(document.graph, edge))}
        onResample={resample}
        onOpenJointLab={(source) => source?.kind === "distribution" ? setShowDistributionSources(true) : openJointLab(source?.kind)}
        onSelectCoupling={selectCoupling}
        onWireMany={wireManyToTarget}
        onAdjustMany={adjustMany}
        onCoupleMany={coupleMany}
        onDeleteMany={deleteMany}
      />
      {couplingHint && <div className="couple-hint error" role="status">{couplingHint}</div>}
      {relationPrompt && (() => {
        const relation = document.graph.edges.find((edge) => edge.id === relationPrompt.edgeIds[0]);
        if (!relation) return null;
        const source = document.graph.nodes.find((node) => node.id === relation.source)?.label ?? relation.source;
        const target = document.graph.nodes.find((node) => node.id === relation.target)?.label ?? relation.target;
        const label = relationPrompt.edgeIds.length === 1 ? `${source} → ${target}` : `${relationPrompt.edgeIds.length} new relations into ${target}`;
        return (
          <div className="wire-prompt relation-semantics-prompt" role="dialog" aria-label="Choose relation meaning">
            <span><b>{label}</b>: what {relationPrompt.edgeIds.length === 1 ? "does this relation" : "do these relations"} assert?</span>
            <div className="wire-prompt-actions">
              <button type="button" className="wp-fit" onClick={() => chooseRelationSemantics(true, true)}>Statistical + causal</button>
              <button type="button" onClick={() => chooseRelationSemantics(true, false)}>Statistical only</button>
              <button type="button" className="wp-leave" onClick={() => chooseRelationSemantics(false, true)}>Causal only</button>
            </div>
            <small>Statistical relations factorize or generate values. Causal relations enter identification and do(·) questions.</small>
          </div>
        );
      })()}
      {/* REPLAY — the loudest thing on the canvas, because it is the quietest failure in the app.
          Every imported node replays its data column, which DISCARDS its incoming structural edges. So a
          freshly drawn DAG generates nothing, and if the OUTCOME is replaying then do() is exactly 0 — a
          precise, confident, structurally-guaranteed-wrong causal effect. Not dismissible: the state is not
          a notification, it is what the model currently IS. It clears when an equation or probability
          factor explicitly becomes the scenario source. */}
      {replay.any && !relationPrompt && (
        <div className="wire-prompt replay" role="status">
          <span>
            {replay.outcomeReplays ? (
              <>
                <b>Nothing is being generated.</b> <b>{replay.targets.length}</b>{" "}
                {replay.targets.length === 1 ? "variable is" : "variables are"} replaying{" "}
                {replay.targets.length === 1 ? "its" : "their"} real data column, so your{" "}
                <b>
                  {replay.inertEdges.length}{" "}
                  {replay.inertEdges.length === 1 ? "arrow has" : "arrows have"} no effect
                </b>{" "}
                — and because the outcome is one of them, <b>do() cannot move it</b>: the re-simulated oracle
                has nothing to report. This is an <b>adjustment</b> graph, not a data-generating model yet.
              </>
            ) : (
              <>
                <b>
                  {replay.inertEdges.length}{" "}
                  {replay.inertEdges.length === 1 ? "arrow isn’t running." : "arrows aren’t running."}
                </b>{" "}
                {replay.inertEdges.length === 1 ? "It points" : "They point"} into{" "}
                <b>{replay.targets.map((t) => labelOf(t)).join(", ")}</b>, which{" "}
                {replay.targets.length === 1 ? "replays its" : "replay their"} real data column — so{" "}
                {replay.inertEdges.length === 1 ? "its coefficient has" : "those coefficients have"}{" "}
                <b>no effect on the simulation</b>. They still define the adjustment set.
              </>
            )}
          </span>
          <div className="wire-prompt-actions">
            <button type="button" className="wp-fit" onClick={() => modelReplayTargets(replay.targets)}>
              Define probability law for {replay.targets.map((t) => labelOf(t)).join(" + ")} →
            </button>
          </div>
        </div>
      )}
      {missingData.length > 0 && (
        <div className="wire-prompt data-missing" role="status">
          <span>
            This model reads from imported data (<b>{missingData.join(", ")}</b>) that a share link can&rsquo;t carry —
            those columns are <b>empty</b>, so the fit and the results are not real. Re-upload the CSV to restore it.
          </span>
          <div className="wire-prompt-actions">
            <button type="button" className="wp-fit" onClick={() => setShowImport(true)}>Re-upload CSV →</button>
          </div>
        </div>
      )}
    </Panel>
  );

  const distributionSourcesActive = activeDistributionSources(authoringDocument).length > 0;
  const renderDistributionResultsPane = () => <Panel id="distribution-results" defaultSize={30} minSize={22} className="workspace-panel outputs-panel"><aside className="side-panel module-pane"><DistributionResults document={authoringDocument} simulation={simulation}/></aside></Panel>;
  const renderDemoResultsPane = (order: number) => distributionSourcesActive ? renderDistributionResultsPane() : (
    <Panel id="demo-results" defaultSize={compactWorkspace ? 28 : 30} minSize={compactWorkspace ? 24 : 22} className="workspace-panel results-pane" key="demo-results">
      <aside className="side-panel module-pane basic-results-column" aria-label="Results">
        <QuestionSpacePanel document={computationDocument} space={questionSpace} derived={simulationDerived} pair={estimatorPair} onPair={setScatterPair} />
        <ModuleFrame
          tone="output"
          label="Output"
          title="Result"
          detail="Observed association and adjusted estimate"
          pending={resultPendingActive(resultsPending)}
          action={<button type="button" aria-label="Close results" onClick={() => setBasicResultsOpen(false)}><X size={16} /></button>}
        >
          <DemoResultPanel
            graph={document.graph}
            simulation={simulation}
            derived={simulationDerived}
            pair={defaultOutputPair}
            summary={basicRelationSummary}
            context={basicDemoContext}
            pending={resultsPending}
            moduleId={activeExample?.outputModule ?? null}
            computedOutput={completedOutput}
            binaryOutput={demoBinaryAdjustmentOutput}
            unified={demoUnifiedAdjustment}
            recommendedAdjustmentId={basicRecommendedAdjustmentId}
            onPair={setScatterPair}
            onSelectNode={selectNode}
            onAdjustRecommended={(id) => {
              if (!nodeAdjusted(document.graph, id)) toggleRole(id, "adjusted");
              selectNode(id);
            }}
            onClearOverrides={clearOverrides}
            onClearSelections={clearSelections}
          />
        </ModuleFrame>
      </aside>
    </Panel>
  );

  const renderProOutputsPane = (order: number) => distributionSourcesActive ? renderDistributionResultsPane() : (
    <Panel id="outputs" defaultSize={compactWorkspace ? 28 : presentationActive ? 42 : 28} minSize={compactWorkspace ? 24 : 22} className="workspace-panel outputs-panel" key="outputs">
      <div className="question-space-output-shell">
      <QuestionSpacePanel document={computationDocument} space={questionSpace} derived={simulationDerived} pair={estimatorPair} onPair={setScatterPair} />
      <PanelGroup orientation="vertical" className="workspace-output-panel-group">
        {showAdjustedOutputColumn && (
          <Panel id="adjusted" defaultSize={showPairwiseScatter ? 58 : 100} minSize={30} className="workspace-panel">
              <aside className="side-panel module-pane adjusted-output-column">
                <ModuleFrame
                  tone="output"
                  label={outputFrame?.label ?? (frameOperation === "adjust" ? "Output"
                      : frameOperation === "condition" ? "Conditioned output"
                        : frameOperation === "select" ? "Selected output"
                          : "Diagnosis")}
                  title={adjustedFrameTitle}
                  detail={adjustedFrameDetail}
                  pending={resultPendingActive(resultsPending)}
                >
                  {!observedSurvival && showAnalysisControls && (
                    <AnalysisQuestionEditor
                      graph={document.graph}
                      analysis={authoringDocument.analysis}
                      plan={focusedPlan}
                      pair={activeOutputPair}
                      simulation={simulation}
                      onPair={setScatterPair}
                      onPlanChange={updateFocusedPlan}
                    />
                  )}
                  <AdjustedOutputPanel
                    moduleId={activeExample?.outputModule ?? null}
                    computedOutput={completedOutput}
                    auxDiagnosis={!activeExample?.outputModule || auxEstimandTrustworthy ? structuralAux : null}
                    binaryOutput={binaryAdjustmentOutput}
                    continuousOutput={binaryContinuousAdjustmentOutput}
                    unified={unifiedAdjustment}
                    continuousEffect={continuousEffect ? {
                      comparison: continuousEffect,
                      xLabel: document.graph.nodes.find((node) => node.id === continuousEffect.xId)?.label ?? continuousEffect.xId,
                      yLabel: document.graph.nodes.find((node) => node.id === continuousEffect.yId)?.label ?? continuousEffect.yId
                    } : null}
                    categoricalEffect={categoricalEffect ? {
                      comparison: categoricalEffect,
                      xLabel: document.graph.nodes.find((node) => node.id === categoricalEffect.xId)?.label ?? categoricalEffect.xId,
                      yLabel: document.graph.nodes.find((node) => node.id === categoricalEffect.yId)?.label ?? categoricalEffect.yId
                    } : null}
                    outcomeModelSpec={outcomeModelSpec}
                    onOutcomeModelSpecChange={setOutcomeModelSpec}
                    document={document}
                    pending={resultsPending}
                    mode="normal"
                    identificationValid={focusedAnalysis.totalEffect.valid}
                    focusedPredictorId={selectedNode?.id}
                  />
                </ModuleFrame>
              </aside>
          </Panel>
        )}
        {showAdjustedOutputColumn && showPairwiseScatter && renderWorkspaceHandle("adjusted-pairwise", true)}
        {showPairwiseScatter && (
          <Panel id="pairwise" defaultSize={showAdjustedOutputColumn ? 42 : 100} minSize={22} className="workspace-panel">
          <aside className="side-panel module-pane pairwise-column">
            <ModuleFrame
              tone="output"
              label="Output"
              title="Observed association"
              detail="The crude, unadjusted comparison — the same view as the adjusted estimate, before adjustment"
              pending={resultPendingActive(pairwisePending)}
              className="compact-pairwise-frame"
            >
              {observedSurvival
                ? <WhatIfStrategySurvivalCurve summary={observedSurvival.summary} survivalTime={observedSurvival.survivalTime} denominatorsOpen={false} methodId="naive" methodLabel="Observed (crude)" />
                : <>
                  {!showAdjustedOutputColumn && showAnalysisControls && (
                    <AnalysisQuestionEditor
                      graph={document.graph}
                      analysis={authoringDocument.analysis}
                      plan={focusedPlan}
                      pair={activeOutputPair}
                      simulation={simulation}
                      onPair={setScatterPair}
                      onPlanChange={updateFocusedPlan}
                    />
                  )}
                  <ScatterplotPanel
                    graph={document.graph}
                    analysis={authoringDocument.analysis}
                    plan={focusedPlan}
                    simulation={simulation}
                    derived={simulationDerived}
                    pair={activeOutputPair}
                    pending={pairwisePending}
                    simulationSpec={document.simulation}
                    continuousEffect={continuousEffect}
                    onSelectNode={selectNode}
                  />
                </>}
            </ModuleFrame>
          </aside>
          </Panel>
        )}
      </PanelGroup>
      </div>
    </Panel>
  );

  const renderPractitionerModulesDrawer = () => (
    <section className="advanced-drawer practitioner-modules-drawer">
      <details>
        <summary>Practitioner modules</summary>
        <div className="practitioner-modules-grid">
          <DesignModulePanel mode={workbenchMode} />
        </div>
      </details>
    </section>
  );

  return (
    <NodeNamesProvider nodes={document.graph.nodes}>
    <div className={`app-shell mode-${workbenchMode} ${basicResultsOpen ? "results-open" : ""}${presentationActive ? " presentation-mode" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <Sigma size={20} />
          <span>Nudagitty</span>
        </div>
        {!paperNetworkOpen && !isBasicMode && !presentationActive && <div className="toolbar" aria-label="Main tools">
          <IconButton label="Select" active={tool === "select"} onClick={() => setTool("select")}><MousePointer2 size={18} /></IconButton>
          <IconButton label="Variable" active={tool === "node"} onClick={() => setTool("node")}><CirclePlus size={18} /></IconButton>
          <IconButton label="Connect" active={tool === "edge"} onClick={() => setTool("edge")}><ArrowRight size={18} /></IconButton>
          <IconButton label="Couple (confounder dependence)" active={tool === "couple"} onClick={() => { setTool(tool === "couple" ? "select" : "couple"); setEdgeSource(null); setCouplingHint(null); }}><Waypoints size={18} /></IconButton>
          <IconButton label="Delete" onClick={deleteSelection} disabled={!selection}><Trash2 size={18} /></IconButton>
          <IconButton label="Undo" onClick={undo} disabled={history.length === 0}><Undo2 size={18} /></IconButton>
          <IconButton label="Redo" onClick={redo} disabled={future.length === 0}><Redo2 size={18} /></IconButton>
        </div>}
        {!paperNetworkOpen && <div className="toolbar" aria-label="Model actions">
          {isBasicMode ? <>
            <BasicExampleTabs activeExampleId={activeExampleId} onSelect={loadExample} />
            <ExampleMenu mode={workbenchMode} activeExampleId={activeExampleId} workspaceModified={workspaceModified} onSelect={loadExample} onOpenGlossary={() => setShowGlossary(true)} />
          </> : <>
            {!presentationActive && <IconButton label="New" onClick={createNewDocument}><FilePlus2 size={18} /></IconButton>}
            {!presentationActive && <IconButton label="Import data (CSV → nodes)" onClick={() => setShowImport(true)}><FileUp size={18} /></IconButton>}
            {!presentationActive && <IconButton label="Distribution sources" pressed={showDistributionSources} onClick={() => setShowDistributionSources(true)}><FlaskConical size={18} /></IconButton>}
            {!presentationActive && <details className="advanced-modeling"><summary>Advanced modeling</summary><button onClick={openGraphInference}>Fit / infer selected model</button><p>Legacy probability factors and inference.</p></details>}
            {!presentationActive && <IconButton label="Take the tour" pressed={tutorialStep !== null} onClick={() => setTutorialStep((step) => (step === null ? 0 : null))}><GraduationCap size={18} /></IconButton>}
            <ExampleMenu mode={workbenchMode} activeExampleId={activeExampleId} workspaceModified={workspaceModified} onSelect={loadExample} onOpenGlossary={() => setShowGlossary(true)} />
            <IconButton label="Explain this example" pressed={showExplanation} onClick={() => setShowExplanation((open) => { if (!open) trackInfoOverlayOpened("explanation"); return !open; })}><Info size={18} /></IconButton>
            {activeInsight && <IconButton label="What's surprising here" pressed={showInsight} onClick={() => setShowInsight((open) => !open)}><Lightbulb size={18} /></IconButton>}
            <IconButton label="Data-generating process" pressed={showDgp} onClick={() => setShowDgp((open) => !open)}><Sigma size={18} /></IconButton>
            <IconButton label="Glossary" pressed={showGlossary} onClick={() => setShowGlossary((open) => !open)}><BookOpen size={18} /></IconButton>
            <IconButton label="Overlap / positivity" pressed={showOverlap} badge={positivity === "ok" ? null : positivity} onClick={() => setShowOverlap((open) => !open)}><Blend size={18} /></IconButton>
            <IconButton label="Data — the current sample" pressed={showData} badge={dataOrphans.length > 0 ? "warning" : null} onClick={() => setShowData((open) => !open)}><Table size={18} /></IconButton>
            <IconButton label="Provenance" pressed={showProvenance} onClick={toggleProvenance}><Palette size={18} /></IconButton>
            <input
              ref={snapshotInputRef}
              type="file"
              accept=".nudagitty.json,application/json"
              aria-label="Open Nudagitty snapshot"
              className="screen-reader-only"
              onChange={openSnapshotFile}
            />
            {!presentationActive && <>
              <IconButton label="Open" onClick={() => snapshotInputRef.current?.click()}><Upload size={18} /></IconButton>
              <IconButton label="Download" onClick={downloadSnapshot}><Download size={18} /></IconButton>
              <IconButton label={shareStatusLabel(compactShareStatus, "Compact link")} onClick={copyCompactShareLink}><Share2 size={18} /></IconButton>
              <IconButton label={shareStatusLabel(fullShareStatus, "Full link")} onClick={copyFullShareLink}><Share2 size={18} /></IconButton>
              <IconButton label="SVG" onClick={exportGraphSvg}><Download size={18} /></IconButton>
              <IconButton label="PNG" onClick={() => exportGraphBitmap("png")}><Camera size={18} /></IconButton>
            </>}
            <IconButton label="Presentation" active={presentationActive} pressed={presentationActive} onClick={() => setPresentationMode((active) => !active)}><Presentation size={18} /></IconButton>
          </>}
        </div>}
        {/* Demo/Pro ModeToggle hidden for now — app is pro-only. */}
      </header>
      {restoredWorkspace && (
        <div className="workspace-status-banner" role="status">
          <strong>Restored your autosaved workspace.</strong>
          <span>{activeExample ? `Based on ${activeExample.title}.` : "This is your previous local draft."}</span>
          <button type="button" onClick={dismissRestoredWorkspace}>Dismiss</button>
        </div>
      )}
      {!migrationNoticeDismissed && (authoringDocument.metadata.migrationNotices?.length ?? 0) > 0 && (
        <div className="workspace-status-banner" role="status">
          <strong>Simulation model updated.</strong>
          <span>{authoringDocument.metadata.migrationNotices!.at(-1)}</span>
          <button type="button" onClick={() => setMigrationNoticeDismissed(true)}>Dismiss</button>
        </div>
      )}
      {showExplanation && (
        <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Example explanation" onClick={() => setShowExplanation(false)}>
          <div className="explanation-modal" onClick={(event) => event.stopPropagation()}>
            <div className="explanation-modal-header">
              <strong>{activeExample?.title ?? "Explanation"}</strong>
              <button type="button" aria-label="Close explanation" onClick={() => setShowExplanation(false)}><X size={16} /></button>
            </div>
            <ExampleExplanation
              exampleId={activeExample?.id ?? ""}
              denouement={activeDenouement ?? CUSTOM_DENOUEMENT}
              title={activeExample?.title ?? document.title}
            />
          </div>
        </div>
      )}
      {showInsight && activeInsight && (
        <ExampleInsightModal insight={activeInsight} onClose={() => setShowInsight(false)} />
      )}
      {showDistributionSources && <DistributionSourcePanel document={authoringDocument} selectedNodeIds={inferenceSelectionIds} onCommit={commitAuthoring} onClose={() => setShowDistributionSources(false)} onImport={() => { setShowDistributionSources(false); setShowImport(true); }} />}
      {showInference && (
        <GraphInferencePanel
          document={authoringDocument}
          selectedNodeIds={inferencePanelNodeIds}
          onCommit={commitAuthoring}
          onClose={() => setShowInference(false)}
        />
      )}
      {showGlossary && (
        <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Glossary" onClick={() => setShowGlossary(false)}>
          <div className="explanation-modal disambiguation-map-modal" onClick={(event) => event.stopPropagation()}>
            <div className="explanation-modal-header">
              <strong>Glossary — the vocabulary, mapped to structure</strong>
              <button type="button" aria-label="Close glossary" onClick={() => setShowGlossary(false)}><X size={16} /></button>
            </div>
            <DisambiguationMap onOpenExample={(id) => { loadExample(id); setShowGlossary(false); }} />
          </div>
        </div>
      )}
      {showDgp && (
        <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Data-generating process" onClick={() => setShowDgp(false)}>
          <div className="explanation-modal wide" onClick={(event) => event.stopPropagation()}>
            <div className="explanation-modal-header">
              <strong>Data-generating process — {activeExample?.title ?? document.title}</strong>
              <button type="button" aria-label="Close data-generating process" onClick={() => setShowDgp(false)}><X size={16} /></button>
            </div>
            <div className="jointdgm-tabs" role="tablist" aria-label="Data-generating process">
              <button type="button" role="tab" aria-selected={dgpTab === "structural"} className={`jointdgm-tab${dgpTab === "structural" ? " active" : ""}`} onClick={() => setDgpTab("structural")}>
                Structural equations
              </button>
              <button type="button" role="tab" aria-selected={dgpTab === "joint"} className={`jointdgm-tab${dgpTab === "joint" ? " active" : ""}`} onClick={() => setDgpTab("joint")}>
                Joint / dependence{hasCopulaSource ? <span className="jointdgm-dot" aria-hidden="true" /> : null}
              </button>
              <button type="button" role="tab" aria-selected={dgpTab === "replay"} className={`jointdgm-tab${dgpTab === "replay" ? " active" : ""}`} onClick={() => setDgpTab("replay")}>
                Replay{hasPlasmodeSource ? <span className="jointdgm-dot jointdgm-dot--plasmode" aria-hidden="true" /> : null}
              </button>
            </div>
            {dgpTab === "structural" && <DgpInspector document={document} intent={authoringDocument} simulation={simulation} sections="structural" pair={activeOutputPair} />}
            {dgpTab === "joint" && (distributionSourcesActive ? <div className="distribution-results"><p>Fitted sources generate these columns jointly. This grouping does not assert a causal relationship.</p>{activeDistributionSources(authoringDocument).map(source => <DistributionSummary key={source.id} source={source}/>)}</div> :
              <>
                <DgpInspector document={document} intent={authoringDocument} simulation={simulation} sections="dependence" />
                <CopulaBlockEditor key={activeExample?.id ?? "custom"} document={document} onCommit={commitCopulaBlock} />
              </>
            )}
            {dgpTab === "replay" && (
              <PlasmodeSourcePanel
                document={authoringDocument}
                onSetJointMode={(datasetId, mode) => commitCommands([{
                  kind: "set_empirical_sampling",
                  datasetId,
                  sampling: mode === "shared" ? "joint_rows" : "independent_rows"
                }])}
                fittable={fittableDgpIntent(authoringDocument)}
                onFitDgp={fitDgpIntent}
              />
            )}
          </div>
        </div>
      )}
      {tutorialStep !== null && (
        <TutorialController
          steps={LALONDE_TUTORIAL}
          step={tutorialStep}
          ctx={{ document, showJointLab: showDgp && dgpTab !== "structural", jointSources }}
          onGoto={(index) => setTutorialStep(index)}
          onExit={() => setTutorialStep(null)}
          onAction={runTutorialAction}
        />
      )}
      {showImport && (
        <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Import data" onClick={() => setShowImport(false)}>
          <div className="explanation-modal" onClick={(event) => event.stopPropagation()}>
            <div className="explanation-modal-header">
              <strong>Import data — CSV → nodes</strong>
              <button type="button" aria-label="Close import" onClick={() => setShowImport(false)}><X size={16} /></button>
            </div>
            <ImportDataModal onImport={importDataDocument} onClose={() => setShowImport(false)} />
          </div>
        </div>
      )}
      {showData && (
        <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Data table" onClick={() => setShowData(false)}>
          <div className="explanation-modal wide" onClick={(event) => event.stopPropagation()}>
            <div className="explanation-modal-header">
              <strong>Data — the current sample · {activeExample?.title ?? document.title}</strong>
              <button type="button" aria-label="Close data table" onClick={() => setShowData(false)}><X size={16} /></button>
            </div>
            <DataTablePanel graph={document.graph} simulation={simulation} title={activeExample?.title ?? document.title} orphanColumns={dataOrphans} />
            <DataPrepNote />
          </div>
        </div>
      )}
      {showOverlap && (
        <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="Overlap / positivity" onClick={() => setShowOverlap(false)}>
          <div className="explanation-modal" onClick={(event) => event.stopPropagation()}>
            <div className="explanation-modal-header">
              <strong>Overlap / positivity — {activeExample?.title ?? document.title}</strong>
              <button type="button" aria-label="Close overlap diagnostic" onClick={() => setShowOverlap(false)}><X size={16} /></button>
            </div>
            <OverlapInspector overlap={overlapDiagnostic} />
          </div>
        </div>
      )}
      {paperNetworkOpen ? (
        <main className="paper-network-app-main">
          <PaperNetworkView study={K562_NETWORK_STUDY} onClose={closePaperNetwork} />
        </main>
      ) : <>
      <AnalysisSampleBanner simulation={simulation} pending={simulationPending} onClearSelections={clearSelections} />

      <main className="workspace">
        <PanelGroup orientation={compactWorkspace ? "vertical" : "horizontal"} className="workspace-panel-group">
          {compactWorkspace ? (
            <>
              {renderCanvasPane(1)}
              {isBasicMode && basicResultsOpen && (
                <>
                  {renderWorkspaceHandle("canvas-results")}
                  {renderDemoResultsPane(2)}
                </>
              )}
              {!isBasicMode && (
                <>
                  {renderWorkspaceHandle("canvas-outputs")}
                  {renderProOutputsPane(2)}
                </>
              )}
              {!presentationActive && (
                <>
                  {renderWorkspaceHandle("before-editor")}
                  {renderEditorPane(3)}
                </>
              )}
            </>
          ) : (
            <>
              {!presentationActive && (
                <>
                  {renderEditorPane(1)}
                  {renderWorkspaceHandle("editor-canvas")}
                </>
              )}
              {renderCanvasPane(2)}
              {isBasicMode && basicResultsOpen && (
                <>
                  {renderWorkspaceHandle("canvas-results")}
                  {renderDemoResultsPane(3)}
                </>
              )}
              {!isBasicMode && (
                <>
                  {renderWorkspaceHandle("canvas-outputs")}
                  {renderProOutputsPane(3)}
                </>
              )}
            </>
          )}
        </PanelGroup>

        {!isBasicMode && !presentationActive && renderPractitionerModulesDrawer()}

        {!isBasicMode && !presentationActive && <section className="advanced-drawer">
          <details>
            <summary>Advanced diagnostics and artifacts</summary>
            <div className="advanced-grid">
              <Section title="Interventions + sample filters" pending={simulationPending}>
                <ScenarioPanel
                  document={document}
                  simulation={simulation}
                  pending={simulationPending}
                  onResample={resample}
                  onClearOverrides={clearOverrides}
                  onClearSelections={clearSelections}
                />
              </Section>
              <Section title="View Mode">
                <RadioGroup value={viewMode} options={[
                  ["normal", "normal"],
                  ["moral", "moral graph"],
                  ["correlation", "correlation graph"],
                  ["equivalence", "equivalence class"]
                ]} onChange={(value) => setViewMode(value as ViewMode)} />
              </Section>
              <Section title="Coloring">
                <Checkbox label="causal paths" checked={showCausal} onChange={setShowCausal} />
                <Checkbox label="biasing paths" checked={showBiasing} onChange={setShowBiasing} />
                <Checkbox label="ancestral structure" checked={showAncestors} onChange={setShowAncestors} />
              </Section>
              <Section title="Simulation Diagnostics" pending={simulationPending}>
                <SimulationDiagnosticsPanel
                  document={document}
                  simulation={simulation}
                  empiricalDraws={empiricalDraws}
                  onEmpiricalDraws={updateEmpiricalDraws}
                  onSeed={setSeed}
                />
              </Section>
              <Section title="Causal Effect Identification" pending={analysisPending}>
                <select value={effectKind} onChange={(event) => setEffectKind(event.target.value as EffectKind)}>
                  <option value="total">Adjustment (total effect)</option>
                  <option value="direct">Adjustment (direct effect)</option>
                  <option value="causalOdds">Adjustment (causal odds ratio)</option>
                  <option value="instrument">Instrumental variable</option>
                </select>
                <EffectPanel effectKind={effectKind} analysis={focusedAnalysis} />
              </Section>
              <Section title="Testable Implications" pending={analysisPending}>
                <ImplicationPanel analysis={focusedAnalysis} />
              </Section>
              <Section title="Model Code">
                <CodeMirror
                  value={modelText}
                  height="220px"
                  basicSetup={{ lineNumbers: false, foldGutter: false }}
                  onChange={(value) => {
                    setModelText(value);
                    setModelDirty(value !== serializeModel(document));
                  }}
                />
                {modelDirty && <button type="button" onClick={updateModelFromText}><Braces size={15} /> Update DAG</button>}
              </Section>
              <Section title="Summary" pending={analysisPending}>
                <SummaryPanel analysis={focusedAnalysis} />
              </Section>
              <Section title="Bibliography">
                <BibliographyPanel topic={bibliographyTopic} onTopic={setBibliographyTopic} />
              </Section>
              <Section title="Export">
                <button type="button" onClick={() => downloadText("nudagitty-model.dagitty", serializeModel(document))}><Download size={15} /> model code</button>
                <button type="button" onClick={() => downloadText("nudagitty-model.tex", tikzDocument(document.graph))}><Download size={15} /> TikZ</button>
                <button type="button" onClick={() => exportGraphBitmap("jpeg")}><Camera size={15} /> JPEG</button>
              </Section>
              <Section title="Workbench TODOs">
                <RoadmapTodoPanel />
              </Section>
            </div>
          </details>
        </section>}
      </main>
      </>}
    </div>
    </NodeNamesProvider>
  );
}

function graphEmpiricalDraws(graph: GraphModel): number {
  if (graph.nodes.length === 0) return EMPIRICAL_DRAW_DEFAULT;
  const requested = graph.nodes.reduce((max, node) => {
    const variable = normalizeVariableModel(node.variable);
    return Math.max(max, variable.simulation.sampleSize);
  }, EMPIRICAL_DRAW_MIN);
  return clampDrawCount(requested);
}


async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy failed");
}
