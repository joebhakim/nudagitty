import { useMemo } from "react";
import { modelFacetDocument, modelPredictionComparison, referenceDgpSignature } from "@nudagitty/core";
import type { ModelDocument } from "@nudagitty/core";
import { formatValue } from "../../shared/formatting";
import { modelSummary } from "./modelSummary";

export function ModelComparisonResults({ document, nodeId, onFit }: {
  document: ModelDocument; nodeId?: string; onFit: (nodeId: string) => void;
}) {
  const target = nodeId ?? Object.values(document.dgp.statisticalModel?.factors ?? {}).find(f => f.conditionalOn.length > 0)?.nodeId;
  const report = useMemo(() => target ? modelPredictionComparison(document, target) : null, [document, target]);
  if (!report || !target) return <section className="model-comparison-results"><h3>Model comparison</h3><p>Select a modeled response.</p></section>;
  const generator = modelSummary(modelFacetDocument(document, "dgp"), target), analyst = modelSummary(document, target);
  const value = (v: number | undefined) => v === undefined ? "—" : formatValue(v);
  let low = Infinity, high = -Infinity;
  for (const row of report.values) for (const value of [row.observed, ...Object.values(row.predictions)]) {
    low = Math.min(low, value); high = Math.max(high, value);
  }
  const plotStride = Math.max(1, Math.ceil(report.values.length / 1500));
  const plotted = report.values.filter((_, index) => index % plotStride === 0);
  const coord = (v: number) => 24 + (v - low) / (high - low || 1) * 192;
  const attachment = document.data.attachments.find(a => a.nodeId === target);
  const sample = attachment ? document.data.datasets[attachment.datasetId]?.generatedFrom : undefined;
  return <section className="model-comparison-results" aria-label="Generator and analyst results">
    <div className="comparison-result-heading"><h3>Predicting <code>{target}</code></h3>{analyst?.factor.form && <button type="button" className="facet-analyst" disabled={!report.rows} title={!report.rows ? "Record observations before fitting." : undefined} onClick={() => onFit(target)}>{report.models.analyst.reason ? "Fit model…" : "Refit…"}</button>}</div>
    <p className="comparison-row-count">{report.rows.toLocaleString()} paired observed rows · in-sample{report.excludedRows ? ` · ${report.excludedRows} incomplete rows excluded` : ""}</p>
    <table className="model-metric-table"><thead><tr><th>Measure</th><th className="facet-dgp">Generator</th><th className="facet-analyst">Analyst</th></tr></thead>
      <tbody>{([
        ["RMSE", "rmse"], ["R²", "rSquared"], ["Mean residual", "meanResidual"]
      ] as const).map(([label, key]) => <tr key={key}><th>{label}</th><td>{value(report.models.dgp[key])}</td><td>{value(report.models.analyst[key])}</td></tr>)}</tbody>
    </table>
    {report.models.analyst.reason && <p className="comparison-next-step facet-analyst">{report.models.analyst.reason}</p>}
    {report.models.dgp.reason && <p className="facet-dgp">{report.models.dgp.reason}</p>}
    {sample && document.referenceDgp && sample.signature !== referenceDgpSignature(document.referenceDgp!) && <p className="comparison-sample-note">The recorded sample predates the current generator edits.</p>}
    <details className="comparison-specifications" open><summary>Conditional models</summary>
      {([{ facet: "dgp", summary: generator, title: "Generator" }, { facet: "analyst", summary: analyst, title: "Analyst" }] as const).map(({ facet, summary, title }) => <div className={`comparison-equation facet-${facet}`} key={facet}>
        <strong>{title}</strong><span>{summary ? `${summary.family} · ${summary.link} · ${summary.noise}` : "Not specified"}</span>
        {summary && <code>{summary.expression || summary.family}</code>}
      </div>)}
    </details>
    {!!report.values.length && <details className="comparison-prediction-check"><summary>Observed vs predicted means</summary>
      <div className="prediction-check-plots">{(["dgp", "analyst"] as const).map(facet => report.models[facet].reason ? null : <figure key={facet} className={`facet-${facet}`}>
        <figcaption>{facet === "dgp" ? "Generator" : "Analyst"}</figcaption>
        <svg viewBox="0 0 240 250" role="img" aria-label={`${facet} conditional means against observed ${target}`}>
          <path className="prediction-guide" d="M24 216L216 24 M24 24V216H216" />
          {plotted.map((v, i) => v.predictions[facet] === undefined ? null : <circle key={i} cx={coord(v.observed)} cy={240 - coord(v.predictions[facet]!)} r="2" />)}
          <text x="120" y="242" textAnchor="middle">Observed {target}</text><text x="8" y="120" transform="rotate(-90 8 120)" textAnchor="middle">Predicted mean</text>
          <text x="24" y="229">{formatValue(low)}</text><text x="216" y="229" textAnchor="end">{formatValue(high)}</text>
        </svg>
      </figure>)}</div>
      <small>Conditional means at each row’s recorded inputs. The diagonal is exact agreement; observation noise remains.</small>
      {plotStride > 1 && <small>Plot shows every {plotStride}th complete row ({plotted.length.toLocaleString()} points); the measures use all {report.rows.toLocaleString()} complete rows.</small>}
    </details>}
  </section>;
}
