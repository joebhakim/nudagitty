import {
  computeLiteratureStudy,
  type AnalysisEstimate,
  type LiteratureEvidenceGroup,
  type LiteratureStudyId,
  type LiteratureStudyResult
} from "@nudagitty/core";
import type { CompletedOutputRenderOptions, OutputContext } from "../types";
import { EstimateComparisonChart, LiteratureDesignChart } from "./literatureCharts";

export function computeLiteratureOutput(context: OutputContext, studyId: LiteratureStudyId): LiteratureStudyResult | null {
  const result = computeLiteratureStudy(studyId);
  if (!result || result.graphStatus === "not_required") return result;
  const covered = context.document.metadata.causal.status === "working_complete" &&
    context.document.metadata.causal.completeFor.some((scope) =>
      sameNodeSet(scope.treatments, context.analysis.exposures) && sameNodeSet(scope.outcomes, context.analysis.outcomes));
  const graphStatus = covered ? "working_complete" as const : "partial" as const;
  const withStatus = (estimate: AnalysisEstimate): AnalysisEstimate => ({
    ...estimate,
    identification: { ...estimate.identification, graphStatus }
  });
  return {
    ...result,
    graphStatus,
    faithful: result.faithful.map(withStatus),
    exploratory: result.exploratory.map(withStatus)
  };
}

export function renderLiteratureOutput(result: LiteratureStudyResult, options?: CompletedOutputRenderOptions) {
  return <LiteratureStudyOutput result={result} mode={options?.mode ?? "normal"} />;
}

export function LiteratureStudyOutput(props: { result: LiteratureStudyResult; mode: "demo" | "normal" }) {
  const { result } = props;
  const demo = props.mode === "demo";
  const groups = groupedEstimates(result).filter((group) => !demo || group.tier === "faithful");
  return (
    <div className="literature-study-output">
      <div className="literature-study-status" role="status">
        <span className="literature-chip partial">{result.status}</span>
        <span>{graphStatusLabel(result.graphStatus)}</span>
      </div>

      {result.designSummary && <LiteratureDesignChart summary={result.designSummary} />}
      <EstimateComparisonChart result={result} demo={demo} />
      <ResultsTable groups={groups} demo={demo} />

      {!demo && <AuditAppendix result={result} groups={groups} />}

      {!demo && (
        <details className="output-box literature-capabilities">
          <summary><strong>Method capability appendix</strong><span>implemented, partial, and planned</span></summary>
          <table className="literature-capability-table">
            <thead><tr><th>Method family</th><th>Status</th></tr></thead>
            <tbody>{result.capabilities.map((capability) => (
              <tr key={capability.id}><td>{capability.label}</td><td><StatusChip status={capability.status} /></td></tr>
            ))}</tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function ResultsTable(props: { groups: GroupedEvidence[]; demo: boolean }) {
  return (
    <details className="output-box literature-estimates" open>
      <summary>
        <strong>{props.demo ? "Faithful results" : "Results table"}</strong>
        <span>{props.demo ? "paper-specific computation and reference" : "faithful and exploratory evidence, grouped by design"}</span>
      </summary>
      <div className="literature-estimate-table" role="table" aria-label="Study estimates">
        {props.groups.map((group) => (
          <section className={`literature-table-group ${group.tier}`} key={group.id} aria-label={group.label}>
            <div className="literature-table-group-head">
              <strong>{group.label}</strong>
              {group.tier === "exploratory" && <span className="literature-chip exploratory">exploratory</span>}
            </div>
            {group.estimates.map((estimate) => (
              <div className="literature-estimate-row" key={estimate.id} role="row">
                <div className="literature-estimate-name" role="cell">
                  <span>{estimate.label}</span>
                  <small>{estimate.origin === "computed" ? "computed here" : "published reference"} · {humanScale(estimate.scale)}</small>
                </div>
                <strong role="cell">{formatEstimate(estimate)}</strong>
                <small className="literature-uncertainty" role="cell">{formatUncertainty(estimate)}</small>
                <ClaimBadge estimate={estimate} />
                {!props.demo && <EstimateProvenance estimate={estimate} />}
              </div>
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

function EstimateProvenance(props: { estimate: AnalysisEstimate }) {
  const { estimate } = props;
  return (
    <details className="literature-estimate-provenance">
      <summary>method &amp; provenance</summary>
      <dl>
        <div><dt>cohort</dt><dd>{estimate.provenance.cohort}</dd></div>
        <div><dt>pipeline</dt><dd>{estimate.provenance.pipeline.join(" → ")}</dd></div>
        <div><dt>implementation</dt><dd>{estimate.provenance.implementation}</dd></div>
        <div><dt>sources</dt><dd>{estimate.provenance.sourceIds.join(", ") || "none — assignment design encoded directly"}</dd></div>
        {Object.entries(estimate.provenance.fidelity).map(([axis, value]) => (
          <div key={axis}><dt>{axis}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {estimate.diagnostics.length > 0 && <ul>{estimate.diagnostics.map((diagnostic) => <li key={diagnostic}>{diagnostic}</li>)}</ul>}
    </details>
  );
}

function AuditAppendix(props: { result: LiteratureStudyResult; groups: GroupedEvidence[] }) {
  return (
    <details className="output-box literature-ledger">
      <summary><strong>Assumptions and provenance</strong><span>claim basis, data, and computation</span></summary>
      <div className="literature-group-assumptions">
        {props.groups.map((group) => {
          const assumptions = assumptionsForGroup(group);
          if (assumptions.length === 0) return null;
          return (
            <section key={group.id}>
              <div className="literature-assumption-head"><h4>{group.label}</h4><ClaimBadge estimate={group.estimates[0]} /></div>
              <div className="literature-ledger-rows">
                {assumptions.map((assumption) => (
                  <div className="literature-ledger-row" key={assumption.id}>
                    <StatusChip status={assumption.status} />
                    <span><b>{assumption.label}</b><small>{assumption.detail}</small></span>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <section className="literature-data-assets">
        <h4>Data assets</h4>
        <div className="literature-ledger-rows">
          {props.result.data.length ? props.result.data.map((asset) => (
            <div className="literature-ledger-row" key={asset.datasetId}>
              <span className="literature-chip data">data</span>
              <span><b>{asset.datasetId}</b><small>{asset.rows.toLocaleString()} × {asset.columns} · {shortHash(asset.fingerprint)}<br />{asset.source}</small></span>
            </div>
          )) : (
            <div className="literature-ledger-row">
              <span className="literature-chip design">design</span>
              <span><b>No row dataset</b><small>This analysis enumerates the assignment design directly.</small></span>
            </div>
          )}
        </div>
      </section>
      {props.result.notes.length > 0 && <ul className="literature-notes">{props.result.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
    </details>
  );
}

type GroupedEvidence = LiteratureEvidenceGroup & { estimates: AnalysisEstimate[] };

function groupedEstimates(result: LiteratureStudyResult): GroupedEvidence[] {
  const byId = new Map([...result.faithful, ...result.exploratory].map((estimate) => [estimate.id, estimate]));
  return result.evidenceGroups.map((group) => ({
    ...group,
    estimates: group.estimateIds.map((id) => byId.get(id)).filter((estimate): estimate is AnalysisEstimate => Boolean(estimate))
  })).filter((group) => group.estimates.length > 0);
}

function assumptionsForGroup(group: GroupedEvidence) {
  const byId = new Map<string, AnalysisEstimate["identification"]["assumptions"][number]>();
  for (const estimate of group.estimates) {
    for (const assumption of estimate.identification.assumptions) byId.set(assumption.id, assumption);
  }
  return [...byId.values()];
}

function ClaimBadge(props: { estimate: AnalysisEstimate | undefined }) {
  const claim = props.estimate?.identification.claim ?? "descriptive";
  const label = claim === "causal_under_assumptions" ? "causal under assumptions"
    : claim === "adjusted_association" ? "adjusted association"
      : claim === "design_test" ? "design test" : "descriptive";
  return <span className={`literature-claim ${claim}`}>{label}</span>;
}

function StatusChip(props: { status: string }) {
  return <span className={`literature-chip ${props.status.replaceAll("_", "-")}`}>{props.status.replaceAll("_", " ")}</span>;
}

function graphStatusLabel(status: LiteratureStudyResult["graphStatus"]): string {
  if (status === "partial") return "Partial causal graph; identifying assumptions remain explicit below.";
  if (status === "working_complete") return "Working graph for this question; estimator assumptions remain separate.";
  return "Identification comes from the assignment design, not a causal DAG.";
}

function humanScale(scale: AnalysisEstimate["scale"] | undefined): string {
  if (!scale) return "effect";
  return ({
    mean_difference: "mean difference",
    risk_difference: "risk difference",
    odds_ratio: "odds ratio",
    difference_in_differences: "difference in differences",
    exact_p_value: "exact p-value"
  })[scale];
}

function formatEstimate(estimate: AnalysisEstimate): string {
  if (estimate.estimate === null || !Number.isFinite(estimate.estimate)) return "not available";
  if (estimate.scale === "exact_p_value") return `p = ${estimate.estimate.toFixed(4)}`;
  if (estimate.scale === "odds_ratio") return estimate.estimate.toFixed(2);
  if (estimate.scale === "risk_difference") return `${estimate.estimate >= 0 ? "+" : ""}${(estimate.estimate * 100).toFixed(1)} pp`;
  const digits = Math.abs(estimate.estimate) >= 100 ? 0 : 2;
  return `${estimate.estimate >= 0 ? "+" : ""}${estimate.estimate.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits })}${estimate.unit === "probability" ? "" : ` ${estimate.unit}`}`;
}

function formatUncertainty(estimate: AnalysisEstimate): string {
  const uncertainty = estimate.uncertainty;
  if (!uncertainty) return "";
  if (uncertainty.confidenceInterval) return `${Math.round((uncertainty.confidenceLevel ?? 0.95) * 100)}% CI ${uncertainty.confidenceInterval[0]}–${uncertainty.confidenceInterval[1]}`;
  if (uncertainty.standardError !== undefined) return `SE ${uncertainty.standardError.toLocaleString(undefined, { maximumFractionDigits: Math.abs(uncertainty.standardError) >= 100 ? 0 : 2 })}`;
  if (uncertainty.pValue !== undefined) return `p=${uncertainty.pValue.toFixed(4)}`;
  return uncertainty.method;
}

function shortHash(value: string): string {
  return value.length > 16 ? `sha256 ${value.slice(0, 12)}…` : value;
}

function sameNodeSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}
