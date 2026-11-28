import { lookupDataset, type LiteratureDesignSummary } from "@nudagitty/core";
import type { CompletedOutputRenderOptions, OutputContext } from "../types";
import { formatPercent, formatPercentagePoints, formatSignedValue } from "../../../shared/formatting";
import type { SupportRhcOutput } from "./types";
import { computeLiteratureOutput, LiteratureStudyOutput } from "./literature";
import { ArmOutcomeChart } from "./literatureCharts";

const OUTCOME_COLUMNS = {
  Death_30d: { column: "dth30", label: "Death by 30 days", kind: "risk" as const },
  Days_alive_30d: { column: "t3d30", label: "Days alive through day 30", kind: "days" as const },
  Death_180d: { column: "death", label: "Death by 180 days", kind: "risk" as const }
};

export function computeSupportRhcOutput(context: OutputContext): SupportRhcOutput | null {
  const dataset = lookupDataset("support-rhc");
  const literature = computeLiteratureOutput(context, "connors-1996-support-rhc");
  if (!dataset || !literature) return null;
  const requested = context.analysis.outcomes[0];
  const outcomeId = requested && requested in OUTCOME_COLUMNS
    ? requested as keyof typeof OUTCOME_COLUMNS
    : "Death_30d";
  const outcome = OUTCOME_COLUMNS[outcomeId];
  const treatmentColumn = dataset.columns.indexOf("swang1");
  const outcomeColumn = dataset.columns.indexOf(outcome.column);
  if (treatmentColumn < 0 || outcomeColumn < 0) return null;

  const treated = dataset.rows.filter((row) => row[treatmentColumn] === 1 && Number.isFinite(row[outcomeColumn]));
  const untreated = dataset.rows.filter((row) => row[treatmentColumn] === 0 && Number.isFinite(row[outcomeColumn]));
  const mean = (rows: number[][]) => rows.reduce((sum, row) => sum + (row[outcomeColumn] ?? 0), 0) / rows.length;
  const treatedValue = mean(treated);
  const untreatedValue = mean(untreated);
  return {
    literature,
    outcomeId,
    outcomeLabel: outcome.label,
    outcomeKind: outcome.kind,
    cohortRows: dataset.rows.length,
    treatedRows: treated.length,
    untreatedRows: untreated.length,
    treatedValue,
    untreatedValue,
    crudeDifference: treatedValue - untreatedValue,
    sourceColumns: dataset.columns.length,
    baselineColumns: dataset.covariates.length,
    mappedBaselineColumns: 8,
    publishedMatch: outcomeId === "Death_30d" ? {
      pairs: 1008,
      treatedDeathRisk: 0.375,
      untreatedDeathRisk: 0.328,
      riskDifference: 0.047,
      oddsRatio: 1.24,
      confidenceInterval: [1.03, 1.49],
      pValue: 0.03
    } : null
  };
}

export function renderSupportRhcOutput(output: SupportRhcOutput, options?: CompletedOutputRenderOptions) {
  const demo = options?.mode === "demo";
  if (output.outcomeId === "Death_30d") return <LiteratureStudyOutput result={output.literature} mode={options?.mode ?? "normal"} />;
  const value = (number: number) => output.outcomeKind === "risk" ? formatPercent(number) : `${number.toFixed(1)} days`;
  const difference = output.outcomeKind === "risk"
    ? formatPercentagePoints(output.crudeDifference)
    : `${formatSignedValue(output.crudeDifference)} days`;
  const armSummary: Extract<LiteratureDesignSummary, { kind: "arm_outcomes" }> = {
    kind: "arm_outcomes",
    outcomeLabel: output.outcomeLabel,
    unit: output.outcomeKind === "risk" ? "probability" : "days",
    arms: ["No RHC", "RHC within 24h"],
    comparisons: [{
      id: "unmatched",
      label: "Observed unmatched cohort",
      origin: "computed",
      sampleSize: output.treatedRows + output.untreatedRows,
      values: [output.untreatedValue, output.treatedValue]
    }]
  };
  return (
    <>
      <ArmOutcomeChart summary={armSummary} />
      <details className="output-box support-rhc-output" open>
        <summary><strong>{output.outcomeLabel}</strong><span>observed SUPPORT cohort</span></summary>
        <div className="completed-metric-grid support-rhc-metrics">
          <div>
            <span>No RHC</span>
            <strong>{value(output.untreatedValue)}</strong>
            <small>{output.untreatedRows.toLocaleString()} patients</small>
          </div>
          <div>
            <span>RHC within 24h</span>
            <strong>{value(output.treatedValue)}</strong>
            <small>{output.treatedRows.toLocaleString()} patients</small>
          </div>
          <div>
            <span>Crude difference</span>
            <strong>{difference}</strong>
            <small>RHC minus no RHC · association</small>
          </div>
        </div>
      </details>

      {output.publishedMatch && (
        <details className="output-box support-rhc-output" open>
          <summary><strong>Published matched analysis</strong><span>reference result, not an oracle</span></summary>
          <div className="completed-metric-grid support-rhc-metrics">
            <div>
              <span>Matched sample</span>
              <strong>{output.publishedMatch.pairs.toLocaleString()} pairs</strong>
              <small>{(output.publishedMatch.pairs * 2).toLocaleString()} of {output.cohortRows.toLocaleString()} patients</small>
            </div>
            <div>
              <span>Matched death risk</span>
              <strong>{formatPercent(output.publishedMatch.untreatedDeathRisk)} → {formatPercent(output.publishedMatch.treatedDeathRisk)}</strong>
              <small>{formatPercentagePoints(output.publishedMatch.riskDifference)} paired risk difference</small>
            </div>
            <div>
              <span>Odds ratio for death</span>
              <strong>{output.publishedMatch.oddsRatio.toFixed(2)}</strong>
              <small>95% CI {output.publishedMatch.confidenceInterval[0].toFixed(2)}–{output.publishedMatch.confidenceInterval[1].toFixed(2)} · p={output.publishedMatch.pValue.toFixed(2)}</small>
            </div>
          </div>
          <p className="support-rhc-claim">Measured balance improved; unrecorded clinical judgment can still confound catheterization and prognosis.</p>
        </details>
      )}

      {!demo && (
        <details className="output-box support-rhc-output">
          <summary><strong>Data and reconstruction boundary</strong><span>{output.cohortRows.toLocaleString()} × {output.sourceColumns}</span></summary>
          <div className="support-rhc-boundary">
            <p><b>Source table</b><span>{output.sourceColumns} columns: {output.baselineColumns} baseline, one treatment, seven outcome/follow-up, one patient identifier.</span></p>
            <p><b>Canvas mapping</b><span>{output.mappedBaselineColumns} complete baseline columns are visible now; the remaining source columns stay available in the built-in dataset.</span></p>
            <p><b>Not available</b><span>ICU length of stay, cost, TISS/care intensity, and hospital/site are not in this released table.</span></p>
            <p><b>Fidelity</b><span>The displayed match is the paper’s published result. Identical pair reconstruction awaits the original matching seed and control-reuse resolution.</span></p>
          </div>
        </details>
      )}
    </>
  );
}
