import { useState } from "react";
import { useEstimandResult } from "../../../app/workers/useEstimandResult";
import { defaultEstimandQuery, estimandLabels } from "@nudagitty/core";
import type { AnalysisPlan, EstimandQuery, EstimandResult, ModelDocument } from "@nudagitty/core";
import { formatValue } from "../../../shared/formatting";
import "./estimand.css";

export function EstimandPanel({ document, plan, onChange }: { document: ModelDocument; plan: AnalysisPlan; onChange: (plan: AnalysisPlan) => void }) {
  const query = plan.quantity;
  const [open, setOpen] = useState(Boolean(query));
  const treatment = plan.treatments[0] ?? "", outcome = plan.outcome;
  const result = useEstimandResult(document, treatment, outcome, open ? query : undefined);
  const patch = (change: Partial<EstimandQuery>) => onChange({ ...plan, quantity: { ...defaultEstimandQuery, ...query, ...change } });
  const nodes = document.graph.nodes.filter(n => n.id !== treatment && n.id !== outcome);
  const effect = query && ["ate", "att", "conditional_effect", "quantile_contrast", "benefit"].includes(query.kind);
  const intervened = effect || query?.intervene || query?.kind === "policy";
  const field = (label: string, key: "treated" | "control" | "threshold" | "quantile" | "integrationDraws") => <label>{label}<input type="number" aria-label={label} step="any" value={query![key]} onChange={e => patch({ [key]: e.currentTarget.valueAsNumber })} /></label>;
  return <details className="quantity-panel" open={open} onToggle={event => {
    setOpen(event.currentTarget.open);
    if (event.currentTarget.open && !query) patch({});
  }}>
    <summary>Quantity <span>{query ? estimandLabels[query.kind] : "DGP / recorded data"}</span></summary>
    {query && <>
      <div className="quantity-fields">
        <label>From<select aria-label="Quantity source" value={query.source} onChange={e => patch({ source: e.target.value as EstimandQuery["source"] })}>
          <option value="current">Current Data/DGP</option><option value="recorded">Recorded table</option><option value="benchmark">Recording's DGP snapshot</option>
        </select></label>
        <label>Quantity<select aria-label="Quantity" value={query.kind} onChange={e => patch({ kind: e.target.value as EstimandQuery["kind"] })}>
          {Object.entries(estimandLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {!effect && query.kind !== "crude" && query.kind !== "policy" && <label>Regime<select aria-label="Quantity regime" value={query.intervene ? "do" : "natural"} onChange={e => patch({ intervene: e.target.value === "do" })}>
          <option value="natural">Natural</option><option value="do">Intervene</option>
        </select></label>}
        {(intervened || query.kind === "crude") && field(`${treatment} =`, "treated")}
        {(effect || query.kind === "crude" || query.kind === "policy") && field("Compare with", "control")}
        {query.kind === "probability" && field("Threshold", "threshold")}
        {(query.kind === "quantile" || query.kind === "quantile_contrast") && field("Quantile probability", "quantile")}
        {(query.kind === "conditional_effect" || query.condition) && <>
          <label>Condition on<select aria-label="Condition variable" value={query.condition?.nodeId ?? ""} onChange={e => patch({ condition: { nodeId: e.target.value, lower: query.condition?.lower ?? 0, upper: query.condition?.upper ?? 1 } })}>
            <option value="" disabled>Variable</option>{nodes.map(n => <option value={n.id} key={n.id}>{n.label || n.id}</option>)}
          </select></label>
          {query.condition && query.kind !== "conditional_effect" && <button type="button" onClick={() => patch({ condition: undefined })}>Clear condition</button>}
          {query.condition && (["lower", "upper"] as const).map(key => <label key={key}>{key}<input aria-label={`Condition ${key}`} type="number" step="any" value={query.condition![key]} onChange={e => patch({ condition: { ...query.condition!, [key]: e.target.valueAsNumber } })} /></label>)}
        </>}
        {query.kind === "policy" && <>
          <label>Treat when<select aria-label="Policy variable" value={query.policy?.nodeId ?? ""} onChange={e => patch({ policy: { nodeId: e.target.value, threshold: query.policy?.threshold ?? 0 } })}>
            <option value="" disabled>Variable</option>{nodes.map(n => <option key={n.id} value={n.id}>{n.label || n.id}</option>)}
          </select></label>
          {query.policy && <label>At least<input aria-label="Policy threshold" type="number" step="any" value={query.policy.threshold} onChange={e => patch({ policy: { ...query.policy!, threshold: e.target.valueAsNumber } })} /></label>}
        </>}
      </div>
      <div className="quantity-result" aria-live="polite" aria-busy={!result}>
        {!result ? <span>Calculating…</span> : <>
          <div className="quantity-number"><strong>{result.value === null ? "—" : formatValue(result.value)}</strong><span className={result.method === "Monte Carlo" ? "quantity-mc" : ""}>{result.method}{result.n ? ` · ${result.n.toLocaleString()}` : ""}</span></div>
          {result.issue && <p>{result.issue}</p>}
          <small>{result.population}</small>
          {result.arms && <div className="quantity-arms"><span>{query.treated}: {formatValue(result.arms.treated)}</span><span>{query.control}: {formatValue(result.arms.control)}</span></div>}
          <small>{result.description.replaceAll("A =", `${treatment} =`)}</small>
          {result.accuracy && Number.isFinite(result.accuracy.value) && <small>{result.accuracy.kind}: {result.accuracy.value.toPrecision(3)} · numerical accuracy, not statistical uncertainty</small>}
          {result.distribution && <QuantityGraphic distribution={result.distribution} observed={result.method === "Recorded rows"} />}
        </>}
      </div>
      <details><summary>Calculation settings</summary><div className="quantity-fields">{field("Integration draws", "integrationDraws")}</div><small>Used only for Monte Carlo. Separate from study size and recorded rows.</small></details>
    </>}
  </details>;
}

function QuantityGraphic({ distribution, observed }: { distribution: NonNullable<EstimandResult["distribution"]>; observed: boolean }) {
  const { points, kind } = distribution;
  if (!points.length) return null;
  const low = Math.min(...points.map(p => p.x)), high = Math.max(...points.map(p => p.x));
  const peak = Math.max(...points.map(p => p.y));
  const x = (v: number) => 8 + (high === low ? .5 : (v - low) / (high - low)) * 260;
  const y = (v: number) => 100 - v / (peak || 1) * 88;
  return <svg className={`quantity-plot ${observed ? "recorded" : "dgp"}`} viewBox="0 0 276 120" role="img" aria-label={`${kind} of requested distribution`}>
    {kind === "density" ? <polyline points={points.map(p => `${x(p.x)},${y(p.y)}`).join(" ")} fill="none" stroke="currentColor" />
      : points.map((p, i) => kind === "mass" ? <g key={i}><line x1={x(p.x)} x2={x(p.x)} y1={100} y2={y(p.y)} stroke="currentColor" /><circle cx={x(p.x)} cy={y(p.y)} r={2.5} fill="currentColor" /></g>
        : <rect key={i} x={x(p.x) - 260 / points.length / 2} y={y(p.y)} width={260 / points.length} height={100 - y(p.y)} fill="currentColor" opacity={.7} />)}
    <text x={8} y={116}>{formatValue(low)}</text><text x={268} y={116} textAnchor="end">{formatValue(high)}</text>
  </svg>;
}
