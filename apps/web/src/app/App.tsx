import { useEstimandResult } from "./workers/useEstimandResult";
import { defaultEstimandQuery } from "@nudagitty/core";
import { nodeValueChoice, setNodeValueChoice } from "@nudagitty/core";
import { NodeSourceToggle } from "../workbench/modeling/NodeSourceToggle";
import { AnalysisModelsControls } from "../workbench/modeling/AnalysisModelsControls";
import { UnifiedAdjustmentReadout } from "../workbench/results/modules/components";
import type {
  AnalysisPlan,
  AnalysisReport,
  EffectKind,
  GraphModel,
  InferenceRunArtifact,
  ModelDocument,
  ModelFacet,
  NodeRoleFlags,
  OutcomeModelSpec,
  SimulationResult,
  ViewMode
} from "@nudagitty/core";
import {
  activeDistributionSources,
  addCategoryDummiesV3,
  addPointMassIndicatorV3,
  analysisIntentFromLegacyGraph,
  analysisPlanForQuestion,
  analyzeGraph,
  analyzeQuestionSpace,
  causalGraphProjection,
  cohortFromSimulationResult,
  distributionSourceMembership,
  documentDgpProvenance,
  edgeId,
  exampleDenouement,
  EXAMPLES,
  findEdge,
  findNode,
  legacyComputationDocument,
  modelFacetDocument,
  modelFacetGraph,
  documentObservedData,
  normalizeVariableModel,
  orphanDataColumns,
  observedAnalysisSample,
  parseModel,
  plasmodeSources,
  relationSemantics,
  residualDiagnostics,
  runGraphDocumentSimulation,
  serializeModel,
  sourceFamilyLabel,
  upsertEdge,
  withAnalysisPlan
} from "@nudagitty/core";
import CodeMirror from "@uiw/react-codemirror";
import "@xyflow/react/dist/style.css";
import {
  ArrowRight,
  Blend,
  BookOpen,
  Braces,
  Camera,
  CirclePlus,
  Download,
  FilePlus2,
  FileUp,
  FlaskConical,
  GraduationCap,
  Info,
  Lightbulb,
  MousePointer2,
  Palette,
  Presentation,
  Redo2,
  Share2,
  Sigma,
  Table,
  Trash2,
  Undo2,
  Upload,
  Waypoints,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Panel, Group as PanelGroup, Separator as PanelResizeHandle } from "react-resizable-panels";
import { startEngagementMilestones, trackAnalyticsEvent, trackInfoOverlayOpened } from "./telemetry/analytics";
import { clampDrawCount, EMPIRICAL_DRAW_DEFAULT, EMPIRICAL_DRAW_MIN } from "../workbench/editing/scenario/constants";
import { CUSTOM_DENOUEMENT } from "../workbench/examples/constants";
import { exampleRoutePath, WORKBENCH_ROUTE_PATH } from "./routes";
import { useMediaQuery } from "../shared/useMediaQuery";
import { useModelCommands } from "./useModelCommands";
import { generatorFromModel } from "@nudagitty/core";
import { useScenarioActions } from "../workbench/editing/scenario/useScenarioActions";
import { useWorkspaceNavigation } from "./useWorkspaceNavigation";
import { FlowGraphCanvas } from "../workbench/canvas/FlowGraphCanvas";
import { ModelComparisonEditor } from "../workbench/modeling/ModelComparisonEditor";
import type { ModelFocus, ModelPart } from "../workbench/modeling/ModelComparisonEditor";
import { ModelComparisonResults } from "../workbench/modeling/ModelComparisonResults";
import { statisticalEdgeDisplays } from "../workbench/canvas/statisticalEdgeDisplay";
import type { DatasetReference, JointSourceCloud } from "../workbench/canvas/types";
import { useCanvasEditing } from "../workbench/canvas/useCanvasEditing";
import { shouldShowAdjustedOutputColumn } from "../workbench/results/adjustment/adjustmentOutput";
import { nodeDisplayName } from "../shared/labels";
import { resultPendingActive } from "../workbench/results/comparison/relationSummary";
import { buildSimulationDerivedCache } from "../shared/simulation/scatterStats";
import { Checkbox, IconButton, ModuleFrame, RadioGroup, Section } from "../shared/controls/index";
import { CopulaBlockEditor } from "../workbench/sources/copula/CopulaBlockEditor";
import { DataTablePanel } from "../workbench/data/DataTablePanel";
import { ImportDataModal } from "../workbench/data/ImportDataModal";
import { builtInDatasetDocument } from "../workbench/data/builtInDataset";
import { layoutImportedDocument } from "../workbench/data/importLayout";
import { PlasmodeSourcePanel } from "../workbench/data/PlasmodeSourcePanel";
import { fittableDgpIntent, useFitActions } from "../workbench/editing/useFitActions";
import { useMechanismEditing } from "../workbench/editing/useMechanismEditing";
import { SelectionEditor } from "../workbench/editing/VariableEditor";
import { ExampleExplanation } from "../workbench/examples/ExampleExplanation";
import { ExampleMenu } from "../workbench/examples/ExampleMenu";
import { documentMatchesExample } from "../workbench/examples/identity";
import { useAppTelemetry } from "./telemetry/useAppTelemetry";
import { useCanvasOverlays } from "../workbench/canvas/useCanvasOverlays";
import { useComputationWorkers } from "./workers/useComputationWorkers";
import { useContinuousEffect } from "../workbench/results/comparison/useContinuousEffect";
import { useDerivedGraphs } from "./workers/useDerivedGraphs";
import { modelComputationInputs, withGraphLayout } from "./workers/graphSignatures";
import { useOutputComputations } from "../workbench/results/useOutputComputations";
import { useOverlapDiagnostic } from "../workbench/results/diagnostics/useOverlapDiagnostic";
import { useUnifiedAdjustment } from "../workbench/results/adjustment/useUnifiedAdjustment";
import { ExampleInsightModal } from "../workbench/examples/ExampleInsightModal";
import { exampleInsight } from "../workbench/examples/exampleInsights";
import { GraphInferenceControls } from "../workbench/inference/GraphInferenceControls";
import { GraphFitResults, useGraphFitResults } from "../workbench/inference/GraphFitResults";
import { loadInferenceArtifacts, saveInferenceArtifact } from "../workbench/inference/runStore";
import { DgpInspector } from "../workbench/results/diagnostics/DgpInspector";
import { DisambiguationMap } from "../workbench/examples/glossary/DisambiguationMap";
import { displayNodeName } from "../shared/labels";
import { WhatIfStrategySurvivalCurve } from "../workbench/results/modules";
import { OverlapInspector } from "../workbench/results/diagnostics/OverlapInspector";
import { QuestionSpacePanel } from "../workbench/results/question/QuestionSpacePanel";
import type { OutputContext } from "../workbench/results/types";
import { BibliographyPanel, EffectPanel, ImplicationPanel, SummaryPanel } from "../workbench/results/diagnostics/AnalysisPanels";
import { AnalysisQuestionEditor } from "../workbench/results/question/AnalysisPlanEditor";
import { ChecksPanel } from "../workbench/editing/ChecksPanel";
import { DataPrepNote } from "../workbench/data/DataPrepNote";
import { AnalysisSampleBanner, ScenarioPanel, SimulationDiagnosticsPanel } from "../workbench/editing/scenario/ScenarioControls";
import { DesignModulePanel, RoadmapTodoPanel } from "../workbench/results/diagnostics/DesignModules";
import { AdjustedOutputPanel } from "../workbench/results/AdjustedOutputPanel";
import { ObservedExploration } from "../workbench/results/comparison/ObservedExploration";
import { ScatterplotPanel } from "../workbench/results/comparison/ScatterplotPanel";
import { K562_NETWORK_STUDY } from "../pages/papers/k562Study";
import { PaperNetworkView } from "../pages/papers/PaperNetworkView";
import { missingDatasets } from "./persistence/serialization";
import { useProjectFiles } from "./persistence/useProjectFiles";
import { emptyStateDocument } from "./persistence/workspace";
import {
  downloadText,
  exportBitmap,
  exportSvg,
  hashMatchesPaperNetwork,
  shareStatusLabel,
  tikzDocument
} from "./persistence/exportDocument";
import { NodeNamesProvider } from "../shared/NodeNames";
import { FullPrecisionContext } from "../shared/ResultNumber";
import { reconcileScatterPair } from "../workbench/results/question/pairs";
import { DistributionResults } from "../workbench/sources/DistributionResults";
import { DistributionSourcePanel } from "../workbench/sources/DistributionSourcePanel";
import { DistributionSummary } from "../workbench/sources/DistributionSummary";
import { nodeDistributionViews } from "@nudagitty/core";
import type { DistributionModelContext } from "@nudagitty/core";
import { useWorkbenchStore } from "./state/workbenchStore";
import { LALONDE_CONFOUNDERS, LALONDE_OUTCOME, LALONDE_TREATMENT, LALONDE_TUTORIAL } from "../workbench/tutorial/lalondeTutorial";
import { TutorialController } from "../workbench/tutorial/TutorialController";

export function App() {
  const [fullPrecision, setFullPrecision] = useState(() => {
    try { return localStorage.getItem("nudagitty.fullPrecisionResults") === "true"; }
    catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("nudagitty.fullPrecisionResults", String(fullPrecision)); }
    catch { /* Display preferences remain usable when browser storage is unavailable. */ }
  }, [fullPrecision]);
  const authoringDocument = useWorkbenchStore((state) => state.document);
  // Read-only computations retain their inputs across layout-only transactions.
  // Editors and commits always use the current authoring document.
  const computationalModel = useMemo(() => authoringDocument, modelComputationInputs(authoringDocument));
  const hasRecordedData = useMemo(() => {
    const data = documentObservedData(computationalModel);
    return computationalModel.data.attachments.some(a => {
      const binding = data.column(a.nodeId);
      return binding && (data.resolve(binding)?.dataset.rows.length ?? 0) > 0;
    });
  }, [computationalModel.data]);
  const modelFacet = useWorkbenchStore(state => state.modelFacet);
  const setModelFacet = useWorkbenchStore(state => state.setModelFacet);
  const [modelFocus, setModelFocus] = useState<ModelFocus | null>(null);
  const unionGraph = useMemo(() => modelFacetGraph(authoringDocument), [authoringDocument]);
  const editingDocument = useMemo(() => {
    const view = modelFacetDocument(authoringDocument, modelFacet);
    return { ...view, graph: { ...view.graph, nodes: authoringDocument.graph.nodes.map(n => view.graph.nodes.find(member => member.id === n.id) ?? n) } };
  }, [authoringDocument, modelFacet]);
  const scatterPair = useWorkbenchStore((state) => state.scatterPair);
  const focusedPair = useMemo(
    () => reconcileScatterPair(authoringDocument.graph, scatterPair, authoringDocument.analysis),
    [authoringDocument.analysis, authoringDocument.graph, scatterPair]
  );
  const focusedQuestion = useMemo(
    () => ({ treatments: [focusedPair.x], outcome: focusedPair.y }),
    [focusedPair.x, focusedPair.y]
  );
  // A fallback plot pair is not a user-specified causal question.
  const hasFocusedQuestion = authoringDocument.analysis.questionSpace.exposureCandidates.includes(focusedPair.x)
    && authoringDocument.analysis.questionSpace.outcomeCandidates.includes(focusedPair.y)
    && focusedPair.x !== focusedPair.y;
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
  const projectedDocument = useMemo(
    () => legacyComputationDocument(computationalModel, hasFocusedQuestion ? focusedQuestion : undefined),
    [computationalModel, focusedQuestion, hasFocusedQuestion]
  );
  const document = useMemo(() => ({ ...projectedDocument, updatedAt: authoringDocument.updatedAt,
    graph: withGraphLayout(projectedDocument.graph, authoringDocument.graph)
  }), [projectedDocument, authoringDocument.graph, authoringDocument.updatedAt]);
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

  const activeExampleId = useWorkbenchStore((state) => state.activeExampleId);
  const workspaceModified = useWorkbenchStore((state) => state.workspaceModified);
  const restoredWorkspace = useWorkbenchStore((state) => state.restoredWorkspace);
  const [migrationNoticeDismissed, setMigrationNoticeDismissed] = useState(false);
  const modelText = useWorkbenchStore((state) => state.modelText);
  const modelDirty = useWorkbenchStore((state) => state.modelDirty);
  const commitAuthoring = useWorkbenchStore((state) => state.commit);
  const { commitCommands, commitCopulaBlock } = useModelCommands();
  const { commitCommands: commitSelectedModelCommands } = useModelCommands(modelFacet);

  const focusedPlan = useMemo(
    () => analysisPlanForQuestion(computationalModel.analysis, focusedQuestion, computationalModel.graph),
    [computationalModel, focusedQuestion]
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
  const moveNode = useWorkbenchStore((state) => state.moveNode);
  const setSelection = useWorkbenchStore((state) => state.setSelection);
  const setTool = useWorkbenchStore((state) => state.setTool);
  const setEdgeSource = useWorkbenchStore((state) => state.setEdgeSource);
  const setViewMode = useWorkbenchStore((state) => state.setViewMode);
  const setEffectKind = useWorkbenchStore((state) => state.setEffectKind);
  const setBibliographyTopic = useWorkbenchStore((state) => state.setBibliographyTopic);
  const setShowCausal = useWorkbenchStore((state) => state.setShowCausal);
  const setShowBiasing = useWorkbenchStore((state) => state.setShowBiasing);
  const setShowAncestors = useWorkbenchStore((state) => state.setShowAncestors);

  const openDocument = useWorkbenchStore((state) => state.openDocument);
  const dismissRestoredWorkspace = useWorkbenchStore((state) => state.dismissRestoredWorkspace);
  const setModelText = useWorkbenchStore((state) => state.setModelText);
  const setModelDirty = useWorkbenchStore((state) => state.setModelDirty);
  const setScatterPair = useWorkbenchStore((state) => state.setScatterPair);
  const [simulation, setSimulation] = useState<SimulationResult>(() =>
    runGraphDocumentSimulation(authoringDocument));

  const [analysis, setAnalysis] = useState<AnalysisReport>(() => analyzeGraph(causalGraphProjection(authoringDocument, document.graph)));
  const snapshotInputRef = useRef<HTMLInputElement | null>(null);
  const [paperNetworkOpen, setPaperNetworkOpen] = useState(() => hashMatchesPaperNetwork(window.location.hash));
  const [showExplanation, setShowExplanation] = useState(false);
  const [showDgp, setShowDgp] = useState(false);
  const [inferenceSelectionIds, setInferenceSelectionIds] = useState<string[]>([]);
  const [completedFitId, setCompletedFitId] = useState<string>();
  const [inferenceArtifacts, setInferenceArtifacts] = useState<Record<string, InferenceRunArtifact>>({});
  const savedGraphFits = useGraphFitResults(computationalModel);
  const [predictionDiagnosticsOpen, setPredictionDiagnosticsOpen] = useState(false);
  const [fitDetailsOpen, setFitDetailsOpen] = useState(false);
  const [causalResultsOpen, setCausalResultsOpen] = useState(true);
  useEffect(() => setCausalResultsOpen(true), [authoringDocument.id]);
  const [showInsight, setShowInsight] = useState(false);
  // The DGP module is now tabbed: structural equations · the confounder joint (copula) · replay (plasmode).
  // This merges the former separate "Joint / DGM" modal — same object, so they belong under one roof.
  const [dgpTab, setDgpTab] = useState<"structural" | "joint" | "replay">("structural");
  const [tutorialStep, setTutorialStep] = useState<number | null>(null);
  const [showGlossary, setShowGlossary] = useState(false);
  const [showOverlap, setShowOverlap] = useState(false);
  const [showData, setShowData] = useState(false);
  const [dataSource, setDataSource] = useState<{ datasetId: string; column: string } | null>(null);
  const openDataset = useCallback((datasetId: string, column: string) => {
    setDataSource({ datasetId, column });
    setShowData(true);
  }, []);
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
    [authoringDocument.metadata.causal.edgeAssertions, authoringDocument.dgp.edgeRealizations, authoringDocument.dgp.empiricalBlocks, document.graph]
  );
  const {
    visibleGraph,
    analysisSignature,
    analysisGraph,
    setAnalysisResultSignature,
    simulationSignature,
    setSimulationResultSignature,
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
  const useLiveStudy = focusedPlan.sampleSource === "live" || focusedPlan.sampleSource === undefined && !hasRecordedData;
  const observedSample = useMemo(() => useLiveStudy ? null : observedAnalysisSample(computationalModel, [estimatorPair.x, estimatorPair.y]) ?? {
    ...simulation, values: {}, nodeStates: {}, contributions: {}, changedNodes: [], diagnostics: ["Choose paired recorded columns, or explicitly select a live synthetic study."],
    conditioning: { ...simulation.conditioning, totalSamples: 0, acceptedSamples: 0, effectiveSampleSize: 0 }
  }, [computationalModel, estimatorPair.x, estimatorPair.y, useLiveStudy, simulation]);
  const liveStudy = useMemo(() => useLiveStudy && focusedPlan.studyRows
    ? runGraphDocumentSimulation({ ...computationalModel, scenario: { ...computationalModel.scenario, generatedRows: focusedPlan.studyRows } }) : simulation,
  [computationalModel, useLiveStudy, focusedPlan.studyRows, simulation]);
  const analysisSample = observedSample ?? liveStudy;
  const unselectedObservations = useMemo(() => observedSample && Object.keys(computationalModel.scenario.selections).length
    ? observedAnalysisSample({ ...computationalModel, scenario: { ...computationalModel.scenario, selections: {} } }, [estimatorPair.x, estimatorPair.y]) ?? undefined
    : observedSample ?? undefined,
  [computationalModel, estimatorPair.x, estimatorPair.y, observedSample]);
  const observedCohort = useMemo(() => cohortFromSimulationResult(analysisSample), [analysisSample]);
  const analysisDerived = useMemo(() => buildSimulationDerivedCache(analysisSample), [analysisSample]);
  const benchmarkQuery = useMemo(() => ({ ...defaultEstimandQuery, kind: "ate" as const,
    source: useLiveStudy ? "current" as const : "benchmark" as const,
    integrationDraws: focusedPlan.quantity?.integrationDraws ?? 10000 }), [useLiveStudy, focusedPlan.quantity?.integrationDraws]);
  const benchmarkResult = useEstimandResult(computationalModel, estimatorPair.x, estimatorPair.y, benchmarkQuery);
  const outputContext = useMemo<OutputContext>(() => ({
    analysis: focusedAnalysis,
    document: computationDocument,
    simulation: analysisSample,
    benchmark: benchmarkResult,
    sampleSource: observedSample ? "observed" : "simulated",
    unselectedObservations,
    outcomeModelSpec,
    analysisModelSource: focusedPlan.modelSource,
    propensityPseudocount: focusedPlan.propensityPseudocount
  }), [benchmarkResult, focusedAnalysis, computationDocument, analysisSample, observedSample, unselectedObservations, outcomeModelSpec, focusedPlan.propensityPseudocount, focusedPlan.modelSource]);
  const [distributionContext, setDistributionContext] = useState<DistributionModelContext>("reference");
  const distributions = useMemo(() => {
    const views = nodeDistributionViews(computationalModel, simulationPending ? undefined : simulation, distributionContext);
    if (computationalModel.referenceDgp) {
      const generatorViews = nodeDistributionViews(modelFacetDocument(computationalModel, "dgp"));
      for (const [id, view] of Object.entries(views)) {
        view.referenceModel = generatorViews[id]?.model ?? null;
        view.analystRole = Object.values(computationalModel.dgp.statisticalModel?.factors ?? {}).some(f => f.nodeId === id) ? "modeled" : "input";
      }
    }
    return views;
  }, [computationalModel, simulation, simulationPending, distributionContext]);
  const simulationDerived = useMemo(() => buildSimulationDerivedCache(simulation), [simulation]);
  const selectedNode = selection?.kind === "node" ? findNode(document.graph, selection.id) : undefined;
  const selectedEdge = selection?.kind === "edge" ? findEdge(unionGraph, selection.id) : undefined;
  const activeExample = EXAMPLES.find((example) => example.id === activeExampleId) ?? null;
  const activeDenouement = activeExample ? exampleDenouement(activeExample.id) : null;
  // TEMP per-example "surprising finding" card (see insights/exampleInsights.ts) — its own top-bar button,
  // shown only when the current example has one. The seed of an example-specific tutorial.
  const activeInsight = exampleInsight(activeExampleId);

  const presentationActive = presentationMode && !paperNetworkOpen;
  const compactWorkspace = useMediaQuery("(max-width: 1120px)");
  const empiricalDraws = graphEmpiricalDraws(document.graph);
  const { highlightedEdges, ancestorIds, modulations } = useCanvasOverlays(analysisGraph, focusedAnalysis, showCausal, showBiasing, showAncestors, document);
  const {
    completedOutput,
    structuralAux,
    auxEstimandTrustworthy,
    observedSurvival,
    activeOutputPair,
    binaryAdjustmentOutput,
    binaryContinuousAdjustmentOutput,
    frameOperation
  } = useOutputComputations(outputContext, analysisDerived, activeExample, computationDocument, scatterPair, document, focusedPlan);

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
    : frameOperation === "adjust" ? "Compare estimates for the selected adjustment variables"
      : frameOperation === "condition" ? "Each stratum shown separately — not combined or standardized"
        : frameOperation === "select" ? "Restricted to the selected sub-population; the complement is unobserved"
          : "Derived from the DAG structure — set an operation on a variable to refine the estimand");
  const showAdjustedOutputColumn = shouldShowAdjustedOutputColumn(computationDocument, analysisSample, activeExample?.outputModule ?? null, activeOutputPair);
  // Keep the raw scatter visible for continuous exposures (the cloud IS the teaching view, e.g. the
  // collider examples) even when the adjusted column also shows its estimand/structure; hide it only
  // for binary adjustment, where it would just duplicate the adjusted estimate.
  const exposureNodeForLayout = computationDocument.graph.nodes.find((node) => node.id === activeOutputPair.x);
  const exposureBinaryForLayout = exposureNodeForLayout ? normalizeVariableModel(exposureNodeForLayout.variable).valueType === "binary" : true;
  const showPairwiseScatter = (!hasRecordedData || hasFocusedQuestion) && outputPresentation?.pairwise !== "hidden" && (!showAdjustedOutputColumn || !exposureBinaryForLayout);

  const { unifiedAdjustment } = useUnifiedAdjustment(
    activeExample,
    computationDocument,
    computationalModel.analysis,
    computationalModel.graph,
    analysisDerived,
    activeOutputPair,
    observedCohort,
    computationalModel,
    benchmarkResult
  );
  const { continuousEffect, categoricalEffect } = useContinuousEffect(activeExample, computationDocument.graph, computationDocument.simulation, analysisSample, activeOutputPair, outcomeModelSpec, computationalModel, useLiveStudy ? "current" : "benchmark", focusedPlan.quantity?.integrationDraws ?? 10000);
  const {
    copulaCouplings,
    createOrSelectCoupling,
    selectCoupling,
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
  } = useCanvasEditing(editingDocument, focusedPlan, focusedQuestion, updateFocusedPlan);

  const selectModelNodes = useCallback((ids: string[]) => {
    setInferenceSelectionIds(ids);
    setSelection(ids.length ? { kind: "node", id: ids[ids.length - 1]! } : null);
  }, [setSelection]);
  useEffect(() => { selectModelNodes(authoringDocument.scenario.runBindings?.find(b => b.em)?.em?.nodeIds ?? []); }, [authoringDocument.id, selectModelNodes]);
  const modelSelectionIds = selection?.kind === "edge"
    ? unionGraph.edges.filter(e => e.id === selection.id).map(e => e.target)
    : inferenceSelectionIds;
  const openModelPart = (nodeId: string, facet: ModelFacet, part: ModelPart) => {
    setModelFacet(facet);
    selectModelNodes([nodeId]);
    setModelFocus(previous => ({ nodeId, part, nonce: (previous?.nonce ?? 0) + 1 }));
  };
  const fitComparisonNode = (nodeId: string) => openModelPart(nodeId, "analyst", "response");

  // Shared source descriptors. Observed row sources use local dataset references on the canvas;
  // parametric sources retain their joint cloud. Both keep the underlying model wiring.
  const jointSources = useMemo<JointSourceCloud[]>(() => {
    const clouds: JointSourceCloud[] = [];
    for (const block of projectedDocument.simulation.copulaBlocks ?? []) {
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
    for (const source of plasmodeSources(computationalModel)) {
      // A cloud represents a SHARED joint — needs ≥2 coupled covariates. A single-target source (e.g. the
      // independent variant's per-covariate `Src_*` nodes) has no joint to show, so it stays a plain node.
      if (source.covariates.length < 2) continue;
      clouds.push({ id: `plasmode:${source.sourceId}`, kind: "plasmode", nodeIds: source.covariates.map((c) => c.nodeId), moderatorIds: [], label: "shared hidden causes", sublabel: "real rows", sourceId: source.sourceId });
    }
    const active = activeDistributionSources(computationalModel);
    const generated = new Set(active.flatMap(s => s.members.map(m => m.nodeId)));
    const remaining = clouds.map(cloud => ({ ...cloud, nodeIds: cloud.nodeIds.filter(id => !generated.has(id)) })).filter(cloud => cloud.nodeIds.length);
    for (const source of active) remaining.push({ id: source.id, kind: "distribution", nodeIds: source.members.map(m => m.nodeId), moderatorIds: [], label: "fitted distribution", sublabel: sourceFamilyLabel(source.fit.family) });
    return remaining;
  }, [projectedDocument, computationalModel]);
  const hasCopulaSource = jointSources.some((cloud) => cloud.kind === "copula");
  const datasetReferences = useMemo<Record<string, DatasetReference>>(() => {
    const ids = Object.keys(authoringDocument.data.datasets);
    return Object.fromEntries([...authoringDocument.data.attachments].reverse().map(attachment => [attachment.nodeId, {
      id: attachment.datasetId,
      index: ids.indexOf(attachment.datasetId) + 1,
      name: authoringDocument.data.datasets[attachment.datasetId]?.name ?? attachment.datasetId,
      column: attachment.column
    }]));
  }, [authoringDocument.data]);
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
    let graph = authoringDocument.graph;
    const has = (id: string) => graph.nodes.some((node) => node.id === id);
    for (const confounder of LALONDE_CONFOUNDERS) {
      if (!has(confounder)) continue;
      for (const target of [LALONDE_TREATMENT, LALONDE_OUTCOME]) {
        if (has(target)) graph = upsertEdge(graph, { id: edgeId(confounder, target, "directed"), source: confounder, target, kind: "directed" });
      }
    }
    replaceGraph(graph);
  }, [authoringDocument.graph, replaceGraph]);

  // Provenance overlay: each node/edge's origin (authored / read-from-data / pinned-by-fit) + the
  // elements whose pinned numbers just moved (for the change flash).
  const provenance = useMemo(() => {
    return documentDgpProvenance(authoringDocument);
  }, [authoringDocument]);
  const causalAssertionsByEdgeId = useMemo(
    () => new Map(Object.entries(document.metadata.causal.edgeAssertions)),
    [document.metadata.causal.edgeAssertions]
  );
  const relationSemanticsByEdgeId = useMemo(() => new Map(authoringDocument.graph.edges.map((edge) =>
    [edge.id, relationSemantics(authoringDocument, edge.id)]
  )), [authoringDocument]);
  // The residual IS the estimated disturbance ε, so its check verdict lives on the always-shown ε satellites.
  // residualDiagnostics caches by fit signature, so recomputing every commit is cheap (only changed fits re-run).
  const [diagnosticsRunNonce, setDiagnosticsRunNonce] = useState(0);
  const residualDiagnosticsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof residualDiagnostics>>();
    // These tests inspect legacy equation parameters, not graph-native fitted factors.
    // The model comparison computes residuals from the actual selected probability law.
    if (authoringDocument.referenceDgp) return map;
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
  const dataOrphans = useMemo(() => orphanDataColumns(authoringDocument), [authoringDocument.data]);
  const { overlapDiagnostic, positivity } = useOverlapDiagnostic(computationDocument, observedCohort, computationalModel, focusedPlan);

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

  const {
    setStatisticalModel,
    addStatisticalFactor,
    updateNodeMechanism,
    updateVariableModel,
    updateEdgeMechanism,
    updateEdgeCoefficient,
    changeNodeFamily,
    changeNodeResponseLaw
  } = useMechanismEditing(authoringDocument, document, commitCommands);

  const updateModelFromText = useCallback(() => {
    const parsed = parseModel(modelText, document.title);
    commitCommands([
      { kind: "replace_graph", graph: parsed.document.graph },
      { kind: "update_analysis", analysis: analysisIntentFromLegacyGraph(parsed.document.graph) }
    ]);
  }, [commitCommands, document.title, modelText]);
  const { loadExample } = useWorkspaceNavigation(useCallback(() => setPaperNetworkOpen(false), []));

  const loadSnapshotState = useCallback((nextDocument: ModelDocument, nextExampleId: string | null, artifacts: InferenceRunArtifact[] = []) => {
    const canonical = documentMatchesExample(nextDocument, nextExampleId);
    openDocument(nextDocument, nextExampleId, !canonical);
    if (artifacts.length > 0) {
      setInferenceArtifacts(Object.fromEntries(artifacts.flatMap((artifact) => [[artifact.hash, artifact], [artifact.run.id, artifact]])));
      for (const artifact of artifacts) void saveInferenceArtifact(artifact, nextDocument.title);
    }
    setTool("select");
    setEdgeSource(null);
    resetShareStatus();
    setPaperNetworkOpen(false);
    window.history.replaceState(null, "", canonical && nextExampleId ? exampleRoutePath(nextExampleId) : WORKBENCH_ROUTE_PATH);
  }, [openDocument, setEdgeSource, setTool]);
  const {
    compactShareStatus,
    fullShareStatus,
    resetShareStatus,
    openSnapshotFile,
    downloadSnapshot,
    copyCompactShareLink,
    copyFullShareLink
  } = useProjectFiles(authoringDocument, activeExampleId, inferenceArtifacts, loadSnapshotState);

  const closePaperNetwork = useCallback(() => {
    setPaperNetworkOpen(false);
    if (hashMatchesPaperNetwork(window.location.hash)) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  }, []);
  const { setOverride, resample, setSeed, clearOverrides, clearSelections, updateEmpiricalDraws, setSelectionCondition } = useScenarioActions(authoringDocument, document, commitCommands);

  const {
    updateImposedEffectIntent,
    imposeEffectIntent,
    clearImposedEffectIntent,
    fitParameterIntent,
    authorParameterIntent,
    unsetParameterIntent,
    setNodeDataModeIntent,
    fitDgpIntent
  } = useFitActions(authoringDocument, document, commitCommands);

  const createNewDocument = useCallback(() => {
    trackAnalyticsEvent("graph_action", { action: "new_graph" });
    closePaperNetwork();
    openDocument(emptyStateDocument(), null, true);
    window.history.pushState(null, "", WORKBENCH_ROUTE_PATH);
  }, [closePaperNetwork, openDocument]);

  const importDataDocument = useCallback((nextDocument: ModelDocument) => {
    trackAnalyticsEvent("graph_action", { action: "import_csv" });
    closePaperNetwork();
    const bounds = window.document.querySelector(".flow-canvas-frame")?.getBoundingClientRect();
    openDocument(layoutImportedDocument(nextDocument, bounds ?? { width: 700, height: 700 }), null, true);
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
    <Panel id="editor" defaultSize={compactWorkspace ? 30 : 28} minSize={compactWorkspace ? 22 : 18} className="workspace-panel editor-pane" key="editor">
      <aside className={`side-panel module-pane editor-column${diagnosticsEntries.length > 0 ? " with-diagnostics" : ""} model-facet-panel facet-${modelFacet}`} aria-label="Editor">
        {diagnosticsEntries.length > 0 && (
          <ChecksPanel entries={diagnosticsEntries} onRun={() => setDiagnosticsRunNonce((n) => n + 1)} onOpen={selectNoiseNode} />
        )}
        <ModuleFrame
          tone="edit"
          label="Edit"
          title="Model" detail=""
        >

          <ModelComparisonEditor document={authoringDocument} facet={modelFacet} onFacet={setModelFacet}
            selection={selection} selectedNodeIds={modelSelectionIds} onCommit={commitAuthoring} focus={modelFocus}
            results={savedGraphFits} onUndo={undo} onOpenData={openDataset}
            fitControls={<GraphInferenceControls document={authoringDocument} selectedNodeIds={modelSelectionIds} results={savedGraphFits}
              onEditNode={nodeId => {
                if (!modelSelectionIds.includes(nodeId)) selectModelNodes([...modelSelectionIds, nodeId]);
                setModelFocus(previous => ({ nodeId, part: "response", nonce: (previous?.nonce ?? 0) + 1 }));
              }}
              onCommit={commitAuthoring} onComplete={result => { setCompletedFitId(result.id); setFitDetailsOpen(true); }} />} extras={<SelectionEditor
            node={selectedNode}
            edge={selectedEdge}
            simulation={simulation}
            document={document}
            intent={authoringDocument}
            distribution={selectedNode ? distributions[selectedNode.id] : undefined}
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
            onRelationSemantics={setRelationSemantics}
            // A DERIVED gate coefficient is changed by moving the STORY, on the effect's pad.
            onSelectEdge={selectEdge}
          />} />
        </ModuleFrame>
      </aside>
    </Panel>
  );

  // A compact shared link can omit carried rows while retaining attachment fingerprints. Previously that was
  // silent (empty columns, a broken fit); now we say it and offer exact reattachment.
  const missingData = useMemo(() => missingDatasets(authoringDocument), [authoringDocument]);

  const inertEdgeIds = useMemo(() => new Set(authoringDocument.graph.edges.filter((edge) => {
    const source = authoringDocument.scenario.valueSources?.[edge.target];
    const readsRows = source ? source.kind === "preserve_rows" || source.kind === "resample_rows"
      : authoringDocument.dgp.nodeSources[edge.target]?.kind === "empirical";
    return edge.kind === "directed" && readsRows;
  }).map((edge) => edge.id)), [authoringDocument]);

  const statisticalCanvasEdges = useMemo(() => statisticalEdgeDisplays(computationalModel, inferenceArtifacts), [computationalModel, inferenceArtifacts]);
  const renderCanvasPane = (order: number) => (
    <Panel id="canvas" defaultSize={compactWorkspace ? 42 : presentationActive ? 58 : 44} minSize={compactWorkspace ? 32 : 32} className="workspace-panel canvas-panel" key="canvas">
      <FlowGraphCanvas
        onValueSource={(nodeId, choice) => commitAuthoring(setNodeValueChoice(authoringDocument, nodeId, choice))}
        comparison={{ document: computationalModel, onCommit: next => commitAuthoring({ ...next, graph: { ...next.graph, nodes: next.graph.nodes.map(n => ({ ...n, position: authoringDocument.graph.nodes.find(current => current.id === n.id)?.position ?? n.position })) } }), facet: modelFacet, onFacet: setModelFacet, onOpen: openModelPart }}
        documentId={authoringDocument.id}
        graph={authoringDocument.referenceDgp ? { ...visibleGraph, edges: unionGraph.edges.filter(e => visibleGraph.nodes.some(n => n.id === e.source) && visibleGraph.nodes.some(n => n.id === e.target)) } : visibleGraph}
        sourceGraph={document.graph}
        selection={selection}
        tool={tool}
        edgeSource={edgeSource}
        analysis={focusedAnalysis}
        simulation={simulation}
        edgeMechanisms={document.simulation.edges}
        distributions={distributions}
        distributionContext={distributionContext}
        onDistributionContext={setDistributionContext}
        statisticalEdgeDisplays={statisticalCanvasEdges}
        modulations={modulations}
        copulaCouplings={copulaCouplings}
        jointSources={jointSources}
        datasetReferences={datasetReferences}
        onOpenDataset={openDataset}
        hiddenSourceNodeIds={distributionSourceMembership(authoringDocument).hiddenEmpiricalNodeIds}
        showProvenance={showProvenance}
        nodeProvenanceById={provenance.nodes}
        edgeProvenanceById={provenance.edges}
        causalAssertionsByEdgeId={causalAssertionsByEdgeId}
        relationSemanticsByEdgeId={relationSemanticsByEdgeId}
        causalGraphStatus={focusedCausalGraphStatus}
        onCausalGraphStatusChange={updateCausalGraphStatus}
        residualVerdicts={residualVerdicts}
        disabledEdgeIds={new Set(Object.entries(document.simulation.edges).filter(([, mechanism]) => !mechanism.enabled).map(([id]) => id))}
        inertEdgeIds={inertEdgeIds}
        highlightedEdges={highlightedEdges}
        ancestorIds={ancestorIds}
        showNoiseNodes={showNoiseNodes}
        pending={resultsPending}
        onSelect={setSelection}
        selectedNodeIds={modelSelectionIds}
        onMultiSelectionChange={selectModelNodes}
        onAddNode={addNodeAt}
        onMoveNode={moveNode}
        onNodeClick={(id) => tool === "edge" ? createOrSelectEdge(id) : tool === "couple" ? createOrSelectCoupling(id) : selectNode(id)}
        onNoiseClick={selectNoiseNode}
        onEdgeClick={selectEdge}
        onEdgeControl={(edge) => commitSelectedModelCommands([{ kind: "replace_graph", graph: upsertEdge(editingDocument.graph, edge) }])}
        onResample={resample}
        onOpenJointLab={(source) => source?.kind === "distribution" ? setShowDistributionSources(true) : openJointLab(source?.kind)}
        onSelectCoupling={selectCoupling}
        onWireMany={wireManyToTarget}
        onAdjustMany={adjustMany}
        onCoupleMany={coupleMany}
        onDeleteMany={deleteMany}
      />
      {couplingHint && <div className="couple-hint error" role="status">{couplingHint}</div>}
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

  const hasGraphFits = savedGraphFits.length > 0 || Object.keys(authoringDocument.dgp.statisticalModel?.factors ?? {}).length > 0;
  const distributionSourcesActive = activeDistributionSources(authoringDocument).length > 0;
  const renderDistributionResultsPane = () => <aside className="side-panel module-pane"><DistributionResults document={authoringDocument} simulation={simulation}/></aside>;

  const renderAnalysisModels = () => <AnalysisModelsControls document={authoringDocument} plan={focusedPlan} onChange={updateFocusedPlan}
    onOpen={id => openModelPart(id, "analyst", "response")}
    onFit={ids => { setModelFacet("analyst"); selectModelNodes(ids); }} />;

  const renderProResultsContent = () => (
      <div className="question-space-output-shell">
      <QuestionSpacePanel document={computationDocument} space={questionSpace} derived={analysisDerived} observedCohort={observedCohort} pair={estimatorPair} onPair={setScatterPair} />
      {observedSample?.diagnostics.map(message => <p className="muted" key={message}>{message}</p>)}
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
                    <AnalysisQuestionEditor modelDocument={computationalModel}
                      graph={document.graph}
                      analysis={authoringDocument.analysis}
                      plan={focusedPlan}
                      pair={activeOutputPair}
                      simulation={analysisSample}
                      onPair={setScatterPair}
                      onPlanChange={updateFocusedPlan}
                    />
                  )}
                  {unifiedAdjustment && renderAnalysisModels()}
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
                    onOutcomeModelSpecChange={focusedPlan.modelSource === "canvas" ? undefined : setOutcomeModelSpec}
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
                    <AnalysisQuestionEditor modelDocument={computationalModel}
                      graph={document.graph}
                      analysis={authoringDocument.analysis}
                      plan={focusedPlan}
                      pair={activeOutputPair}
                      simulation={analysisSample}
                      onPair={setScatterPair}
                      onPlanChange={updateFocusedPlan}
                    />
                  )}
                  <ScatterplotPanel
                    graph={document.graph}
                    analysis={authoringDocument.analysis}
                    plan={focusedPlan}
                    simulation={analysisSample}
                    derived={analysisDerived}
                    sampleSource={observedSample ? "observed" : "simulated"}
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
  );

  const renderGraphFitDetails = () => <GraphFitResults document={authoringDocument} results={savedGraphFits}
    selectedNodeId={modelSelectionIds.length === 1 ? modelSelectionIds[0] : undefined} selectedNodeIds={modelSelectionIds}
    focusRunId={completedFitId} />;

  const canvasCausalResults = authoringDocument.referenceDgp && unifiedAdjustment;
  const renderCanvasCausalResults = () => unifiedAdjustment && <>
    <AnalysisQuestionEditor modelDocument={computationalModel} graph={document.graph} analysis={authoringDocument.analysis} plan={focusedPlan} pair={activeOutputPair} simulation={analysisSample} onPair={setScatterPair} onPlanChange={updateFocusedPlan} />
    {renderAnalysisModels()}
    <UnifiedAdjustmentReadout {...unifiedAdjustment} identified={focusedAnalysis.totalEffect.valid} document={document}
      outcomeModelSpec={focusedPlan.modelSource === "canvas" ? undefined : outcomeModelSpec}
      onOutcomeModelSpecChange={focusedPlan.modelSource === "canvas" ? undefined : setOutcomeModelSpec} />
  </>;

  const renderFitResultsPane = () => (
      <aside className="fit-results-pane">
        {canvasCausalResults && renderCanvasCausalResults()}
        {authoringDocument.referenceDgp && (canvasCausalResults
          ? <details className="fit-other-results" open={predictionDiagnosticsOpen} onToggle={event => setPredictionDiagnosticsOpen(event.currentTarget.open)}>
            <summary>Prediction diagnostics</summary>{predictionDiagnosticsOpen && <ModelComparisonResults document={computationalModel} nodeId={selectedEdge?.target ?? selectedNode?.id} onFit={fitComparisonNode} />}</details>
          : <ModelComparisonResults document={computationalModel} nodeId={selectedEdge?.target ?? selectedNode?.id} onFit={fitComparisonNode} />)}
        {authoringDocument.referenceDgp
          ? <details className="facet-analyst comparison-fit-details" open={fitDetailsOpen} onToggle={event => setFitDetailsOpen(event.currentTarget.open)}>
            <summary>Fit parameters and checks</summary>{fitDetailsOpen && renderGraphFitDetails()}</details>
          : renderGraphFitDetails()}
        {distributionSourcesActive && <details className="fit-other-results"><summary>Joint distributions</summary><DistributionResults document={authoringDocument} simulation={simulation} /></details>}
        {!canvasCausalResults && <details className="fit-other-results" open={causalResultsOpen} onToggle={event => setCausalResultsOpen(event.currentTarget.open)}><summary>Causal analysis</summary>
          <div className="fit-legacy-results">{authoringDocument.referenceDgp
            ? unifiedAdjustment ? renderCanvasCausalResults() : <p>Select a binary-treatment question to compare causal estimators. Continuous-treatment comparisons between generator and analyst are not implemented.</p>
            : renderProResultsContent()}</div>
        </details>}
      </aside>
  );

  const renderProOutputsPane = (order: number) => (
    <Panel id="outputs" defaultSize={compactWorkspace ? 28 : presentationActive ? 42 : 28} minSize={compactWorkspace ? 24 : 22} className="workspace-panel outputs-panel" key="outputs">
      <div className="workspace-results-content">
        <ObservedExploration key={computationalModel.id} document={computationalModel} onSelectNode={selectNode} />
        {hasGraphFits ? renderFitResultsPane() : distributionSourcesActive ? renderDistributionResultsPane() : renderProResultsContent()}
      </div>
    </Panel>
  );

  const renderPractitionerModulesDrawer = () => (
    <section className="advanced-drawer practitioner-modules-drawer">
      <details>
        <summary>Practitioner modules</summary>
        <div className="practitioner-modules-grid">
          <DesignModulePanel />
        </div>
      </details>
    </section>
  );

  return (
    <FullPrecisionContext.Provider value={fullPrecision}>
    <NodeNamesProvider nodes={document.graph.nodes}>
    <div className={`app-shell${presentationActive ? " presentation-mode" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <Sigma size={20} />
          <span>Nudagitty</span>
        </div>
        {!paperNetworkOpen && !presentationActive && <div className="toolbar" aria-label="Main tools">
          <IconButton label="Select" active={tool === "select"} onClick={() => setTool("select")}><MousePointer2 size={18} /></IconButton>
          <IconButton label="Variable" active={tool === "node"} onClick={() => setTool("node")}><CirclePlus size={18} /></IconButton>
          <IconButton label="Connect" active={tool === "edge"} onClick={() => setTool("edge")}><ArrowRight size={18} /></IconButton>
          <IconButton label="Couple (confounder dependence)" active={tool === "couple"} onClick={() => { setTool(tool === "couple" ? "select" : "couple"); setEdgeSource(null); setCouplingHint(null); }}><Waypoints size={18} /></IconButton>
          <IconButton label="Delete" onClick={deleteSelection} disabled={!selection}><Trash2 size={18} /></IconButton>
          <IconButton label="Undo" onClick={undo} disabled={history.length === 0}><Undo2 size={18} /></IconButton>
          <IconButton label="Redo" onClick={redo} disabled={future.length === 0}><Redo2 size={18} /></IconButton>
        </div>}
        {!paperNetworkOpen && <div className="toolbar" aria-label="Model actions">
          <>
            {!presentationActive && <IconButton label="New" onClick={createNewDocument}><FilePlus2 size={18} /></IconButton>}
            {!presentationActive && <IconButton label="Import data (CSV → nodes)" onClick={() => setShowImport(true)}><FileUp size={18} /></IconButton>}
            {!presentationActive && <IconButton label="Distribution sources" pressed={showDistributionSources} onClick={() => setShowDistributionSources(true)}><FlaskConical size={18} /></IconButton>}
            {!presentationActive && <IconButton label="Take the tour" pressed={tutorialStep !== null} onClick={() => setTutorialStep((step) => (step === null ? 0 : null))}><GraduationCap size={18} /></IconButton>}
            <ExampleMenu activeExampleId={activeExampleId} workspaceModified={workspaceModified} onSelect={loadExample} onSelectDataset={(id) => importDataDocument(builtInDatasetDocument(id))} onOpenGlossary={() => setShowGlossary(true)} />
            <IconButton label="Explain this example" pressed={showExplanation} onClick={() => setShowExplanation((open) => { if (!open) trackInfoOverlayOpened("explanation"); return !open; })}><Info size={18} /></IconButton>
            {activeInsight && <IconButton label="What's surprising here" pressed={showInsight} onClick={() => setShowInsight((open) => !open)}><Lightbulb size={18} /></IconButton>}
            <IconButton label="Data-generating process" pressed={authoringDocument.referenceDgp ? modelFacet === "dgp" : showDgp}
              onClick={() => {
                const nodeId = selectedEdge?.target ?? selectedNode?.id ?? Object.values(authoringDocument.dgp.statisticalModel?.factors ?? {})[0]?.nodeId ?? authoringDocument.graph.nodes[0]?.id;
                if (authoringDocument.referenceDgp && nodeId) openModelPart(nodeId, "dgp", "response");
                else setShowDgp((open) => !open);
              }}><Sigma size={18} /></IconButton>
            <IconButton label="Glossary" pressed={showGlossary} onClick={() => setShowGlossary((open) => !open)}><BookOpen size={18} /></IconButton>
            <IconButton label="Overlap / positivity" pressed={showOverlap} badge={positivity === "ok" ? null : positivity} onClick={() => setShowOverlap((open) => !open)}><Blend size={18} /></IconButton>
            <IconButton label="Data — recorded tables and current sample" pressed={showData} badge={dataOrphans.length > 0 ? "warning" : null} onClick={() => { setDataSource(null); setShowData((open) => !open); }}><Table size={18} /></IconButton>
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
          </>
        </div>}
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
            {!authoringDocument.referenceDgp && authoringDocument.graph.nodes.length > 0 && !authoringDocument.dgp.copulaBlocks.length && !distributionSourcesActive
              && authoringDocument.graph.nodes.every(node => Object.values(authoringDocument.dgp.statisticalModel?.factors ?? {}).some(factor => factor.nodeId === node.id)) && <section className="comparison-start">
              <button type="button" onClick={() => {
                const reference = generatorFromModel(authoringDocument);
                commitAuthoring({ ...authoringDocument, referenceDgp: reference });
                setShowDgp(false); setModelFacet("dgp");
              }}>Compare with a separate generator</button>
              <p>Copies this specification, fixing available fitted values as generator parameters. Both remain editable; observations stay attached. This does not establish the generator of existing rows.</p>
            </section>}
            {dgpTab === "structural" && <DgpInspector document={document} intent={authoringDocument} simulation={simulation} sections="structural" pair={activeOutputPair} />}
            {dgpTab === "joint" && (Object.keys(authoringDocument.scenario.distributionSources ?? {}).length > 0 ? <div className="distribution-results"><p>Saved joint distributions. Data/DGP switches each source's members together.</p>{Object.values(authoringDocument.scenario.distributionSources ?? {}).map(source => <div key={source.id}>
              <NodeSourceToggle state={nodeValueChoice(authoringDocument, source.members[0]!.nodeId)} label={source.label} showLabels inline
                onChange={choice => commitAuthoring(setNodeValueChoice(authoringDocument, source.members[0]!.nodeId, choice))} />
              <DistributionSummary source={source}/></div>)}</div> :
              <>
                <DgpInspector document={document} intent={authoringDocument} simulation={simulation} sections="dependence" />
                <CopulaBlockEditor key={activeExample?.id ?? "custom"} document={document} intent={authoringDocument} onCommit={commitCopulaBlock}
                  onValueSource={(id, choice) => commitAuthoring(setNodeValueChoice(authoringDocument, id, choice))} />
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
              <strong>{dataSource ? `Recorded table · ${authoringDocument.data.datasets[dataSource.datasetId]?.name ?? dataSource.datasetId}` : `Current sample · ${activeExample?.title ?? document.title}`}</strong>
              <button type="button" aria-label="Close data table" onClick={() => setShowData(false)}><X size={16} /></button>
            </div>
            <label className="field"><span>Inspect</span><select aria-label="Table to inspect" value={dataSource?.datasetId ?? ""}
              onChange={event => setDataSource(event.target.value ? { datasetId: event.target.value, column: "" } : null)}>
              <option value="">Current sample · not recorded</option>
              {Object.values(authoringDocument.data.datasets).map(dataset => <option key={dataset.id} value={dataset.id}>Recorded · {dataset.name}</option>)}
            </select></label>
            <DataTablePanel graph={document.graph} simulation={simulation} document={authoringDocument} pending={simulationPending}
              onCommit={(next, datasetId) => { commitAuthoring(next); setDataSource({ datasetId, column: "" }); }}
              title={dataSource ? authoringDocument.data.datasets[dataSource.datasetId]?.name : activeExample?.title ?? document.title}
              observed={dataSource ? { document: authoringDocument, ...dataSource } : undefined}
              orphanColumns={dataSource ? undefined : dataOrphans} />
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
      <AnalysisSampleBanner simulation={analysisSample} sampleSource={observedSample ? "observed" : "simulated"} pending={!observedSample && simulationPending} onClearSelections={clearSelections} />

      <main className="workspace">
        <PanelGroup orientation={compactWorkspace ? "vertical" : "horizontal"} className="workspace-panel-group">
          {compactWorkspace ? (
            <>
              {renderCanvasPane(1)}

              <>
                  {renderWorkspaceHandle("canvas-outputs")}
                  {renderProOutputsPane(2)}
                </>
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

              <>
                  {renderWorkspaceHandle("canvas-outputs")}
                  {renderProOutputsPane(3)}
                </>
            </>
          )}
        </PanelGroup>

        {!presentationActive && renderPractitionerModulesDrawer()}

        {!presentationActive && <section className="advanced-drawer">
          <details>
            <summary>Settings and diagnostics</summary>
            <div className="advanced-grid">
              <Section title="Number display">
                <Checkbox label="Full precision in results" checked={fullPrecision} onChange={setFullPrecision} />
                <small>Show stored digits in estimates and fit tables. Display only.</small>
              </Section>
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
              <Section title="Simulation" pending={simulationPending}>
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
    </FullPrecisionContext.Provider>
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
