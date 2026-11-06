import { Fragment, useContext, useState } from "react";
import { FullPrecisionContext } from "../../../shared/ResultNumber";
import { basisLabel } from "@nudagitty/core";
import type { ContinuousEffectComparison, EffectMethodId, GraphModel, OutcomeModelSpec } from "@nudagitty/core";
import { OutcomeModelEditor } from "../question/OutcomeModelEditor";

// Plain-language notes for the continuous-exposure estimators — the dose-response
// analog of METHOD_GLOSSARY. Deliberately name the double-robustness and positivity
// lessons the continuous-dose-response flagship demonstrates.
const METHOD_NOTES: Record<EffectMethodId, string> = {
  crude: "Regresses the outcome on the dose alone, ignoring the confounders — so it inherits their bias (here it flips the sign).",
  "g-computation": "Fits an outcome model on dose + confounders, then averages the predicted dose-response over the population. The outcome-model workhorse.",
  "gps-ipw": "Reweights each row by f(X)/f(X|C) so dose becomes independent of the confounders, then regresses outcome on dose. Fragile: when a dose is implausible given the confounders the weights explode.",
  aipw: "Combines the outcome model with the propensity weights. Doubly robust — correct if EITHER model is right, so it can recover the truth even when the weights are broken.",
  oracle: "Re-simulates the structural model forcing the dose to each value — the constructed truth E[Y | do(X = x)], not a from-data estimator."
};

// Direction is carried by the +/− sign, not colour — a positive dose-slope is not
// "bias" the way the binary panel's red/green coding implies, so numbers stay neutral.
export function ContinuousEffectReadout(props: {
  mode?: "demo" | "normal";
  identified?: boolean;
  comparison: ContinuousEffectComparison;
  xLabel: string;
  yLabel: string;
  graph?: GraphModel;
  outcomeModelSpec?: OutcomeModelSpec;
  onOutcomeModelSpecChange?: (model: OutcomeModelSpec) => void;
  focusedPredictorId?: string;
}) {
  const { comparison, xLabel, yLabel } = props;
  const fullPrecision = useContext(FullPrecisionContext);
  const signed = (value: number, digits = 2): string => Number.isFinite(value)
    ? (value >= 0 ? "+" : "") + (fullPrecision ? String(value) : value.toFixed(digits)) : "n/a";
  const [primaryId, setPrimaryId] = useState<EffectMethodId>("g-computation");
  const [openId, setOpenId] = useState<EffectMethodId | null>(null);
  const primary = comparison.methods.find((method) => method.id === primaryId) ?? comparison.methods[1]!;
  const crude = comparison.methods.find((method) => method.id === "crude")!;
  const xUnit = comparison.xUnit || "unit";
  const yUnit = comparison.yUnit || "units";
  const overlap = comparison.overlap;
  const positivity = overlap
    ? overlap.essFraction < 0.1 || overlap.maxWeight > 20 ? "strained" : overlap.essFraction < 0.4 ? "watch" : "ok"
    : null;

  return (
    <>
      <div className="continuous-effect-headline">
        <div className="methods-primary-select-row">
          <label htmlFor="cont-effect-primary">{props.identified === false ? "Adjusted association" : "Adjusted effect"} of {xLabel} on {yLabel}</label>
          <select id="cont-effect-primary" className="methods-primary-select" value={primaryId} onChange={(event) => setPrimaryId(event.target.value as EffectMethodId)}>
            {comparison.methods.filter((method) => method.id !== "oracle").map((method) => (
              <option key={method.id} value={method.id}>{method.label}</option>
            ))}
          </select>
        </div>
        <div className="methods-primary-headline">
          <strong>{signed(primary.slope)} {yUnit} per {xUnit}</strong>
          <span>crude {signed(crude.slope)} · a p10→p90 dose swing moves {yLabel} by {signed(primary.standardized, 1)} {yUnit}</span>
        </div>
      </div>

      {props.mode !== "demo" && props.graph && props.onOutcomeModelSpecChange && (
        <OutcomeModelEditor
          graph={props.graph}
          spec={props.outcomeModelSpec ?? comparison.outcomeModelSpec}
          onChange={props.onOutcomeModelSpecChange}
          focusedPredictorId={props.focusedPredictorId}
        />
      )}

      {props.mode !== "demo" && comparison.outcomeModelRefusal && (
        <p className="outcome-model-refusal"><strong>Outcome model unavailable.</strong> {comparison.outcomeModelRefusal}</p>
      )}

      {props.mode !== "demo" && comparison.shapeSensitivity.length > 0 && (
        <details className="output-box outcome-shape-sensitivity">
          <summary><strong>Exposure-shape sensitivity</strong><span>response and adjustment terms held fixed</span></summary>
          <table className="what-if-method-table">
            <thead><tr><th>{xLabel} shape</th><th>slope / {xUnit}</th><th>p10→p90 {yUnit}</th></tr></thead>
            <tbody>{comparison.shapeSensitivity.map((entry) => (
              <tr key={entry.basis.kind}>
                <td><strong>{basisLabel(entry.basis)}</strong>{entry.refusal && <small>{entry.refusal}</small>}</td>
                <td>{entry.slope === null ? "n/a" : signed(entry.slope)}</td>
                <td>{entry.standardized === null ? "n/a" : signed(entry.standardized, 1)}</td>
              </tr>
            ))}</tbody>
          </table>
        </details>
      )}

      {props.mode !== "demo" && <details className="output-box what-if-method-table-card nested-method-table" open>
        <summary>
          <strong>{props.identified === false ? "Compare methods — effect not identified" : "Compare all methods"}</strong>
          <span>slope + a p10→p90 dose swing · adjusting for {comparison.covariates.join(", ") || "nothing"}</span>
        </summary>
        <table className="what-if-method-table">
          <thead>
            <tr>
              <th>Method</th>
              <th>slope / {xUnit}</th>
              <th>p10→p90 {yUnit}</th>
              <th>ESS</th>
            </tr>
          </thead>
          <tbody>
            {comparison.methods.map((method) => {
              const isOracle = method.id === "oracle";
              const open = openId === method.id;
              const rowClass = [isOracle ? "method-row-oracle" : "", method.id === primaryId ? "method-row-primary" : "", "what-if-method-row", open ? "is-open" : ""].filter(Boolean).join(" ");
              return (
                <Fragment key={method.id}>
                  <tr className={rowClass} onClick={() => setOpenId(open ? null : method.id)}>
                    <td><strong>{open ? "▾ " : "▸ "}{isOracle ? "Simulated truth — oracle" : method.label}{method.id === primaryId ? " ◄" : ""}</strong></td>
                    <td>{signed(method.slope)}</td>
                    <td>{signed(method.standardized, 1)}</td>
                    <td>{method.ess === null ? "—" : `${Math.round(method.ess * 100)}%`}</td>
                  </tr>
                  {open && (
                    <tr className="what-if-method-detail">
                      <td colSpan={4}><p>{METHOD_NOTES[method.id]}</p></td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </details>}

      {props.mode !== "demo" && overlap && positivity && (
        <details className="output-box continuous-overlap-card" open>
          <summary>
            <strong>Generalized-propensity overlap</strong>
            <span>continuous positivity — is every dose plausible given {comparison.covariates.join(", ")}?</span>
          </summary>
          <div className="continuous-overlap-body">
            <span className={`positivity-badge positivity-${positivity}`}>{positivity}</span>
            <dl>
              <div><dt>effective sample</dt><dd>{(overlap.essFraction * 100).toFixed(1)}% of rows</dd></div>
              <div><dt>max weight</dt><dd>{Math.round(overlap.maxWeight)}×</dd></div>
              <div><dt>model</dt><dd>{overlap.model}</dd></div>
            </dl>
            <p className="continuous-overlap-note">
              {positivity === "strained"
                ? "The density weights concentrate on a handful of rows — GPS-IPW is unreliable here. Trust the outcome model (g-computation) or the doubly-robust AIPW, which the table shows recovering the oracle."
                : "Doses are well supported across the confounder range, so the weighted estimators are trustworthy too."}
            </p>
          </div>
        </details>
      )}
    </>
  );
}
