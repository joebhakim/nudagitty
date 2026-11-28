import { StudyInput } from "./StudyInput";
import { EstimandPanel } from "./EstimandPanel";
import { candidateInstruments, classifyConditioned, normalizeVariableModel, reconcileAnalysisOutcomeModel } from "@nudagitty/core";
import type { AnalysisCovariateSpec, AnalysisIntent, AnalysisPlan, GraphModel } from "@nudagitty/core";
import { shortNodeLabel } from "../comparison/relationSummary";
import { defaultQuantileCuts } from "../adjustment/conditioning";
import { formatValue } from "../../../shared/formatting";
import { nodeDisplayName } from "../../../shared/labels";
import { scatterPairOptions } from "./pairs";
import type { ScatterPair } from "./pairs";
import { badControlWarning } from "../estimand";

export function AnalysisQuestionEditor(props: {
  modelDocument?: import("@nudagitty/core").ModelDocument;
  graph: GraphModel;
  analysis: AnalysisIntent;
  plan: AnalysisPlan;
  pair: ScatterPair;
  simulation: import("@nudagitty/core").SimulationResult;
  onPair: (pair: ScatterPair) => void;
  onPlanChange: (plan: AnalysisPlan) => void;
}) {
  const options = scatterPairOptions(props.graph, props.analysis);
  const exposureIds = new Set(options.exposures);
  const outcomeIds = new Set(options.outcomes);
  const exposures = props.graph.nodes.filter((node) => exposureIds.has(node.id) && node.id !== props.pair.y);
  const outcomes = props.graph.nodes.filter((node) => outcomeIds.has(node.id) && node.id !== props.pair.x);
  if (exposures.length === 0 || outcomes.length === 0) {
    return (
      <section className="analysis-question-editor empty" aria-label="Analysis question">
        <strong>Choose a question</strong>
        <span>Include at least one observed variable as exposure and another as outcome from their node editors.</span>
      </section>
    );
  }
  return (
    <section className="analysis-question-editor" aria-label="Analysis question">
      <div className="analysis-question-pair">
        <span>Question</span>
        <PairVariableSelect axis="y" nodes={outcomes} value={props.pair.y} onChange={(y) => props.onPair({ ...props.pair, y })} />
        <span>by</span>
        <PairVariableSelect axis="x" nodes={exposures} value={props.pair.x} onChange={(x) => props.onPair({ ...props.pair, x })} />
      </div>
      {props.modelDocument && <StudyInput document={props.modelDocument} plan={props.plan} onChange={props.onPlanChange} />}
      <AnalysisPlanEditor graph={props.graph} plan={props.plan} simulation={props.simulation} onChange={props.onPlanChange} />
      {props.modelDocument && <EstimandPanel document={props.modelDocument} plan={props.plan} onChange={props.onPlanChange} />}
    </section>
  );
}

export function AnalysisPlanEditor(props: {
  graph: GraphModel;
  plan: AnalysisPlan;
  simulation?: import("@nudagitty/core").SimulationResult;
  onChange: (plan: AnalysisPlan) => void;
}) {
  const controls = props.graph.nodes.filter((node) => (
    !node.roles.latent &&
    !props.plan.treatments.includes(node.id) &&
    node.id !== props.plan.outcome
  ));
  const covariates = planCovariates(props.plan);
  const instrumentCandidates = candidateInstruments(props.graph);
  if (props.plan.view.kind === "instrumental" && !instrumentCandidates.includes(props.plan.view.instrument)) {
    instrumentCandidates.unshift(props.plan.view.instrument);
  }
  const badControls = covariates.flatMap((covariate) => {
    const verdict = classifyConditioned(props.graph, covariate.nodeId);
    const warning = badControlWarning(covariate.nodeId, verdict.classification);
    return warning ? [warning] : [];
  });
  const setKind = (kind: AnalysisPlan["view"]["kind"]) => {
    if (kind === props.plan.view.kind) return;
    if (kind === "crude") props.onChange({ ...props.plan, view: { kind: "crude" } });
    else if (kind === "stratified") props.onChange({ ...props.plan, view: { kind, by: covariates } });
    else if (kind === "adjusted") props.onChange({
      ...props.plan,
      outcomeModelSpec: reconcileAnalysisOutcomeModel(props.plan.outcomeModelSpec, props.graph, props.plan, covariates),
      view: { kind, covariates }
    });
    else if (instrumentCandidates[0]) props.onChange({ ...props.plan, view: { kind, instrument: instrumentCandidates[0] } });
  };
  const toggleCovariate = (nodeId: string) => {
    if (props.plan.view.kind !== "stratified" && props.plan.view.kind !== "adjusted") return;
    const current = planCovariates(props.plan);
    const present = current.some((item) => item.nodeId === nodeId);
    const node = props.graph.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) return;
    const variable = normalizeVariableModel(node.variable);
    const next = present
      ? current.filter((item) => item.nodeId !== nodeId)
      : [...current, {
        nodeId,
        encoding: variable.adjustment.method === "bins"
          ? { kind: "bins" as const, cutpoints: [...variable.adjustment.cutpoints] }
          : { kind: "native" as const }
      }];
    props.onChange(props.plan.view.kind === "stratified"
      ? { ...props.plan, view: { kind: "stratified", by: next } }
      : {
          ...props.plan,
          outcomeModelSpec: reconcileAnalysisOutcomeModel(props.plan.outcomeModelSpec, props.graph, props.plan, next),
          view: { ...props.plan.view, covariates: next }
        });
  };
  const updateCovariate = (nodeId: string, update: (current: AnalysisCovariateSpec) => AnalysisCovariateSpec) => {
    if (props.plan.view.kind !== "stratified" && props.plan.view.kind !== "adjusted") return;
    const next = planCovariates(props.plan).map((covariate) => covariate.nodeId === nodeId ? update(covariate) : covariate);
    props.onChange(props.plan.view.kind === "stratified"
      ? { ...props.plan, view: { kind: "stratified", by: next } }
      : { ...props.plan, view: { ...props.plan.view, covariates: next } });
  };

  return (
    <section className="analysis-plan-editor" aria-label="Analysis view">
      <div className="analysis-plan-mode" role="group" aria-label="Analysis view">
        <button type="button" className={props.plan.view.kind === "crude" ? "active" : ""} aria-pressed={props.plan.view.kind === "crude"} onClick={() => setKind("crude")}>Crude</button>
        <button type="button" className={props.plan.view.kind === "stratified" ? "active" : ""} aria-pressed={props.plan.view.kind === "stratified"} onClick={() => setKind("stratified")}>Stratify</button>
        <button type="button" className={props.plan.view.kind === "adjusted" ? "active" : ""} aria-pressed={props.plan.view.kind === "adjusted"} onClick={() => setKind("adjusted")}>Adjust</button>
        {(instrumentCandidates.length > 0 || props.plan.view.kind === "instrumental") && (
          <button type="button" className={props.plan.view.kind === "instrumental" ? "active" : ""} aria-pressed={props.plan.view.kind === "instrumental"} onClick={() => setKind("instrumental")}>IV</button>
        )}
      </div>

      {(props.plan.view.kind === "stratified" || props.plan.view.kind === "adjusted") && (
        <div className="analysis-control-picker">
          <div className="analysis-control-heading">
            <span>{props.plan.view.kind === "stratified" ? "Stratify by" : props.plan.modelSource === "canvas" ? "Graph adjustment set" : "Adjust for"}</span>
            <small>{covariates.length} selected</small>
          </div>
          {props.plan.modelSource === "canvas" && <small>Used for graph checks and strata. Model inputs are edited separately below.</small>}
          <div className="analysis-covariate-grid">
            {controls.map((node) => {
              const selected = covariates.some((item) => item.nodeId === node.id);
              return <button type="button" className={`node-name${selected ? " active" : ""}`} aria-pressed={selected} onClick={() => toggleCovariate(node.id)} key={node.id}>{nodeDisplayName(node)}</button>;
            })}
            {controls.length === 0 && <small>No observed non-endpoint variables are available.</small>}
          </div>
          <div className="analysis-representation-grid" role="group" aria-label="Variable representations">
          {covariates.map((covariate) => {
            const node = props.graph.nodes.find((candidate) => candidate.id === covariate.nodeId);
            if (!node || !canBin(node)) return null;
            const samples = props.simulation?.nodeStates[covariate.nodeId]?.empirical.samples.filter(Number.isFinite) ?? [];
            const domain = finiteDomain(samples);
            const setEncoding = (kind: "native" | "bins") => updateCovariate(covariate.nodeId, (current) => ({
              ...current,
              encoding: kind === "native"
                ? { kind: "native" }
                : {
                  kind: "bins",
                  cutpoints: current.encoding.kind === "bins" ? current.encoding.cutpoints : []
                }
            }));
            const cutpoints = covariate.encoding.kind === "bins" ? covariate.encoding.cutpoints : [];
            return (
              <details className="analysis-covariate-representation" key={covariate.nodeId}>
                <summary aria-label={`${nodeDisplayName(node)} representation`}><span className="node-name">{nodeDisplayName(node)}</span><strong>{covariate.encoding.kind === "bins" ? `${cutpoints.length + 1} bin${cutpoints.length ? "s" : ""}` : "native"}</strong></summary>
                <div className="analysis-representation-body">
                  <div className="analysis-representation-mode" role="group" aria-label={`${node.id} representation`}>
                    <button type="button" className={covariate.encoding.kind === "native" ? "active" : ""} aria-pressed={covariate.encoding.kind === "native"} onClick={() => setEncoding("native")}>Native</button>
                    <button type="button" className={covariate.encoding.kind === "bins" ? "active" : ""} aria-pressed={covariate.encoding.kind === "bins"} onClick={() => setEncoding("bins")}>Bins</button>
                  </div>
                  {covariate.encoding.kind === "native" && <small>Exact values · no automatic binning.</small>}
                  {covariate.encoding.kind === "bins" && (
                    <>
                      <small>Boundary values enter the upper bin. No splits means one stratum.</small>
                      <div className="analysis-cutpoints" aria-label={`${node.id} bin cutpoints`}>
                        {cutpoints.map((cutpoint, index) => (
                          <label key={index}>
                            <span>split {index + 1}</span>
                            <input
                              type="number"
                              aria-label={`${node.id} split ${index + 1}`}
                              value={cutpoint}
                              step="any"
                              onChange={(event) => {
                                const value = Number(event.target.value);
                                if (!Number.isFinite(value)) return;
                                updateCovariate(covariate.nodeId, (current) => ({
                                  ...current,
                                  encoding: { kind: "bins", cutpoints: [...new Set(cutpoints.map((candidate, candidateIndex) => candidateIndex === index ? value : candidate))].sort((a, b) => a - b) }
                                }));
                              }}
                            />
                            <button type="button" aria-label={`Remove split ${formatValue(cutpoint)}`} onClick={() => updateCovariate(covariate.nodeId, (current) => ({ ...current, encoding: { kind: "bins", cutpoints: cutpoints.filter((_, candidateIndex) => candidateIndex !== index) } }))}>×</button>
                          </label>
                        ))}
                      </div>
                      <div className="button-row">
                        <button type="button" disabled={!domain} onClick={() => domain && updateCovariate(covariate.nodeId, (current) => ({ ...current, encoding: { kind: "bins", cutpoints: [...new Set(defaultQuantileCuts(samples, domain, 4))] } }))}>Use quartiles</button>
                        <button type="button" disabled={!domain} onClick={() => domain && updateCovariate(covariate.nodeId, (current) => ({ ...current, encoding: { kind: "bins", cutpoints: [...cutpoints, midpointOfLargestInterval(cutpoints, domain)].sort((a, b) => a - b) } }))}>add split</button>
                      </div>
                      {!domain && <small>No varying finite values are available for automatic splits.</small>}
                    </>
                  )}
                </div>
              </details>
            );
          })}
          </div>
        </div>
      )}

      {props.plan.modelSource !== "canvas" && props.plan.view.kind !== "instrumental" && normalizeVariableModel(props.graph.nodes.find(node => node.id === props.plan.treatments[0])?.variable).valueType === "binary" && (
        <label className="analysis-instrument-picker analysis-propensity-setting">
          <span>Propensity smoothing</span>
          <input type="number" min="0" step="0.5" aria-label="Propensity smoothing pseudocount"
            value={props.plan.propensityPseudocount ?? 0}
            onChange={event => {
              const value = Number(event.target.value);
              if (Number.isFinite(value) && value >= 0) props.onChange({ ...props.plan, propensityPseudocount: value });
            }} />
          <small>Added count per arm in each covariate group. 0 = off.</small>
        </label>
      )}

      {props.plan.view.kind === "instrumental" && (
        <label className="analysis-instrument-picker">
          <span>Instrument</span>
          <select value={props.plan.view.instrument} onChange={(event) => props.onChange({ ...props.plan, view: { kind: "instrumental", instrument: event.target.value } })}>
            {instrumentCandidates.map((id) => <option value={id} key={id}>{shortNodeLabel(props.graph.nodes.find((node) => node.id === id)!)}</option>)}
          </select>
        </label>
      )}
      {badControls.map((warning) => <p className="analysis-plan-warning" key={warning}>⚠ {warning}</p>)}
    </section>
  );
}

function canBin(node: GraphModel["nodes"][number]): boolean {
  const valueType = normalizeVariableModel(node.variable).valueType;
  return valueType !== "binary" && valueType !== "categorical" && valueType !== "text";
}

function finiteDomain(samples: number[]): [number, number] | null {
  if (samples.length < 2) return null;
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  return Number.isFinite(min) && Number.isFinite(max) && min < max ? [min, max] : null;
}

function midpointOfLargestInterval(cutpoints: number[], domain: [number, number]): number {
  const boundaries = [domain[0], ...cutpoints.filter((cut) => cut > domain[0] && cut < domain[1]).sort((a, b) => a - b), domain[1]];
  let best: [number, number] = [boundaries[0]!, boundaries[1]!];
  for (let index = 1; index < boundaries.length - 1; index += 1) {
    const candidate: [number, number] = [boundaries[index]!, boundaries[index + 1]!];
    if (candidate[1] - candidate[0] > best[1] - best[0]) best = candidate;
  }
  return (best[0] + best[1]) / 2;
}

function planCovariates(plan: AnalysisPlan): AnalysisCovariateSpec[] {
  if (plan.view.kind === "stratified") return plan.view.by;
  if (plan.view.kind === "adjusted") return plan.view.covariates;
  return [];
}

function PairVariableSelect(props: {
  axis: "x" | "y";
  nodes: GraphModel["nodes"];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="pair-variable-select">
      <span className="screen-reader-only">{props.axis === "x" ? "exposure" : "outcome"} variable</span>
      <select aria-label={`${props.axis === "x" ? "exposure" : "outcome"} variable`} value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        {props.nodes.map((node) => <option value={node.id} key={node.id}>{shortNodeLabel(node)}</option>)}
      </select>
    </label>
  );
}
