import { useEffect, useRef, useState } from "react";
import { RESPONSE_LAW_OPTIONS } from "./generationSemantics";
import { displayNodeName } from "../../shared/labels";
import type {
  EditableStatisticalFamily,
  Expression,
  GraphEdge,
  GraphNode,
  ModelDocument,
  ParameterSpec,
  StatisticalFactorIntent,
  StatisticalModelIntent,
  StatisticalRelationIntent
} from "@nudagitty/core";
import {
  marginalFamilies,
  addStatisticalRelation,
  replaceStatisticalFactorFamily,
  replaceStatisticalRelationBasis,
  updateStatisticalParameter,
  updateStatisticalRelation
} from "@nudagitty/core";

const FAMILY_LABELS: Record<EditableStatisticalFamily, string> = {
  normal: "Normal · identity",
  student_t: "Student t · identity",
  laplace: "Laplace · identity",
  lognormal: "Lognormal · log location",
  bernoulli_logit: "Bernoulli · logit",
  poisson_log: "Poisson · log",
  gamma_log_mean: "Gamma · log mean",
  exponential_log_mean: "Exponential · log mean",
  beta_logit_mean: "Beta · logit mean",
  normal_mixture: "Two-component Normal mixture"
};

function allowedFamilies(node: GraphNode, hasRelations: boolean): EditableStatisticalFamily[] {
  const families = marginalFamilies(node.variable.valueType);
  return (families.length ? families : ["normal", "student_t", "laplace", "normal_mixture"] as EditableStatisticalFamily[])
    .filter(family => !hasRelations || family !== "normal_mixture");
}

function parameterIds(factor: StatisticalFactorIntent): string[] {
  const form = factor.form;
  if (!form) return [];
  if (form.kind === "normal_mixture") return [form.weightParameterId, form.meansParameterId, form.scalesParameterId];
  return [
    form.interceptParameterId,
    form.scaleParameterId,
    form.degreesOfFreedomParameterId,
    form.shapeParameterId,
    form.precisionParameterId
  ].filter((id): id is string => Boolean(id));
}

function workingValues(parameter: ParameterSpec): number[] {
  const value = parameter.fixed ?? parameter.initial ?? (parameter.size ? Array(parameter.size).fill(0) : 0);
  return Array.isArray(value) ? value : [value];
}

type EditablePriorFamily = "normal" | "student_t" | "lognormal" | "gamma" | "beta";

function priorFamilies(parameter: ParameterSpec): EditablePriorFamily[] {
  if (parameter.domain.kind === "unit_interval") return ["beta"];
  if (parameter.domain.kind === "positive") return ["lognormal", "gamma"];
  return ["normal", "student_t"];
}

function defaultPrior(parameter: ParameterSpec, family: EditablePriorFamily): NonNullable<ParameterSpec["prior"]> {
  const constant = (value: number) => ({ kind: "constant" as const, value });
  const application = parameter.size && parameter.size > 1 ? "iid" as const : "scalar" as const;
  if (family === "normal") return { application, distribution: { family, location: constant(0), scale: constant(10) } };
  if (family === "student_t") return { application, distribution: { family, degreesOfFreedom: constant(4), location: constant(0), scale: constant(5) } };
  if (family === "lognormal") return { application, distribution: { family, logLocation: constant(0), logScale: constant(1) } };
  if (family === "gamma") return { application, distribution: { family, shape: constant(2), rate: constant(1) } };
  return { application, distribution: { family: "beta", alpha: constant(2), beta: constant(2) } };
}

function priorConstants(prior: NonNullable<ParameterSpec["prior"]>): Array<{ label: string; value: number; set: (value: number) => NonNullable<ParameterSpec["prior"]> }> {
  const distribution = prior.distribution;
  const constantValue = (expression: Expression) => expression.kind === "constant" ? expression.value : 0;
  const constant = (value: number) => ({ kind: "constant" as const, value });
  if (distribution.family === "normal" || distribution.family === "laplace") return distribution.location.kind === "constant" && distribution.scale.kind === "constant" ? [
    { label: "location", value: constantValue(distribution.location), set: (value) => ({ ...prior, distribution: { ...distribution, location: constant(value) } }) },
    { label: "scale", value: constantValue(distribution.scale), set: (value) => ({ ...prior, distribution: { ...distribution, scale: constant(value) } }) }
  ] : [];
  if (distribution.family === "student_t") return distribution.degreesOfFreedom.kind === "constant" && distribution.location.kind === "constant" && distribution.scale.kind === "constant" ? [
    { label: "df", value: constantValue(distribution.degreesOfFreedom), set: (value) => ({ ...prior, distribution: { ...distribution, degreesOfFreedom: constant(value) } }) },
    { label: "location", value: constantValue(distribution.location), set: (value) => ({ ...prior, distribution: { ...distribution, location: constant(value) } }) },
    { label: "scale", value: constantValue(distribution.scale), set: (value) => ({ ...prior, distribution: { ...distribution, scale: constant(value) } }) }
  ] : [];
  if (distribution.family === "lognormal") return distribution.logLocation.kind === "constant" && distribution.logScale.kind === "constant" ? [
    { label: "log location", value: constantValue(distribution.logLocation), set: (value) => ({ ...prior, distribution: { ...distribution, logLocation: constant(value) } }) },
    { label: "log scale", value: constantValue(distribution.logScale), set: (value) => ({ ...prior, distribution: { ...distribution, logScale: constant(value) } }) }
  ] : [];
  if (distribution.family === "gamma") return distribution.shape.kind === "constant" && distribution.rate.kind === "constant" ? [
    { label: "shape", value: constantValue(distribution.shape), set: (value) => ({ ...prior, distribution: { ...distribution, shape: constant(value) } }) },
    { label: "rate", value: constantValue(distribution.rate), set: (value) => ({ ...prior, distribution: { ...distribution, rate: constant(value) } }) }
  ] : [];
  if (distribution.family === "beta") return distribution.alpha.kind === "constant" && distribution.beta.kind === "constant" ? [
    { label: "alpha", value: constantValue(distribution.alpha), set: (value) => ({ ...prior, distribution: { ...distribution, alpha: constant(value) } }) },
    { label: "beta", value: constantValue(distribution.beta), set: (value) => ({ ...prior, distribution: { ...distribution, beta: constant(value) } }) }
  ] : [];
  return [];
}

export function ParameterEditor(props: {
  parameter: ParameterSpec;
  showPrior?: boolean;
  compact?: boolean;
  onChange: (model: StatisticalModelIntent) => void;
  model: StatisticalModelIntent;
}) {
  const values = workingValues(props.parameter);
  const fixed = props.parameter.fixed !== undefined;
  const priorEntries = props.parameter.prior ? priorConstants(props.parameter.prior) : [];
  const updateValues = (next: number[]) => {
    const value = props.parameter.size ? next : next[0] ?? 0;
    props.onChange(updateStatisticalParameter(props.model, props.parameter.id, fixed
      ? { fixed: value, initial: undefined }
      : { initial: value, fixed: undefined }));
  };
  const changeMode = (nextFixed: boolean) => {
    const value = props.parameter.size ? values : values[0] ?? 0;
    props.onChange(updateStatisticalParameter(props.model, props.parameter.id, nextFixed
      ? { fixed: value, initial: undefined }
      : { initial: value, fixed: undefined }));
  };
  const inputs = <div className="stat-parameter-values">
        {values.map((value, index) => <input
          key={index}
          aria-label={`${props.parameter.label ?? props.parameter.id}${values.length > 1 ? ` ${index + 1}` : ""}`}
          type="number"
          step="any"
          value={Number.isFinite(value) ? value : 0}
          onChange={(event) => {
            const next = values.slice();
            next[index] = Number(event.target.value);
            updateValues(next);
          }}
        />)}
      </div>;
  return (
    <div className={`stat-parameter-row${props.compact ? " compact-parameter" : ""}`}>
      <div className="stat-parameter-heading">
        <label>{props.compact ? "Value" : props.parameter.label ?? props.parameter.id}</label>
        <select aria-label={`${props.parameter.label ?? props.parameter.id} authority`} value={fixed ? "fixed" : "estimate"} onChange={(event) => changeMode(event.target.value === "fixed")}>
          <option value="estimate">{props.compact ? "Estimate from data" : "estimate"}</option>
          <option value="fixed">{props.compact ? "Fix a value" : "fixed"}</option>
        </select>
      </div>
      {props.compact && !fixed ? <details className="stat-starting-value"><summary>Starting value</summary>{inputs}</details> : <>
        {!fixed && <span className="muted">Starting value{values.length > 1 ? "s" : ""} for fitting</span>}{inputs}
      </>}
      {props.showPrior !== false && <details className="stat-prior-editor">
        <summary>{props.parameter.prior ? `Prior · ${props.parameter.prior.distribution.family}` : fixed ? "Held fixed during fitting" : "Prior · None"}</summary>
        {!fixed && <>
          <label className="field">
            <span>prior family</span>
            <select aria-label={`${props.parameter.label ?? props.parameter.id} prior family`} value={props.parameter.prior?.distribution.family ?? "none"} onChange={(event) => {
              const family = event.target.value;
              props.onChange(updateStatisticalParameter(props.model, props.parameter.id, {
                prior: family === "none" ? undefined : defaultPrior(props.parameter, family as EditablePriorFamily)
              }));
            }}>
              <option value="none">none</option>
              {priorFamilies(props.parameter).map((family) => <option value={family} key={family}>{family}</option>)}
            </select>
          </label>
          {props.parameter.prior && priorEntries.length > 0 && <div className="stat-prior-values">
            {priorEntries.map((entry) => <label key={entry.label}>
              <span>{entry.label}</span>
              <input type="number" step="any" value={entry.value} onChange={(event) => props.onChange(updateStatisticalParameter(props.model, props.parameter.id, { prior: entry.set(Number(event.target.value)) }))} />
            </label>)}
          </div>}
          {props.parameter.prior && priorEntries.length === 0 && <small>Linked or expression-valued prior; inspect it in the advanced contract.</small>}
        </>}
      </details>}
    </div>
  );
}

/** Equation presentation of the existing factor; every control edits its own parameter block. */
export function StatisticalEquationEditor(props: {
  model: StatisticalModelIntent;
  factor: StatisticalFactorIntent;
  point?: Record<string, number[]> | null;
  showPrior?: boolean;
  onChange: (model: StatisticalModelIntent) => void;
  onSelectEdge?: (edgeId: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node) || !(event.target as Element).closest?.(".stat-equation-parameter")) setEditing(null);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setEditing(null); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape); };
  }, [editing]);
  const { factor, model } = props;
  const form = factor.form;
  if (!form) return <code>{factor.nodeId} ~ {factor.distribution.family}</code>;
  const cell = (id: string, symbol: string) => {
    const stored = model.parameters.find(p => p.id === id);
    if (!stored) return <span>?</span>;
    const point = props.point?.[id];
    // The popover starts from the displayed estimate; only the edited parameter is updated.
    const parameter = stored.fixed === undefined && point
      ? { ...stored, initial: stored.size ? point : point[0] } : stored;
    const fixed = parameter.fixed !== undefined;
    const fitted = !fixed && Boolean(props.point?.[id]);
    const values = workingValues(parameter);
    const value = fixed || fitted ? values.map(v => Number(v.toPrecision(6))).join(", ") : "?";
    const state = fixed ? "fixed" : fitted ? "fitted" : "free";
    const label = parameter.label ?? symbol;
    return <span className="eq-cell stat-equation-parameter" key={id}>
      <button type="button" className={`eq-num st-${fixed ? "authored" : fitted ? "fitted" : "not-learned"}`}
        aria-label={`Edit ${label}`} title={`${label} · ${state}`}
        onClick={() => setEditing(editing === id ? null : id)}>{value}</button>
      <small className="stat-equation-state">{state}</small>
      {editing === id && <div className="eq-pop" role="dialog" aria-label={`Edit ${label}`}>
        <ParameterEditor parameter={parameter} model={model} showPrior={props.showPrior} onChange={props.onChange} />
        <button type="button" onClick={() => setEditing(null)}>Done</button>
      </div>}
    </span>;
  };
  const relations = Object.values(model.relations ?? {}).filter(r => r.factorId === factor.id);
  const alias: Record<string, string> = { poisson_log: "poisson", gamma_log_mean: "gamma", exponential_log_mean: "exponential", beta_logit_mean: "beta" };
  const equation = form.kind === "normal_mixture" ? `${factor.nodeId} ~ w Normal(μ₁, σ₁) + (1 − w) Normal(μ₂, σ₂)`
    : RESPONSE_LAW_OPTIONS.find(option => option.id === (alias[form.family] ?? form.family))!.equation.replace(/^Y/, factor.nodeId);
  return <div className="eq-body stat-equation-body" ref={root} aria-label={`${factor.nodeId} model equation`}>
    <code className="stat-equation">{equation}</code>
    {form.kind === "linear_response" && <>
      <div className="eq-term"><span className="eq-lead">η =</span>{cell(form.interceptParameterId, "Intercept")}</div>
      {relations.flatMap(relation => relation.coefficientParameterIds.map((id, index) => <div className="eq-term" key={id}>
        <span className="eq-lead eq-op">+</span>{cell(id, `β${index + 1}`)}<span>×</span>
        <button type="button" className="eq-parent eq-parent-link" onClick={() => props.onSelectEdge?.(relation.edgeId)} disabled={!props.onSelectEdge}>
          {relation.basis.center ? `(${relation.sourceNodeId} − ${relation.basis.center})` : relation.sourceNodeId}{index === 1 ? "²" : ""}
        </button>
      </div>))}
    </>}
    {parameterIds(factor).filter(id => form.kind !== "linear_response" || id !== form.interceptParameterId).map(id => {
      const parameter = model.parameters.find(p => p.id === id);
      const symbol = form.kind === "normal_mixture" ? id === form.weightParameterId ? "w" : id === form.meansParameterId ? "μ₁, μ₂" : "σ₁, σ₂"
        : id === form.scaleParameterId ? form.family === "normal" ? "σ" : form.family === "lognormal" ? "σlog" : form.family === "laplace" ? "b" : "s"
        : id === form.shapeParameterId ? "k" : id === form.precisionParameterId ? "φ" : "ν";
      return <div className="eq-term eq-parameter" key={id}><span className="eq-lead">{symbol} =</span>{cell(id, symbol)}<span className="eq-parameter-meaning">{parameter?.label}</span></div>;
    })}
  </div>;
}

function factorEquation(factor: StatisticalFactorIntent, relations: StatisticalRelationIntent[]): string {
  if (factor.form?.kind === "normal_mixture") return `${factor.nodeId} ~ mixture of two Normal components`;
  if (factor.form?.kind !== "linear_response") return `${factor.nodeId} ~ ${factor.distribution.family}`;
  const conditional = relations.length > 0 ? ` | ${relations.map((relation) => relation.sourceNodeId).join(", ")}` : "";
  return `${factor.nodeId}${conditional} ~ ${FAMILY_LABELS[factor.form.family]}`;
}

export function GraphFactorEditor(props: {
  document: ModelDocument;
  node: GraphNode;
  defaultMean?: number;
  defaultSd?: number;
  onAdd: (nodeId: string) => void;
  onSelectEdge?: (edgeId: string) => void;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const model = props.document.dgp.statisticalModel;
  const factor = Object.values(model?.factors ?? {}).find((candidate) => candidate.nodeId === props.node.id);
  const attachment = props.document.data.attachments.find((candidate) => candidate.nodeId === props.node.id);
  const dataset = attachment ? props.document.data.datasets[attachment.datasetId] : undefined;
  const relations = factor ? Object.values(model?.relations ?? {}).filter((relation) => relation.factorId === factor.id) : [];
  return (
    <div className="graph-factor-editor">
      {attachment && <div className="stat-observation-row"><span>Observed as</span><strong>{dataset?.name ?? attachment.datasetId} · {attachment.column}</strong></div>}
      {!factor || !model ? (
        <div className="generation-regime-card statistical-factor-empty">
          <div className="generation-regime-summary">
            <strong>No probability law yet</strong>
            <span>The graph has a variable, but no likelihood or generative factor for it.</span>
          </div>
          <button type="button" className="generation-fit" onClick={() => props.onAdd(props.node.id)}>Add probability law</button>
        </div>
      ) : !factor.form ? (
        <div className="generation-regime-card statistical-factor-regime">
          <div className="generation-regime-summary">
            <strong>{factorEquation(factor, relations)}</strong>
            <span>Advanced expression factor. Edit its complete contract from Fit model.</span>
          </div>
        </div>
      ) : (
        <div className="stat-factor-form">
          <code className="stat-equation">{factorEquation(factor, relations)}</code>
          <label className="field compact-source-row">
            <span>response family + link</span>
            <select
              aria-label={`${props.node.id} probability family`}
              value={factor.form.kind === "normal_mixture" ? "normal_mixture" : factor.form.family}
              onChange={(event) => props.onChange(replaceStatisticalFactorFamily(model, props.node.id, event.target.value as EditableStatisticalFamily, {
                mean: props.defaultMean,
                sd: props.defaultSd
              }))}
            >
              {allowedFamilies(props.node, relations.length > 0).map((family) => <option value={family} key={family}>{FAMILY_LABELS[family]}</option>)}
            </select>
          </label>
          <StatisticalEquationEditor model={model} factor={factor}
            point={Object.assign({}, ...(props.document.scenario.runBindings ?? []).map(binding => binding.point ?? {}))}
            onChange={props.onChange} onSelectEdge={props.onSelectEdge} />
        </div>
      )}
    </div>
  );
}

export function StatisticalRelationEditor(props: {
  document: ModelDocument;
  edge: GraphEdge;
  onChange: (model: StatisticalModelIntent) => void;
  onFit?: () => void;
}) {
  const [contextParameter, setContextParameter] = useState<string | null>(null);
  const model = props.document.dgp.statisticalModel;
  const realization = props.document.dgp.edgeRealizations[props.edge.id];
  const factor = Object.values(model?.factors ?? {}).find((candidate) => candidate.nodeId === props.edge.target);
  const relation = model?.relations?.[props.edge.id];
  if (!relation && realization?.kind !== "equation") return null;
  if (!model || !factor) return (
    <div className="selection-editor-block statistical-relation-editor">
      <strong>Statistical relation</strong>
      <p className="muted">Define a probability law on {props.edge.target} first; this arrow can then own one term in its predictor.</p>
    </div>
  );
  if (!relation) return (
    <div className="selection-editor-block statistical-relation-editor">
      <strong>Statistical relation</strong>
      {factor.form?.kind === "linear_response" ? <>
        <p className="muted">This arrow is not currently part of {props.edge.target}&rsquo;s predictor.</p>
        <button type="button" onClick={() => props.onChange(addStatisticalRelation(model, props.edge))}>Add predictor term</button>
      </> : <p className="muted">The target uses an advanced expression; its terms are edited in the complete contract.</p>}
    </div>
  );
  const coefficients = relation.coefficientParameterIds.flatMap((id) => {
    const parameter = model.parameters.find((candidate) => candidate.id === id);
    return parameter ? [parameter] : [];
  });
  const label = (id: string) => displayNodeName(props.document.graph.nodes.find(node => node.id === id)?.label || id);
  const point = Object.assign({}, ...(props.document.scenario.runBindings ?? []).map(binding => binding.point ?? {})) as Record<string, number[]>;
  const parameterRow = (parameter: ParameterSpec, symbol: string) => {
    const fixed = parameter.fixed !== undefined;
    const fitted = !fixed && Boolean(point[parameter.id]);
    const displayed = fitted ? { ...parameter, initial: parameter.size ? point[parameter.id] : point[parameter.id]![0] } : parameter;
    const value = fixed || fitted ? workingValues(displayed).map(v => Number(v.toPrecision(5))).join(", ") : "?";
    return <details className="sem-row sem-parameter" key={parameter.id}>
      <summary><span>{symbol}</span><span>{value} <small>· {fixed ? "fixed" : fitted ? "fitted" : "estimate"}</small></span></summary>
      <ParameterEditor compact parameter={displayed} model={model} onChange={props.onChange} />
    </details>;
  };
  const form = factor.form;
  const relations = Object.values(model.relations ?? {}).filter(r => r.factorId === factor.id);
  const aliases: Record<string, string> = { poisson_log: "poisson", gamma_log_mean: "gamma", exponential_log_mean: "exponential", beta_logit_mean: "beta" };
  const law = form?.kind === "linear_response" ? RESPONSE_LAW_OPTIONS.find(option => option.id === (aliases[form.family] ?? form.family)) : undefined;
  const context = contextParameter ? model.parameters.find(parameter => parameter.id === contextParameter) : undefined;
  const term = (r: StatisticalRelationIntent) => {
    const x = r.basis.center ? `(${label(r.sourceNodeId)} − ${r.basis.center})` : label(r.sourceNodeId);
    return r.basis.kind === "quadratic" ? `β₁ ${x} + β₂ ${x}²` : `β ${x}`;
  };
  return (
    <div className="sem-relation-editor">
      <div className="stat-equation sem-equation" aria-label={`${props.edge.target} model equation`}>
        <div>{law?.equation.replace(/^Y/, label(props.edge.target)) ?? factorEquation(factor, relations)}</div>
        <div>η = {form?.kind === "linear_response" ? <button type="button" aria-label="Edit intercept" onClick={() => setContextParameter(contextParameter === form.interceptParameterId ? null : form.interceptParameterId)}>α</button> : "α"}
          {relations.map(r => <span key={r.edgeId}> + {r.edgeId === relation.edgeId ? <mark>{term(r)}</mark> : `f(${label(r.sourceNodeId)})`}</span>)}
        </div>
      </div>
      {context && <div className="sem-row"><div className="sem-row-content">
        <ParameterEditor compact parameter={point[context.id] && context.fixed === undefined ? { ...context, initial: point[context.id]![0] } : context} model={model} onChange={props.onChange} />
        <button type="button" onClick={() => setContextParameter(null)}>Done</button>
      </div></div>}
      <details className="sem-row sem-form">
        <summary><span>Form</span><span>{relation.basis.kind === "linear" ? "Linear" : "Quadratic"}</span></summary>
        <div className="sem-row-content">
        <select aria-label={`${props.edge.id} statistical basis`} value={relation.basis.kind} onChange={(event) => props.onChange(replaceStatisticalRelationBasis(model, props.edge.id, event.target.value as "linear" | "quadratic"))}>
          <option value="linear">Linear · βA</option>
          <option value="quadratic">Quadratic · β₁A + β₂A²</option>
          <option value="saturating" disabled>Saturating · not implemented for this law</option>
          <option value="threshold" disabled>Threshold · not implemented for this law</option>
        </select>
        <label className="field"><span>Center {label(props.edge.source)}</span>
        <input aria-label={`${props.edge.id} center`} type="number" step="any" value={relation.basis.center} onChange={(event) => props.onChange(updateStatisticalRelation(model, {
          ...relation,
          basis: { ...relation.basis, center: Number(event.target.value) }
        }))} />
        </label>
        </div>
      </details>
      {coefficients.map((parameter, index) => parameterRow(parameter, coefficients.length === 1 ? "β" : index === 0 ? "β₁" : "β₂"))}
      {props.onFit && <button type="button" className="generation-fit" onClick={props.onFit}>Fit {label(props.edge.target)}’s model</button>}
    </div>
  );
}
