import { ScatterChart } from "../../shared/charts/ScatterChart";
import { PlotFacets } from "../../shared/charts/PlotMarks";
import { finiteDomain } from "../../shared/charts/plotData";
import { useMemo } from "react";
import { modelFacetDocument, modelPredictionComparison } from "@nudagitty/core";
import type { ModelDocument } from "@nudagitty/core";
import { formatValue } from "../../shared/formatting";
import { ResultNumber } from "../../shared/ResultNumber";
import { modelSummary } from "./modelSummary";

export function ModelComparisonResults({ document, nodeId, onFit }: {
  document: ModelDocument; nodeId?: string; onFit: (nodeId: string) => void;
}) {
  const target = nodeId ?? Object.values(document.dgp.statisticalModel?.factors ?? {}).find(f => f.conditionalOn.length > 0)?.nodeId;
  const report = useMemo(() => target ? modelPredictionComparison(document, target) : null, [document, target]);
  if (!report || !target) return <section className="model-comparison-results"><h3>Model comparison</h3><p>Select a modeled response.</p></section>;
  const generator = modelSummary(modelFacetDocument(document, "dgp"), target), analyst = modelSummary(document, target);
  const value = (v: number | undefined) => <ResultNumber value={v}>{v === undefined ? "—" : formatValue(v)}</ResultNumber>;
  const domain = finiteDomain(report.values.flatMap(row => [row.observed, ...Object.values(row.predictions)]));
  return <section className="model-comparison-results" aria-label="Reference and analyst results">
    <div className="comparison-result-heading"><h3>Predicting <code>{target}</code></h3>{analyst?.factor.form && <button type="button" className="facet-analyst" disabled={!report.rows} title={!report.rows ? "Record observations before fitting." : undefined} onClick={() => onFit(target)}>Edit model</button>}</div>
    <p className="comparison-row-count">{report.rows.toLocaleString()} paired observed rows{report.models.analyst.stale ? " · model needs refit" : ""}{report.excludedRows ? ` · ${report.excludedRows} incomplete rows excluded` : ""}</p>
    <div className="model-metric-scroll"><table className="model-metric-table"><thead><tr><th>Measure</th><th className="facet-dgp">Reference</th><th className="facet-analyst">Model</th></tr></thead>
      <tbody>{([
        ["RMSE", "rmse"], ["R²", "rSquared"], ["Mean residual", "meanResidual"]
      ] as const).map(([label, key]) => <tr key={key}><th>{label}</th><td>{value(report.models.dgp[key])}</td><td>{value(report.models.analyst[key])}</td></tr>)}</tbody>
    </table></div>
    {report.models.analyst.reason && <p className="comparison-next-step facet-analyst">{report.models.analyst.reason}</p>}
    {report.models.dgp.reason && <p className="facet-dgp">{report.models.dgp.reason}</p>}

    <details className="comparison-specifications" open><summary>Conditional models</summary>
      {([{ facet: "dgp", summary: generator, title: "Reference" }, { facet: "analyst", summary: analyst, title: "Model" }] as const).map(({ facet, summary, title }) => <div className={`comparison-equation facet-${facet}`} key={facet}>
        <strong>{title}</strong><span>{summary ? `${summary.family} · ${summary.link} · ${summary.noise}` : "Not specified"}</span>
        {summary && <code>{summary.expression || summary.family}</code>}
      </div>)}
    </details>
    {!!report.values.length && <details className="comparison-prediction-check"><summary>Observed vs predicted means</summary>
      <PlotFacets className="prediction-check-plots">{(["dgp", "analyst"] as const).map(facet => report.models[facet].reason ? null : <figure key={facet} className={`facet-${facet}`}>
        <figcaption>{facet === "dgp" ? "Reference" : "Model"}</figcaption>
        <ScatterChart series={[{ id: facet, label: facet === "dgp" ? "Reference conditional mean" : "Model conditional mean", source: facet === "dgp" ? "reference" : "prediction",
          values: report.values.flatMap((v, index) => v.predictions[facet] === undefined ? [] : [{ x: v.observed, y: v.predictions[facet]!, index, weight: 1 }]) }]}
          xDomain={domain} yDomain={domain} equalAxes xLabel={`Observed ${target}`} yLabel="Predicted mean" ariaLabel={`${facet} conditional means against observed ${target}`} />
      </figure>)}</PlotFacets>
      <small>Conditional means at each row’s recorded inputs. The diagonal is exact agreement; observation noise remains.</small>
    </details>}
  </section>;
}
