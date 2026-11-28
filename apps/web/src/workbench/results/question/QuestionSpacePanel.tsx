import type {
  AtomicAnalysisQuestionSpace,
  AtomicPairAnalysis,
  GMethodsComparison,
  LegacyGraphDocument,
  LongitudinalEstimand,
  LongitudinalCohort,
  TreatmentStrategy
} from "@nudagitty/core";
import { analyzeAdjustment, deriveAdjustmentSpec, normalizeGraphDocumentMetadata, normalizeVariableModel } from "@nudagitty/core";
import { useMemo, useState } from "react";
import type { SimulationDerivedCache } from "../../../shared/simulation/types";
import { pairDerivedSummary } from "../../../shared/simulation/scatterStats";
import { formatSignedValue, formatValue } from "../../../shared/formatting";
import type { ScatterPair } from "./pairs";
import { displayNodeName } from "../../../shared/labels";

type StrategyQuestion = {
  estimand: LongitudinalEstimand;
  left: TreatmentStrategy;
  right: TreatmentStrategy;
};

export function QuestionSpacePanel(props: {
  document: LegacyGraphDocument;
  space: AtomicAnalysisQuestionSpace;
  derived: SimulationDerivedCache;
  observedCohort?: LongitudinalCohort;
  pair: ScatterPair;
  onPair: (pair: ScatterPair) => void;
}) {
  const [strategyFocus, setStrategyFocus] = useState<{ estimandId: string; outcome: string } | null>(null);
  const nodeById = useMemo(() => new Map(props.document.graph.nodes.map((node) => [node.id, node])), [props.document.graph.nodes]);
  const pairByKey = useMemo(() => new Map(props.space.pairs.map((pair) => [`${pair.exposure}\u0000${pair.outcome}`, pair])), [props.space.pairs]);
  const longitudinal = normalizeGraphDocumentMetadata(props.document.metadata).longitudinal;
  const strategies = new Map(longitudinal.treatmentStrategies.map((strategy) => [strategy.id, strategy]));
  const strategyQuestions = longitudinal.estimands.flatMap((estimand): StrategyQuestion[] => {
    const left = strategies.get(estimand.strategies[0] ?? "");
    const right = strategies.get(estimand.strategies[1] ?? "");
    return left && right ? [{ estimand, left, right }] : [];
  });
  const hasQuestionSpace = props.space.exposures.length > 0 && props.space.outcomes.length > 0;
  const expanded = props.space.pairs.length > 1 || strategyQuestions.length > 0;
  const focusedStrategy = strategyFocus
    ? strategyQuestions.find((question) => question.estimand.id === strategyFocus.estimandId) ?? null
    : null;
  const strategyComparison = useMemo(() => focusedStrategy && strategyFocus
    ? computeStrategyComparison(props.document, focusedStrategy, strategyFocus.outcome, props.observedCohort)
    : null,
  [focusedStrategy, strategyFocus, props.document, props.observedCohort]);

  if (!hasQuestionSpace) return null;

  return (
    <details className="question-space" open={expanded}>
      <summary>
        <span><b>Causal question space</b><small>Every declared exposure × outcome</small></span>
        <span className="question-space-count">{props.space.exposures.length} × {props.space.outcomes.length}{strategyQuestions.length > 0 ? ` + ${strategyQuestions.length} regimen${strategyQuestions.length === 1 ? "" : "s"}` : ""}</span>
      </summary>
      <div className="question-space-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Exposure question</th>
              {props.space.outcomes.map((outcome) => <th scope="col" key={outcome}>{nodeLabel(nodeById, outcome)}</th>)}
            </tr>
          </thead>
          <tbody>
            {props.space.exposures.map((exposure) => (
              <tr key={exposure}>
                <th scope="row">
                  <span>{nodeLabel(nodeById, exposure)}</span>
                  <small>{atomicContrastLabel(nodeById.get(exposure))}</small>
                </th>
                {props.space.outcomes.map((outcome) => {
                  const pair = pairByKey.get(`${exposure}\u0000${outcome}`);
                  if (!pair) return <td key={outcome}>—</td>;
                  const focused = !strategyFocus && props.pair.x === exposure && props.pair.y === outcome;
                  return (
                    <td key={outcome}>
                      <button
                        type="button"
                        className={focused ? "question-cell focused" : "question-cell"}
                        onClick={() => {
                          setStrategyFocus(null);
                          props.onPair({ x: exposure, y: outcome });
                        }}
                        aria-label={`Inspect ${nodeLabel(nodeById, exposure)} to ${nodeLabel(nodeById, outcome)}`}
                      >
                        <PairCell pair={pair} derived={props.derived} document={props.document} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            {strategyQuestions.map((question) => (
              <tr className="question-strategy-row" key={question.estimand.id}>
                <th scope="row">
                  <span>{question.estimand.label}</span>
                  <small>{question.left.label} vs {question.right.label}</small>
                </th>
                {props.space.outcomes.map((outcome) => {
                  const focused = strategyFocus?.estimandId === question.estimand.id && strategyFocus.outcome === outcome;
                  return (
                    <td key={outcome}>
                      <button
                        type="button"
                        className={focused ? "question-cell strategy focused" : "question-cell strategy"}
                        onClick={() => setStrategyFocus({ estimandId: question.estimand.id, outcome })}
                      >
                        <span className="question-cell-status">regimen contrast</span>
                        <small>{question.left.assignments.length} scheduled action{question.left.assignments.length === 1 ? "" : "s"}</small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {strategyFocus && focusedStrategy && (
        <StrategyQuestionDetail
          question={focusedStrategy}
          outcome={strategyFocus.outcome}
          comparison={strategyComparison}
          outcomeLabel={nodeLabel(nodeById, strategyFocus.outcome)}
        />
      )}
      <p className="question-space-note">Selecting a cell changes the detailed view only. Every other question remains in the matrix.</p>
    </details>
  );
}

function PairCell(props: { pair: AtomicPairAnalysis; derived: SimulationDerivedCache; document: LegacyGraphDocument }) {
  const analysis = props.pair.analysis;
  const metric = pairMetric(props.pair, props.derived, props.document);
  const status = analysis.causalPathCount === 0
    ? "no directed path"
    : analysis.totalEffect.valid
      ? "identified"
      : "open bias";
  const adjustment = analysis.totalEffect.minimalSets[0];
  return (
    <>
      <span className={`question-cell-status ${status === "identified" ? "ok" : status === "open bias" ? "warn" : "muted"}`}>{status}</span>
      <strong>{metric}</strong>
      <small>{adjustment ? (adjustment.length > 0 ? `adjust: ${adjustment.join(", ")}` : "no adjustment needed") : analysis.totalEffect.message}</small>
    </>
  );
}

function StrategyQuestionDetail(props: {
  question: StrategyQuestion;
  outcome: string;
  outcomeLabel: string;
  comparison: GMethodsComparison | null;
}) {
  const oracle = props.comparison?.estimates.find((estimate) => estimate.id === "g_formula");
  return (
    <div className="question-strategy-detail">
      <div>
        <b>{props.question.estimand.label} → {props.outcomeLabel}</b>
        <span>{props.question.left.description} Compared with: {props.question.right.description}</span>
      </div>
      <strong>{oracle?.estimate === null || oracle?.estimate === undefined ? "not estimable" : formatSignedValue(oracle.estimate)}</strong>
      <small>g-formula · {props.comparison?.outcomeScale === "risk" ? "risk contrast" : "mean contrast"}</small>
    </div>
  );
}

function computeStrategyComparison(document: LegacyGraphDocument, question: StrategyQuestion, outcome: string, cohort?: LongitudinalCohort): GMethodsComparison | null {
  const spec = deriveAdjustmentSpec(document, { outcome });
  if (!spec) return null;
  return analyzeAdjustment(document, { ...spec, strategies: [question.left, question.right] }, cohort);
}

function pairMetric(pair: AtomicPairAnalysis, derived: SimulationDerivedCache, document: LegacyGraphDocument): string {
  const summary = pairDerivedSummary(derived, pair.exposure, pair.outcome);
  const exposure = document.graph.nodes.find((node) => node.id === pair.exposure);
  const outcome = document.graph.nodes.find((node) => node.id === pair.outcome);
  const xBinary = exposure && normalizeVariableModel(exposure.variable).valueType === "binary";
  const yBinary = outcome && normalizeVariableModel(outcome.variable).valueType === "binary";
  if (xBinary && yBinary) return summary.binaryContrast.diff === null ? "—" : `raw Δ ${formatSignedValue(summary.binaryContrast.diff)}`;
  if (xBinary) {
    const left = summary.binaryContinuousGroups[0]?.mean;
    const right = summary.binaryContinuousGroups[1]?.mean;
    return left === null || left === undefined || right === null || right === undefined ? "—" : `raw Δ ${formatSignedValue(right - left)}`;
  }
  return summary.stats?.correlation === null || summary.stats?.correlation === undefined ? "—" : `raw r ${formatValue(summary.stats.correlation)}`;
}

function atomicContrastLabel(node: LegacyGraphDocument["graph"]["nodes"][number] | undefined): string {
  if (!node) return "atomic exposure";
  const kind = normalizeVariableModel(node.variable).valueType;
  if (kind === "binary") return "do(1) vs do(0)";
  if (kind === "categorical" || kind === "ordinal") return "level contrasts";
  return "dose / response";
}

function nodeLabel(nodes: Map<string, LegacyGraphDocument["graph"]["nodes"][number]>, id: string): string {
  return displayNodeName(nodes.get(id)?.label ?? id);
}
