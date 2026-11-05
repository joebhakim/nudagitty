import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useWorkbenchStore } from "../../app/state/workbenchStore";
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
  updateStatisticalRelation,
  relationSemantics
} from "@nudagitty/core";

const FAMILY_LABELS: Record<EditableStatisticalFamily, string> = {
  normal: "Normal",
  student_t: "Student t",
  laplace: "Laplace",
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

const EMPTY_VIEW = { expanded: [] as string[], query: "" };
const subscript = (n: number) => String(n).replace(/\d/g, digit => "₀₁₂₃₄₅₆₇₈₉"[Number(digit)]!);

/** One editor for the complete target model, whether reached from a variable or an arrow. */
export function StatisticalEquationEditor(props: {
  model: StatisticalModelIntent;
  factor: StatisticalFactorIntent;
  point?: Record<string, number[]> | null;
  showPrior?: boolean;
  viewKey?: string;
  nodes?: GraphNode[];
  familyControl?: ReactNode;
  selectedEdgeId?: string;
  arrowControls?: (relation: StatisticalRelationIntent) => ReactNode;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const { model, factor } = props;
  const key = props.viewKey ?? factor.id;
  const view = useWorkbenchStore(state => state.modelEditorViews[key] ?? EMPTY_VIEW);
  const setView = useWorkbenchStore(state => state.setModelEditorView);
  const list = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLDetailsElement>(null);
  const revealed = useRef<string | undefined>(undefined);
  const label = (id: string) => displayNodeName(props.nodes?.find(node => node.id === id)?.label ?? id);
  const relations = Object.values(model.relations ?? {}).filter(relation => relation.factorId === factor.id);
  const coefficientIds = relations.flatMap(relation => relation.coefficientParameterIds);
  const beta = (id: string) => coefficientIds.length === 1 ? "β" : `β${subscript(coefficientIds.indexOf(id) + 1)}`;
  useEffect(() => {
    if (!props.selectedEdgeId) return;
    const current = useWorkbenchStore.getState().modelEditorViews[key] ?? EMPTY_VIEW;
    setView(key, { query: "", expanded: [...new Set([...current.expanded, props.selectedEdgeId])] });
  }, [key, props.selectedEdgeId, setView]);
  useEffect(() => {
    if (!props.selectedEdgeId || revealed.current === props.selectedEdgeId || !selectedRow.current?.open || !list.current) return;
    list.current.scrollTop = Math.max(0, selectedRow.current.offsetTop - 4);
    revealed.current = props.selectedEdgeId;
  }, [props.selectedEdgeId, view]);
  const toggle = (id: string, open: boolean) => {
    if (view.expanded.includes(id) === open) return;
    setView(key, { ...view, expanded: open ? [...view.expanded, id] : view.expanded.filter(item => item !== id) });
  };
  const parameterState = (id: string) => {
    const stored = model.parameters.find(parameter => parameter.id === id);
    if (!stored) return null;
    const point = props.point?.[id];
    const fixed = stored.fixed !== undefined;
    const fitted = !fixed && Boolean(point);
    const parameter = fitted ? { ...stored, initial: stored.size ? point : point![0] } : stored;
    return { parameter, status: fixed ? "fixed" : fitted ? "fitted" : "estimate",
      value: fixed || fitted ? workingValues(parameter).map(value => Number(value.toPrecision(5))).join(", ") : "?" };
  };
  const parameterRow = (id: string, name: string) => {
    const state = parameterState(id);
    if (!state) return null;
    return <details className="sem-row sem-parameter" key={id} data-parameter-id={id}
      open={view.expanded.includes(id)} onToggle={event => toggle(id, event.currentTarget.open)}>
      <summary><span>{name}</span><span>{state.value} <small>· {state.status}</small></span></summary>
      <ParameterEditor compact parameter={state.parameter} model={model} showPrior={props.showPrior} onChange={props.onChange} />
    </details>;
  };
  const form = factor.form;
  const conditional = relations.length > 0;
  const interceptSymbol = form?.kind === "linear_response" && ["normal", "student_t", "laplace"].includes(form.family) && !conditional ? "μ" : "α";
  const term = (relation: StatisticalRelationIntent) => {
    const x = relation.basis.center ? `(${label(relation.sourceNodeId)} − ${relation.basis.center})` : label(relation.sourceNodeId);
    return relation.coefficientParameterIds.map((id, index) => `${beta(id)}·${x}${index === 1 ? "²" : ""}`).join(" + ");
  };
  const fullPredictor = [interceptSymbol, ...relations.map(term)].join(" + ");
  const predictor = relations.length > 3 ? `${interceptSymbol} + parent contributions` : fullPredictor;
  const equation = form?.kind === "normal_mixture" ? "w Normal(μ₁, σ₁) + (1 − w) Normal(μ₂, σ₂)"
    : form?.kind !== "linear_response" ? "Custom expression"
    : ({ normal: `mean = ${predictor}; SD = σ`, student_t: `location = ${predictor}; scale = s; df = ν`,
      laplace: `location = ${predictor}; scale = b`, lognormal: `log location = ${predictor}; log SD = σlog`,
      bernoulli_logit: `probability = logistic(${predictor})`, poisson_log: `mean = exp(${predictor})`,
      gamma_log_mean: `mean = exp(${predictor}); shape = k`, exponential_log_mean: `mean = exp(${predictor})`,
      beta_logit_mean: `mean = logistic(${predictor}); precision = φ` })[form.family];
  const interceptName = form?.kind !== "linear_response" ? "" : conditional ? "Intercept α"
    : ({ normal: "Mean μ", student_t: "Location μ", laplace: "Location μ", lognormal: "Log location α",
      bernoulli_logit: "Log odds α", poisson_log: "Log mean α", gamma_log_mean: "Log mean α",
      exponential_log_mean: "Log mean α", beta_logit_mean: "Logit mean α" })[form.family];
  const filtered = relations.filter(relation => label(relation.sourceNodeId).toLowerCase().includes(view.query.trim().toLowerCase()));
  return <div className="shared-model-editor" aria-label={`Model for ${label(factor.nodeId)}`}>
    <div className="shared-model-heading"><strong>Model for {label(factor.nodeId)}</strong>{!conditional && <small>No parents</small>}</div>
    <div className="shared-model-equation" aria-label={`${factor.nodeId} model equation`}>
      <div className="shared-model-family"><span>{label(factor.nodeId)} ~</span>{props.familyControl ?? <span>{form?.kind === "normal_mixture" ? FAMILY_LABELS.normal_mixture : form ? FAMILY_LABELS[form.family] : factor.distribution.family}</span>}</div>
      <code>{equation}</code>
      {relations.length > 3 && <details className="full-model-equation"><summary>Full predictor</summary><code>{fullPredictor}</code></details>}
    </div>
    {form?.kind === "linear_response" && parameterRow(form.interceptParameterId, interceptName)}
    {conditional && <section className="model-parents" aria-label="Parent contributions">
      <div className="model-parents-heading"><strong>Parents · {relations.length}</strong>
        {relations.length > 6 && <input type="search" aria-label="Find parent" placeholder="Find parent…" value={view.query}
          onChange={event => setView(key, { ...view, query: event.target.value })} />}
      </div>
      <div className="model-parent-list" ref={list}>
        {filtered.map(relation => {
          const state = parameterState(relation.coefficientParameterIds[0]!);
          const focused = relation.edgeId === props.selectedEdgeId;
          return <details key={relation.edgeId} data-edge-id={relation.edgeId} ref={focused ? selectedRow : undefined}
            className={`sem-row model-parent${focused ? " focused-contribution" : ""}`}
            open={view.expanded.includes(relation.edgeId)} onToggle={event => toggle(relation.edgeId, event.currentTarget.open)}>
            <summary><span className="model-parent-name" title={label(relation.sourceNodeId)}>{label(relation.sourceNodeId)}</span>
              <span>{relation.basis.kind === "linear" ? "Linear" : "Quadratic"}</span>
              <span>{relation.coefficientParameterIds.length > 1 ? `${relation.coefficientParameterIds.length} coefficients` : <>{state?.value ?? "?"} <small>· {state?.status ?? "estimate"}</small></>}</span>
            </summary>
            <div className="sem-row-content">
              <label className="field"><span>Form</span><select aria-label={`${relation.edgeId} contribution form`} value={relation.basis.kind}
                onChange={event => props.onChange(replaceStatisticalRelationBasis(model, relation.edgeId, event.target.value as "linear" | "quadratic"))}>
                <option value="linear">Linear</option><option value="quadratic">Quadratic</option>
                <option value="saturating" disabled>Saturating · not implemented</option><option value="threshold" disabled>Threshold · not implemented</option>
              </select></label>
              <label className="field"><span>Center {label(relation.sourceNodeId)}</span>
                <input aria-label={`${relation.edgeId} center`} type="number" step="any" value={relation.basis.center}
                  onChange={event => props.onChange(updateStatisticalRelation(model, { ...relation, basis: { ...relation.basis, center: Number(event.target.value) } }))} />
              </label>
              {relation.coefficientParameterIds.map(id => parameterRow(id, `Coefficient ${beta(id)}`))}
              {props.arrowControls?.(relation)}
            </div>
          </details>;
        })}
        {!filtered.length && <p className="muted">No matching parents. All {relations.length} remain in the model.</p>}
      </div>
    </section>}
    {parameterIds(factor).filter(id => form?.kind !== "linear_response" || id !== form.interceptParameterId).map(id => {
      const name = form?.kind === "normal_mixture" ? id === form.weightParameterId ? "Mixture weight w" : id === form.meansParameterId ? "Means μ₁, μ₂" : "SDs σ₁, σ₂"
        : form?.kind !== "linear_response" ? id : id === form.scaleParameterId
        ? form.family === "normal" ? conditional ? "Residual SD σ" : "SD σ" : form.family === "lognormal" ? "Log SD σlog" : form.family === "laplace" ? "Scale b" : "Scale s"
        : id === form.shapeParameterId ? "Shape k" : id === form.precisionParameterId ? "Precision φ" : "Degrees of freedom ν";
      return parameterRow(id, name);
    })}
  </div>;
}

export function GraphFactorEditor(props: {
  document: ModelDocument;
  node: GraphNode;
  defaultMean?: number;
  defaultSd?: number;
  onAdd?: (nodeId: string) => void;
  selectedEdgeId?: string;
  onFit?: () => void;
  onRelationSemantics?: (edgeId: string, statistical: boolean, causal: boolean) => void;
  onDeleteEdge?: (edgeId: string) => void;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const model = props.document.dgp.statisticalModel;
  const factor = Object.values(model?.factors ?? {}).find(candidate => candidate.nodeId === props.node.id);
  const label = displayNodeName(props.node.label || props.node.id);
  if (!factor || !model) return <div className="shared-model-editor">
    <strong>Model for {label}</strong><p className="muted">No distribution specified.</p>
    {props.onAdd && <button type="button" onClick={() => props.onAdd!(props.node.id)}>Specify model…</button>}
  </div>;
  const relations = Object.values(model.relations ?? {}).filter(relation => relation.factorId === factor.id);
  const missingRelation = props.selectedEdgeId && !model.relations?.[props.selectedEdgeId]
    ? props.document.graph.edges.find(edge => edge.id === props.selectedEdgeId) : undefined;
  return <div className="graph-factor-editor">
    <StatisticalEquationEditor model={model} factor={factor} nodes={props.document.graph.nodes}
      viewKey={`${props.document.id}:${props.node.id}`} selectedEdgeId={props.selectedEdgeId}
      arrowControls={props.onRelationSemantics || props.onDeleteEdge ? relation => {
        const semantics = relationSemantics(props.document, relation.edgeId);
        const assertion = props.document.metadata.causal.edgeAssertions[relation.edgeId];
        const note = assertion?.note;
        const sources = assertion?.sourceIds.map(id => props.document.metadata.sources.find(source => source.id === id)?.label ?? id) ?? [];
        return <details className="model-arrow-settings"><summary>Arrow settings</summary>
          {props.onRelationSemantics && <div className="edge-meaning-row"><span>Meaning</span><div role="group" aria-label="Arrow meaning">
            {[false, true].map(causal => <button type="button" key={String(causal)} aria-pressed={semantics.causal === causal}
              onClick={() => { if (causal !== semantics.causal) props.onRelationSemantics!(relation.edgeId, true, causal); }}>{causal ? "Causal" : "Statistical"}</button>)}
          </div></div>}
          {note && !["Causal interpretation chosen explicitly in the workbench.", "Arrow added in the workbench; numerical parameter authority is tracked separately."].includes(note) && <p>{note}</p>}
          {sources.length > 0 && <p>Sources: {sources.join(", ")}</p>}
          {props.onDeleteEdge && <button type="button" onClick={() => props.onDeleteEdge!(relation.edgeId)}>Delete arrow</button>}
        </details>;
      } : undefined}
      point={Object.assign({}, ...(props.document.scenario.runBindings ?? []).map(binding => binding.point ?? {}))}
      onChange={props.onChange} familyControl={factor.form && <select aria-label={`${props.node.id} distribution`}
        value={factor.form.kind === "normal_mixture" ? "normal_mixture" : factor.form.family}
        onChange={event => props.onChange(replaceStatisticalFactorFamily(model, props.node.id, event.target.value as EditableStatisticalFamily, {
          mean: props.defaultMean, sd: props.defaultSd
        }))}>
        {allowedFamilies(props.node, relations.length > 0).map(family => <option value={family} key={family}>{FAMILY_LABELS[family]}</option>)}
      </select>} />
    {!factor.form && <p className="muted">Custom expression. Edit it in Fit model → Settings.</p>}
    {missingRelation && factor.form?.kind === "linear_response" && <button type="button" onClick={() => props.onChange(addStatisticalRelation(model, missingRelation))}>Add contribution from {displayNodeName(missingRelation.source)}</button>}
    {props.onFit && props.document.data.attachments.some(attachment => attachment.nodeId === props.node.id) &&
      <button type="button" className="generation-fit" onClick={props.onFit}>Fit {label}…</button>}
  </div>;
}

export function StatisticalRelationEditor(props: {
  document: ModelDocument;
  edge: GraphEdge;
  onChange: (model: StatisticalModelIntent) => void;
  onFit?: () => void;
  onAdd?: (nodeId: string) => void;
  onRelationSemantics?: (edgeId: string, statistical: boolean, causal: boolean) => void;
  onDeleteEdge?: (edgeId: string) => void;
}) {
  const target = props.document.graph.nodes.find(node => node.id === props.edge.target);
  return target ? <GraphFactorEditor document={props.document} node={target} selectedEdgeId={props.edge.id}
    onChange={props.onChange} onFit={props.onFit} onAdd={props.onAdd}
    onRelationSemantics={props.onRelationSemantics} onDeleteEdge={props.onDeleteEdge} /> : null;
}
