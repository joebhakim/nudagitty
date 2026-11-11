import type {
  AnalysisIntent,
  AnalysisPlan,
  ContinuousEffectComparison,
  DoseResponseCurves,
  GraphModel,
  SimulationResult,
  SimulationSpec
} from "@nudagitty/core";
import { cohortFromSimulationResult, computeDoseResponseCurves, estimateInstrument, normalizeVariableModel } from "@nudagitty/core";
import { useEffect, useMemo, useState } from "react";
import { trackInfoOverlayOpened } from "../../../app/telemetry/analytics";
import type { PairDerivedSummary, SimulationDerivedCache } from "../../../shared/simulation/types";
import type { ResultPendingState } from "../../../app/workers/useDerivedGraphs";
import type { RiskBin } from "../../../shared/charts/CategoryOutcomePlot";
import { RiskCurvePlot } from "../../../shared/charts/CategoryOutcomePlot";
import { paddedDomain } from "../../../shared/charts/chartFrame";
import { AdaptivePairPlot } from "../../../shared/charts/AdaptivePairPlot";
import { adaptivePairKind } from "../../../shared/charts/plotData";
import { PlotFacets } from "../../../shared/charts/PlotMarks";
import { binaryAxisValueLabel, binaryShortLabel, nodeOutputLabel } from "../../../shared/labels";
import { resultPendingActive, resultPendingDetail, shortNodeLabel } from "./relationSummary";
import { pairDerivedSummary } from "../../../shared/simulation/scatterStats";
import type { StratifiedRiskContrast } from "../adjustment/stratify";
import { stratifyRiskCurves } from "../adjustment/stratify";
import {
  formatPercent,
  formatPercentagePoints,
  formatSignedValue,
  formatValue,
  formatWeightedCount
} from "../../../shared/formatting";
import { HighlightNames } from "../../../shared/NodeNames";
import type { ScatterPair } from "../question/pairs";
import { reconcileScatterPair, scatterPairOptions } from "../question/pairs";

export function ScatterplotPanel(props: {
  graph: GraphModel;
  exploratory?: boolean;
  analysis?: AnalysisIntent;
  plan?: AnalysisPlan;
  simulation: SimulationResult;
  derived: SimulationDerivedCache;
  sampleSource?: "observed" | "simulated";
  pair: ScatterPair;
  pending?: ResultPendingState;
  pendingLabel?: string;
  variant?: "default" | "demo";
  simulationSpec?: SimulationSpec;
  continuousEffect?: ContinuousEffectComparison | null;
  onSelectNode: (id: string) => void;
}) {
  const nodes = [...props.graph.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const pair = props.exploratory ? props.pair : reconcileScatterPair(props.graph, props.pair, props.analysis);
  // User-tunable point opacity (persisted) — replaces the auto/adaptive alpha. Lets the user dial in
  // overplotting for their own data instead of guessing a heuristic.
  const [pointAlpha, setPointAlpha] = useState<number>(() => {
    try { const v = parseFloat(localStorage.getItem("nudagitty.pointAlpha") ?? ""); return Number.isFinite(v) ? v : 0.4; } catch { return 0.4; }
  });
  useEffect(() => { try { localStorage.setItem("nudagitty.pointAlpha", String(pointAlpha)); } catch { /* ignore */ } }, [pointAlpha]);
  const roleOptions = scatterPairOptions(props.graph, props.analysis);
  const exposureOptionIds = new Set(roleOptions.exposures);
  const outcomeOptionIds = new Set(roleOptions.outcomes);
  const exposureOptions = nodes.filter((node) => exposureOptionIds.has(node.id) && node.id !== pair.y);
  const outcomeOptions = nodes.filter((node) => outcomeOptionIds.has(node.id) && node.id !== pair.x);
  const hasRolePairOptions = exposureOptions.length > 0 && outcomeOptions.length > 0;
  const pairSummary = pairDerivedSummary(props.derived, pair.x, pair.y);
  const points = pairSummary.points;
  const xNode = props.graph.nodes.find((node) => node.id === pair.x);
  const yNode = props.graph.nodes.find((node) => node.id === pair.y);
  const xLabel = xNode ? nodeOutputLabel(xNode) : pair.x;
  const yLabel = yNode ? nodeOutputLabel(yNode) : pair.y;
  const xFamily = xNode ? normalizeVariableModel(xNode.variable) : null;
  const yFamily = yNode ? normalizeVariableModel(yNode.variable) : null;
  const xType = xFamily?.valueType ?? "continuous", yType = yFamily?.valueType ?? "continuous";
  const kind = adaptivePairKind(xType, yType);
  const categories = xFamily ? Array.from({ length: Math.max(xFamily.categories.length, xFamily.responseFamily.levels || 0) }, (_, i) => xFamily.categories[i] ?? String(i)) : [];
  const binaryPair = kind === "binary";
  const binaryContinuousPair = kind === "groups" && xType === "binary";
  const continuousBinaryPair = kind === "risk";
  // When a binary covariate is set to condition/adjust (roles.adjusted), stratify the
  // continuous-exposure risk curve by it instead of showing the single crude curve.
  const stratifyNode = props.graph.nodes.find((node) =>
    node.roles.adjusted && node.id !== pair.x && node.id !== pair.y && normalizeVariableModel(node.variable).valueType === "binary"
  );
  const stratifyOperation: "condition" | "adjust" | null = stratifyNode
    ? (normalizeVariableModel(stratifyNode.variable).adjustment.standardize ? "adjust" : "condition")
    : null;
  const stratifiedContrast = continuousBinaryPair && stratifyNode
    ? stratifyRiskCurves(props.simulation, pair.x, pair.y, stratifyNode.id, 7)
    : null;
  const detailRows = ["categorical", "ordinal"].includes(xType) || kind === "unavailable" ? [`samples ${points.length}`] : pairwiseDetailRows({
    summary: pairSummary,
    xLabel,
    yLabel,
    binaryPair,
    binaryContinuousPair,
    effectiveSampleSize: props.simulation.conditioning.effectiveSampleSize
  });
  // For a continuous exposure we intervene on, overlay the dose-response curves
  // (crude vs re-simulated oracle vs from-data adjusted). Returns null for any
  // other pairing, falling back to the ordinary crude scatter. Skipped in demo.
  const doseResponse = useMemo<DoseResponseCurves | null>(() => {
    if (props.exploratory || kind !== "scatter" || props.variant === "demo" || !props.simulationSpec) return null;
    const gComputation = props.continuousEffect?.xId === pair.x && props.continuousEffect.yId === pair.y
      ? props.continuousEffect.methods.find((method) => method.id === "g-computation")
      : null;
    return computeDoseResponseCurves(props.graph, props.simulationSpec, props.simulation, { x: pair.x, y: pair.y }, {
      adjustedCurve: gComputation && props.continuousEffect
        ? { grid: props.continuousEffect.grid, values: gComputation.curve }
        : undefined
    });
  }, [props.exploratory, kind, props.variant, props.simulationSpec, props.graph, props.simulation, pair.x, pair.y, props.continuousEffect]);
  const ivEstimate = useMemo(() => {
    if (props.plan?.view.kind !== "instrumental" || props.plan.treatments.length !== 1 || !props.plan.treatments[0]) return null;
    const cohort = cohortFromSimulationResult(props.simulation);
    return estimateInstrument(cohort.rows, cohort.weights, {
      instrument: props.plan.view.instrument,
      treatment: props.plan.treatments[0],
      outcome: props.plan.outcome
    });
  }, [props.plan, props.simulation]);

  if (nodes.length < 2) return <p className="muted">Add at least two variables to compare model draws.</p>;
  const demoVariant = props.variant === "demo";

  // No causal question yet (no exposure AND outcome marked): show an empty prompt rather than plotting
  // an arbitrary guessed pair — which, for a fresh import, was the latent resample source vs a covariate.
  if (!props.exploratory && !hasRolePairOptions) {
    return (
      <div className={demoVariant ? "scatterplot-panel demo-scatterplot scatter-empty" : "scatterplot-panel scatter-empty"} aria-busy={resultPendingActive(props.pending)}>
        <p className="scatter-empty-title">Mark an exposure and an outcome</p>
        <p className="scatter-empty-hint muted">Click a variable on the canvas, then include it <b>as exposure</b> in the question space. Include another <b>as outcome</b>. Their relationship will appear here.</p>
      </div>
    );
  }

  return (
    <div className={demoVariant ? "scatterplot-panel demo-scatterplot" : "scatterplot-panel"} aria-busy={resultPendingActive(props.pending)}>
      {!demoVariant && <div className="pairwise-relation-header pairwise-plot-tools">
        <span className="muted">{props.sampleSource === "observed" ? "Observed data · original rows" : "Current scenario · simulated draws"}</span>
        {points.length > 0 && (
          <label className="scatter-alpha-control" title="Point opacity">
            <span aria-hidden="true">α</span>
            <input type="range" min="0.03" max="1" step="0.01" value={pointAlpha} aria-label="Point opacity" onChange={(event) => setPointAlpha(parseFloat(event.target.value))} />
          </label>
        )}
        <details className="pairwise-info" onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open) trackInfoOverlayOpened("pairwise"); }}>
          <summary aria-label="Pairwise details" title="Pairwise details">i</summary>
          <div className="pairwise-info-card">
            {detailRows.map((row) => <span key={row}>{row}</span>)}
          </div>
        </details>
      </div>}
      {!demoVariant && props.plan?.view.kind === "instrumental" && (
        <div className="pairwise-iv-readout" role="status">
          <span>IV estimate</span>
          <strong>{ivEstimate?.twoSLS === null || ivEstimate?.twoSLS === undefined ? "unavailable" : formatSignedValue(ivEstimate.twoSLS)}</strong>
          <small>{ivEstimate ? `first stage ${formatSignedValue(ivEstimate.firstStage)}${ivEstimate.weakInstrument ? " · weak instrument" : ""}` : "No finite instrument contrast is available."}</small>
        </div>
      )}
      <ResultsPendingNotice pending={props.pending} label={props.pendingLabel ?? "Updating pairwise output"} />

      {continuousBinaryPair && stratifiedContrast && stratifyOperation
        ? <StratifiedContrastView contrast={stratifiedContrast} operation={stratifyOperation} xLabel={xLabel} yLabel={yLabel} />
        : <AdaptivePairPlot summary={pairSummary} xType={xType} yType={yType} xLabel={xLabel} yLabel={yLabel}
          categories={categories} effectiveSampleSize={props.simulation.conditioning.effectiveSampleSize}
          source={props.sampleSource === "observed" ? "observations" : "simulation"} pointAlpha={pointAlpha} showStats={demoVariant} doseResponse={doseResponse} />}
      {doseResponse && <DoseResponseLegend graph={props.graph} curves={doseResponse} />}

    </div>
  );
}

function DoseResponseLegend(props: {
  graph: GraphModel;
  curves: DoseResponseCurves;
}) {
  const adjustForLabel = props.curves.covariates
    .map((id) => { const node = props.graph.nodes.find((candidate) => candidate.id === id); return node ? shortNodeLabel(node) : id; })
    .join(", ");
  const hasAdjusted = props.curves.adjusted !== null;
  return (
    <div className="dose-response-legend">
      <div className="dose-legend-keys">
        <span className="dose-key"><span className="dose-swatch crude" />observed <span className="dose-key-formula">E[Y | X]</span></span>
        <span className="dose-key"><span className="dose-swatch oracle" />re-simulated oracle <span className="dose-key-formula">E[Y | do(X)]</span></span>
        {hasAdjusted && <span className="dose-key"><span className="dose-swatch adjusted" />adjusted for {adjustForLabel}</span>}
      </div>
    </div>
  );
}

function pairwiseDetailRows(props: {
  summary: PairDerivedSummary;
  xLabel: string;
  yLabel: string;
  binaryPair: boolean;
  binaryContinuousPair: boolean;
  effectiveSampleSize: number | null;
}): string[] {
  const rows: string[] = [`samples ${props.summary.points.length}`];
  if (props.binaryPair) {
    const cells = props.summary.binaryCells;
    const totalWeight = cells.reduce((sum, cell) => sum + cell.weight, 0);
    const cell = (x: 0 | 1, y: 0 | 1) => cells.find((candidate) => candidate.x === x && candidate.y === y) ?? { x, y, weight: 0, count: 0, percent: 0, columnPercent: 0 };
    const yPositive = cell(1, 1).weight + cell(0, 1).weight;
    const xPositive = cell(1, 1).weight + cell(1, 0).weight;
    const contrast = props.summary.binaryContrast;
    rows.push(`${binaryShortLabel(props.yLabel)} at ${binaryAxisValueLabel(props.xLabel, 0)} ${contrast.yAtX0 === null ? "n/a" : formatPercent(contrast.yAtX0)}`);
    rows.push(`${binaryShortLabel(props.yLabel)} at ${binaryAxisValueLabel(props.xLabel, 1)} ${contrast.yAtX1 === null ? "n/a" : formatPercent(contrast.yAtX1)}`);
    rows.push(`risk diff ${contrast.diff === null ? "n/a" : formatPercentagePoints(contrast.diff)}`);
    if (totalWeight > 0) {
      rows.push(`${binaryAxisValueLabel(props.xLabel, 1)} share ${formatPercent(xPositive / totalWeight)}`);
      rows.push(`${binaryAxisValueLabel(props.yLabel, 1)} share ${formatPercent(yPositive / totalWeight)}`);
    }
  } else if (props.binaryContinuousPair) {
    const groups = props.summary.binaryContinuousGroups;
    const groupZero = groups[0];
    const groupOne = groups[1];
    const gap = groupZero?.mean !== null && groupZero?.mean !== undefined && groupOne?.mean !== null && groupOne?.mean !== undefined
      ? groupOne.mean - groupZero.mean
      : null;
    rows.push(`${binaryAxisValueLabel(props.xLabel, 1)} share ${groupOne ? formatPercent(groupOne.share) : "n/a"}`);
    rows.push(`${binaryAxisValueLabel(props.xLabel, 0)} mean ${groupZero?.mean === null || groupZero?.mean === undefined ? "n/a" : formatValue(groupZero.mean)}`);
    rows.push(`${binaryAxisValueLabel(props.xLabel, 1)} mean ${groupOne?.mean === null || groupOne?.mean === undefined ? "n/a" : formatValue(groupOne.mean)}`);
    rows.push(`${binaryAxisValueLabel(props.xLabel, 0)} n ${groupZero ? formatWeightedCount(groupZero.weight) : "0"}`);
    rows.push(`${binaryAxisValueLabel(props.xLabel, 1)} n ${groupOne ? formatWeightedCount(groupOne.weight) : "0"}`);
    rows.push(`difference 1-0 ${gap === null ? "n/a" : formatSignedValue(gap)}`);
  } else {
    const stats = props.summary.stats;
    rows.push(`corr ${stats?.correlation === null || stats?.correlation === undefined ? "n/a" : formatValue(stats.correlation)}`);
    rows.push(`${props.xLabel} mean ${stats ? formatValue(stats.meanX) : "n/a"}`);
    rows.push(`${props.yLabel} mean ${stats ? formatValue(stats.meanY) : "n/a"}`);
  }
  if (props.effectiveSampleSize !== null) rows.push(`ESS ${formatValue(props.effectiveSampleSize)}`);
  return rows;
}

function StratifiedContrastView(props: {
  contrast: StratifiedRiskContrast;
  operation: "condition" | "adjust";
  xLabel: string;
  yLabel: string;
}) {
  const { contrast, operation } = props;
  const yPositiveLabel = binaryAxisValueLabel(props.yLabel, 1);
  const panels: Array<{ label: string; detail?: string; bins: RiskBin[] }> = operation === "condition"
    ? [
        { label: "all (crude)", detail: `${formatPercent(contrast.crude.outcomeRate)} overall`, bins: contrast.crude.bins },
        ...contrast.strata.map((stratum) => ({
          label: stratum.label,
          detail: `${formatPercent(stratum.outcomeRate)} · ${formatPercent(stratum.share)} of population`,
          bins: stratum.bins
        }))
      ]
    : [
        { label: "all (crude)", detail: "unconditioned — the unbiased causal curve here", bins: contrast.crude.bins },
        { label: `standardized over ${contrast.conditioningId}`, detail: "backdoor-adjusted, re-weighted to the population", bins: contrast.standardized }
      ];
  if (panels.every((panel) => panel.bins.length === 0)) {
    return <p className="muted">No finite paired samples are available to stratify.</p>;
  }
  // One shared, cropped y-domain across panels: tight (no empty 0–50% band) yet
  // comparable, since every small-multiple uses the same axis.
  const rates = panels.flatMap((panel) => panel.bins.flatMap((bin) => [bin.mean, bin.lower, bin.upper]))
    .filter((value): value is number => value !== null && Number.isFinite(value));
  const sharedYDomain = rates.length > 0
    ? paddedDomain(Math.min(...rates), Math.max(...rates), { pad: 0.12 })
    : ([0, 1] as [number, number]);
  return (
    <HighlightNames>
    <div className="stratified-contrast-view">
      <PlotFacets className="stratified-contrast-grid">
        {panels.map((panel) => (
          <div className="stratified-contrast-panel" key={panel.label}>
            <div className="stratified-contrast-label">
              <strong>{panel.label}</strong>
              {panel.detail && <span>{panel.detail}</span>}
            </div>
            <RiskCurvePlot bins={panel.bins} xLabel={props.xLabel} yLabel={yPositiveLabel} yDomain={sharedYDomain} compact />
          </div>
        ))}
      </PlotFacets>
      <p className="stratified-contrast-note">
        {operation === "condition"
          ? `Conditioning on ${contrast.conditioningId}: each stratum is shown separately and not combined. Selecting only one is the bias — the strata disagree because it is a collider.`
          : `Adjusting for ${contrast.conditioningId}: the strata are standardized back to the population. Here that re-marginalizes toward the crude curve, so the danger of this collider is selection, not standardization.`}
      </p>
    </div>
    </HighlightNames>
  );
}

export function ResultsPendingNotice({ pending, label }: { pending?: ResultPendingState; label: string }) {
  if (!resultPendingActive(pending)) return null;
  return (
    <div className="results-pending-notice" role="status">
      <span className="pending-spinner" aria-hidden="true" />
      <span className="results-pending-copy">
        <strong>{label}</strong>
        <span>{resultPendingDetail(pending)}</span>
      </span>
    </div>
  );
}
