import { useEffect, useRef, useState } from "react";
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
  setStatisticalJointTerm,
  setStatisticalFactorMarginal,
  removeStatisticalRelation,
  materializeStatisticalModel,
  suppliedModelParameters,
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
  if (node.variable.valueType === "categorical") return [];
  const families = marginalFamilies(node.variable.valueType);
  return (families.length ? families : ["normal", "student_t", "laplace", "normal_mixture"] as EditableStatisticalFamily[])
    .filter(family => !hasRelations || family !== "normal_mixture");
}

function parameterIds(factor: StatisticalFactorIntent): string[] {
  const form = factor.form;
  if (!form) return factor.distribution.family === "categorical"
    ? [...new Set(factor.distribution.probabilities.flatMap(expression => expression.kind === "parameter" ? [expression.parameterId] : []))] : [];
  if (form.kind === "normal_mixture") return [form.weightParameterId, form.meansParameterId, form.scalesParameterId];
  return [
    form.interceptParameterId,
    form.scaleParameterId,
    form.degreesOfFreedomParameterId,
    form.shapeParameterId,
    form.precisionParameterId
  ].filter((id): id is string => Boolean(id));
}

function categoricalProbabilities(model: StatisticalModelIntent, factor: StatisticalFactorIntent): ParameterSpec | undefined {
  if (factor.distribution.family !== "categorical" || factor.conditionalOn.length) return;
  const expressions = factor.distribution.probabilities;
  const first = expressions[0];
  if (first?.kind !== "parameter") return;
  const parameter = model.parameters.find(p => p.id === first.parameterId);
  if (parameter?.domain.kind !== "simplex" || parameter.size !== expressions.length) return;
  return expressions.every((expression, index) => expression.kind === "parameter" && expression.parameterId === parameter.id
    && expression.index?.kind === "constant" && expression.index.value === index) ? parameter : undefined;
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

type ParameterEditorProps = {
  parameter: ParameterSpec;
  valueLabels?: string[];
  generator?: boolean;
  showPrior?: boolean;
  compact?: boolean;
  hideAuthority?: boolean;
  onChange: (model: StatisticalModelIntent) => void;
  model: StatisticalModelIntent;
};

function CommittedNumberInput({ value, label, onCommit }: { value: number; label: string; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  return <input aria-label={label} type="number" step="any" value={draft} onChange={event => setDraft(event.target.value)}
    onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={() => {
      const next = Number(draft);
      if (!draft.trim() || !Number.isFinite(next)) { setDraft(String(value)); return; }
      if (next !== value) onCommit(next);
    }} />;
}

function GeneratorParameterEditor(props: ParameterEditorProps) {
  const { parameter } = props;
  const strings = () => parameter.fixed === undefined ? Array<string>(parameter.size ?? 1).fill("")
    : (Array.isArray(parameter.fixed) ? parameter.fixed : [parameter.fixed]).map(String);
  const signature = JSON.stringify([parameter.id, parameter.size, parameter.fixed]);
  const committed = useRef(signature);
  const [draft, setDraft] = useState(strings);
  useEffect(() => {
    if (committed.current === signature) return;
    committed.current = signature;
    setDraft(strings());
  }, [signature]);
  return <div className="stat-parameter-row compact-parameter">
    <div className="stat-parameter-heading"><label>Value</label></div>
    <div className="stat-parameter-values">{draft.map((value, index) => <label key={index}>{props.valueLabels?.[index] && <span>{props.valueLabels[index]}</span>}<input type="number" step="any"
      aria-label={`${parameter.label ?? parameter.id}${props.valueLabels?.[index] ? ` · ${props.valueLabels[index]}` : draft.length > 1 ? ` ${index + 1}` : ""}`}
      placeholder="?" value={value} onChange={event => {
        const next = draft.slice();
        next[index] = event.target.value;
        setDraft(next);
      }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={() => {
        const values = draft.map(Number);
        const fixed = draft.every(entry => entry.trim() !== "") && values.every(Number.isFinite)
          ? parameter.size ? values : values[0] : undefined;
        // Partial vectors stay in the editor; they cannot become a supplied generator value.
        if (JSON.stringify(parameter.fixed) === JSON.stringify(fixed)) return;
        committed.current = JSON.stringify([parameter.id, parameter.size, fixed]);
        props.onChange(updateStatisticalParameter(props.model, parameter.id, { fixed, initial: undefined }));
      }} /></label>)}</div>
  </div>;
}

export function ParameterEditor(props: ParameterEditorProps) {
  if (props.generator) return <GeneratorParameterEditor {...props} />;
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
    {values.map((value, index) => <label key={index}>{props.valueLabels?.[index] && <span>{props.valueLabels[index]}</span>}
      <CommittedNumberInput label={`${props.parameter.label ?? props.parameter.id}${props.valueLabels?.[index] ? ` · ${props.valueLabels[index]}` : values.length > 1 ? ` ${index + 1}` : ""}`}
        value={value} onCommit={value => { const next = values.slice(); next[index] = value; updateValues(next); }} />
    </label>)}
  </div>;
  return (
    <div className={`stat-parameter-row${props.compact ? " compact-parameter" : ""}`}>
      {!props.hideAuthority && <div className="stat-parameter-heading">
        <label>{props.compact ? "Value" : props.parameter.label ?? props.parameter.id}</label>
        <select aria-label={`${props.parameter.label ?? props.parameter.id} authority`} value={fixed ? "fixed" : "estimate"} onChange={(event) => changeMode(event.target.value === "fixed")}>
          <option value="estimate">{props.compact ? "Estimate" : "estimate"}</option>
          <option value="fixed">{props.compact ? "Fixed" : "fixed"}</option>
        </select>
      </div>}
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
  generator?: boolean;
  point?: Record<string, number[]> | null;
  showPrior?: boolean;
  viewKey?: string;
  nodes?: GraphNode[];
  familyControl?: ReactNode;
  selectedEdgeId?: string;
  parentIds?: string[];
  arrowControls?: (relation: StatisticalRelationIntent) => ReactNode;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const { model, factor } = props;
  const probabilities = categoricalProbabilities(model, factor);
  const categories = probabilities ? Array.from({ length: probabilities.size! }, (_, index) =>
    props.nodes?.find(node => node.id === factor.nodeId)?.variable.categories[index] ?? String(index)) : undefined;
  const key = props.viewKey ?? factor.id;
  const view = useWorkbenchStore(state => state.modelEditorViews[key] ?? EMPTY_VIEW);
  const setView = useWorkbenchStore(state => state.setModelEditorView);
  const list = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLDetailsElement>(null);
  const revealed = useRef<string | undefined>(undefined);
  const label = (id: string) => displayNodeName(props.nodes?.find(node => node.id === id)?.label ?? id);
  const relations = Object.values(model.relations ?? {}).filter(relation => relation.factorId === factor.id);
  const jointTerms = factor.jointTerms ?? [];
  const coefficientIds = [...relations.flatMap(relation => relation.coefficientParameterIds), ...jointTerms.map(t => t.coefficientParameterId)];
  const [jointParents, setJointParents] = useState<string[]>([]);
  const [jointForm, setJointForm] = useState<"product" | "sine_product">("product");
  useEffect(() => { setJointParents([]); }, [key]);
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
    return { parameter, status: fixed ? "fixed" : fitted ? "fitted" : props.generator ? "unspecified" : "estimate",
      value: fixed || fitted ? workingValues(parameter).map(value => Number(value.toPrecision(5))).join(", ") : "?" };
  };
  const parameterRow = (id: string, name: string) => {
    const state = parameterState(id);
    if (!state) return null;
    return <details className="sem-row sem-parameter" key={id} data-parameter-id={id}
      data-model-part={factor.form?.kind === "linear_response" && id !== factor.form.interceptParameterId && parameterIds(factor).includes(id) ? "noise" : undefined}
      open={view.expanded.includes(id)} onToggle={event => toggle(id, event.currentTarget.open)}>
      <summary><span title={name}>{name.split(" ").at(-1)}</span>
        {!props.generator && <select aria-label={`${state.parameter.label ?? id} authority`} value={state.parameter.fixed !== undefined ? "fixed" : "estimate"}
          onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} onChange={event => {
            const value = state.parameter.size ? workingValues(state.parameter) : workingValues(state.parameter)[0]!;
            props.onChange(updateStatisticalParameter(model, id, event.target.value === "fixed" ? { fixed: value, initial: undefined } : { fixed: undefined, initial: value }));
          }}><option value="estimate">Estimate</option><option value="fixed">Fixed</option></select>}
        <span>{state.value}{state.status === "fitted" && <small> · fitted</small>}{props.generator && state.status === "unspecified" && <small> · unspecified</small>}</span>
      </summary>
      <ParameterEditor compact hideAuthority generator={props.generator} parameter={state.parameter} model={model} showPrior={props.showPrior}
        valueLabels={id === probabilities?.id ? categories : undefined} onChange={props.onChange} />
    </details>;
  };
  const form = factor.form;
  const conditional = factor.conditionalOn.length > 0;
  const interceptSymbol = form?.kind === "linear_response" && ["normal", "student_t", "laplace"].includes(form.family) && !conditional ? "μ" : "α";
  const term = (relation: StatisticalRelationIntent) => {
    const x = relation.basis.center ? `(${label(relation.sourceNodeId)} − ${relation.basis.center})` : label(relation.sourceNodeId);
    return relation.coefficientParameterIds.map((id, index) => `${beta(id)}·${x}${index === 1 || relation.basis.kind === "square" ? "²" : ""}`).join(" + ");
  };
  const jointLabel = (term: typeof jointTerms[number]) => term.form === "sine_product"
    ? `sin(π·${term.sourceNodeIds.map(label).join("·")})` : term.sourceNodeIds.map(label).join("·");
  const activeRelations = factor.omitParents ? [] : relations;
  const activeJointTerms = factor.omitParents ? [] : jointTerms;
  const ParentContainer = factor.omitParents ? "details" : "div";
  const fullPredictor = [interceptSymbol, ...activeRelations.map(term), ...activeJointTerms.map(t => `${beta(t.coefficientParameterId)}·${jointLabel(t)}`)].join(" + ");
  const predictor = activeRelations.length > 3 ? `${interceptSymbol} + parent contributions` : fullPredictor;
  const equation = probabilities ? `p = [${categories!.map(category => `P(${category})`).join(", ")}]; Σp = 1`
    : form?.kind === "normal_mixture" ? "w Normal(μ₁, σ₁) + (1 − w) Normal(μ₂, σ₂)"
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
    <div className="shared-model-equation" data-model-part="response" aria-label={`${factor.nodeId} model equation`}>
      <div className="shared-model-family"><span>{label(factor.nodeId)} ~</span>{props.familyControl ?? <span>{form?.kind === "normal_mixture" ? FAMILY_LABELS.normal_mixture : form ? FAMILY_LABELS[form.family] : factor.distribution.family}</span>}</div>
      <code>{equation}</code>
      {activeRelations.length > 3 && <details className="full-model-equation"><summary>Full predictor</summary><code>{fullPredictor}</code></details>}
      {form && (conditional || factor.omitParents || Boolean(props.parentIds?.length)) && <div className="model-conditioning">
        <span>{factor.omitParents ? "Marginal · parents not used" : "Conditional on parents"}</span>
        <button type="button" disabled={factor.omitParents && form.kind === "normal_mixture"}
          title={factor.omitParents && form.kind === "normal_mixture" ? "Choose a response family that supports parents first." : undefined}
          onClick={() => props.onChange(setStatisticalFactorMarginal(model, factor.nodeId, !factor.omitParents))}>
          {factor.omitParents ? "Use parents" : "Use marginal model"}
        </button>
      </div>}
    </div>
    {form?.kind === "linear_response" && parameterRow(form.interceptParameterId, interceptName)}
    <ParentContainer className={factor.omitParents ? "saved-parent-contributions" : undefined}>
    {factor.omitParents && <summary>Saved parent contributions</summary>}
    {relations.length > 0 && <section className="model-parents" data-model-part="contributions" aria-label="Parent contributions">
      <div className="model-parents-heading"><strong>{jointTerms.length ? "Separate contributions" : "Parents"} · {relations.length}</strong>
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
              <span>{relation.basis.kind === "linear" ? "Linear" : relation.basis.kind === "square" ? "Square" : "Quadratic"}</span>
              <span>{relation.coefficientParameterIds.length > 1 ? `${relation.coefficientParameterIds.length} coefficients` : <>{state?.value ?? "?"} <small>· {state?.status ?? "estimate"}</small></>}</span>
            </summary>
            <div className="sem-row-content">
              <label className="field"><span>Form</span><select aria-label={`${relation.edgeId} contribution form`} value={relation.basis.kind}
                onChange={event => props.onChange(replaceStatisticalRelationBasis(model, relation.edgeId, event.target.value as StatisticalRelationIntent["basis"]["kind"]))}>
                <option value="linear">Linear</option><option value="quadratic">Quadratic</option>
                <option value="square">Square · β(x − center)²</option>
                <option value="saturating" disabled>Saturating · not implemented</option><option value="threshold" disabled>Threshold · not implemented</option>
              </select></label>
              <details className="model-centering"><summary>Centering</summary><label className="field"><span>Center</span>
                <input aria-label={`${relation.edgeId} center`} type="number" step="any" value={relation.basis.center}
                  onChange={event => props.onChange(updateStatisticalRelation(model, { ...relation, basis: { ...relation.basis, center: Number(event.target.value) } }))} />
              </label></details>
              {relation.coefficientParameterIds.map(id => parameterRow(id, beta(id)))}
              {jointTerms.some(t => t.sourceNodeIds.includes(relation.sourceNodeId)) && <button type="button"
                onClick={() => props.onChange(removeStatisticalRelation(model, relation.edgeId))}>Remove separate contribution</button>}
              {props.arrowControls?.(relation)}
            </div>
          </details>;
        })}
        {!filtered.length && <p className="muted">No matching parents. All {relations.length} remain in the model.</p>}
      </div>
    </section>}
    {form?.kind === "linear_response" && ((props.parentIds?.length ?? 0) > 1 || jointTerms.length > 0) && <section className="model-joint-terms" data-model-part="joint" aria-label="Joint contributions">
      <div className="model-parents-heading"><strong>Joint contributions</strong></div>
      {jointTerms.map(term => <details className="sem-row model-joint-term" key={term.id} open={view.expanded.includes(term.id)} onToggle={event => toggle(term.id, event.currentTarget.open)}>
        <summary><code>{jointLabel(term)}</code><span>{parameterState(term.coefficientParameterId)?.value ?? "?"}</span></summary>
        <div className="sem-row-content">
          <label className="field"><span>Form</span><select aria-label={`${term.id} joint form`} value={term.form}
            onChange={event => props.onChange(setStatisticalJointTerm(model, factor.id, { ...term, form: event.target.value as typeof jointForm }))}>
            <option value="product">Product</option><option value="sine_product">sin(π × product)</option>
          </select></label>
          {parameterRow(term.coefficientParameterId, `Coefficient ${beta(term.coefficientParameterId)}`)}
          <button type="button" onClick={() => props.onChange(materializeStatisticalModel({ ...model, factors: {
            ...model.factors, [factor.id]: { ...factor, jointTerms: jointTerms.filter(t => t.id !== term.id) }
          } }))}>Remove joint contribution</button>
        </div>
      </details>)}
      {(props.parentIds?.length ?? 0) > 1 && <details className="sem-row add-joint-contribution"><summary>Add joint contribution</summary>
        <div className="sem-row-content">
          <div className="joint-parent-options">{props.parentIds!.map(id => <label key={id}><input type="checkbox" checked={jointParents.includes(id)}
            onChange={event => setJointParents(event.target.checked ? [...jointParents, id] : jointParents.filter(p => p !== id))} /><code>{label(id)}</code></label>)}</div>
          <label className="field"><span>Form</span><select aria-label="New joint contribution form" value={jointForm} onChange={event => setJointForm(event.target.value as typeof jointForm)}>
            <option value="product">Product</option><option value="sine_product">sin(π × product)</option>
          </select></label>
          <button type="button" disabled={jointParents.length < 2} onClick={() => {
            const id = `${factor.nodeId}:joint:${jointParents.slice().sort().join(":")}`;
            props.onChange(setStatisticalJointTerm(model, factor.id, { id, sourceNodeIds: jointParents, form: jointForm, coefficientParameterId: `${id}:coefficient` }));
            setJointParents([]);
          }}>Add contribution</button>
        </div>
      </details>}
    </section>}
    </ParentContainer>
    {parameterIds(factor).filter(id => form?.kind !== "linear_response" || id !== form.interceptParameterId).map(id => {
      const name = form?.kind === "normal_mixture" ? id === form.weightParameterId ? "Mixture weight w" : id === form.meansParameterId ? "Means μ₁, μ₂" : "SDs σ₁, σ₂"
        : form?.kind !== "linear_response" ? id === probabilities?.id ? "Category probabilities" : model.parameters.find(p => p.id === id)?.label ?? id : id === form.scaleParameterId
        ? form.family === "normal" ? conditional ? "Residual SD σ" : "SD σ" : form.family === "lognormal" ? "Log SD σlog" : form.family === "laplace" ? "Scale b" : "Scale s"
        : id === form.shapeParameterId ? "Shape k" : id === form.precisionParameterId ? "Precision φ" : "Degrees of freedom ν";
      return parameterRow(id, name);
    })}
  </div>;
}

export function GraphFactorEditor(props: {
  document: ModelDocument;
  node: GraphNode;
  generator?: boolean;
  defaultMean?: number;
  defaultSd?: number;
  onAdd?: (nodeId: string, family?: EditableStatisticalFamily) => void;
  selectedEdgeId?: string;
  viewKey?: string;
  fitDisabledReason?: string;
  onFit?: () => void;
  onRelationSemantics?: (edgeId: string, statistical: boolean, causal: boolean) => void;
  onDeleteEdge?: (edgeId: string) => void;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const model = props.document.dgp.statisticalModel;
  const factor = Object.values(model?.factors ?? {}).find(candidate => candidate.nodeId === props.node.id);
  const label = displayNodeName(props.node.label || props.node.id);
  if (!factor || !model) return <div className="shared-model-editor">
    {props.onAdd && <label className="shared-model-family"><span>Distribution</span><select aria-label={`${props.node.id} distribution`} value="" onChange={event => props.onAdd!(props.node.id, event.target.value === "categorical" ? undefined : event.target.value as EditableStatisticalFamily)}>
      <option value="" disabled>Choose distribution…</option>
      {props.node.variable.valueType === "categorical" ? <option value="categorical">Categorical</option> : allowedFamilies(props.node, props.document.graph.edges.some(e => e.target === props.node.id && e.kind === "directed")).map(family => <option key={family} value={family}>{FAMILY_LABELS[family]}</option>)}
    </select></label>}
  </div>;
  const probabilities = categoricalProbabilities(model, factor);
  const familyControl = <select aria-label={`${props.node.id} distribution`}
    value={factor.form?.kind === "normal_mixture" ? "normal_mixture" : factor.form?.family ?? factor.distribution.family}
    onChange={event => {
      if (event.target.value === "uniform") {
        const next = structuredClone(model), changed = next.factors[factor.id]!;
        delete changed.form;
        changed.distribution = { family: "uniform", lower: { kind: "constant", value: 0 }, upper: { kind: "constant", value: 1 } };
        if (props.generator) for (const bound of ["lower", "upper"] as const) {
          const id = `${factor.id}:${bound}`;
          next.parameters = [...next.parameters.filter(p => p.id !== id), { id, label: `${props.node.id} ${bound}`, domain: { kind: "real" } }];
          changed.distribution[bound] = { kind: "parameter", parameterId: id };
        }
        props.onChange(next);
      } else props.onChange(replaceStatisticalFactorFamily(model, props.node.id, event.target.value as EditableStatisticalFamily, {
        mean: props.defaultMean, sd: props.defaultSd
      }));
    }}>
    {!factor.form && factor.distribution.family !== "uniform" && <option value={factor.distribution.family}>{probabilities ? "Categorical" : `Custom ${factor.distribution.family}`}</option>}
    {allowedFamilies(props.node, factor.conditionalOn.length > 0).map(family => <option value={family} key={family}>{FAMILY_LABELS[family]}</option>)}
    {!factor.conditionalOn.length && !factor.omitParents && props.node.variable.valueType === "continuous" && <option value="uniform">Uniform · fixed bounds</option>}
  </select>;
  const uniform = factor.distribution.family === "uniform" ? factor.distribution : null;
  if (props.generator && uniform && uniform.lower.kind === "parameter" && uniform.upper.kind === "parameter") return <section className="shared-model-editor" data-model-part="response">
    <div className="shared-model-family"><span>{label} ~</span>{familyControl}</div>
    {(["lower", "upper"] as const).map(bound => {
      const expression = uniform[bound];
      const parameter = expression.kind === "parameter" && model.parameters.find(p => p.id === expression.parameterId);
      return parameter && <div key={bound}><span>{bound}</span><ParameterEditor generator parameter={parameter} model={model} onChange={props.onChange} /></div>;
    })}
  </section>;
  if (uniform && uniform.lower.kind === "constant" && uniform.upper.kind === "constant") return <section className="shared-model-editor" data-model-part="response">
    <div className="shared-model-family"><span>{label} ~</span>{familyControl}</div>
    {(["lower", "upper"] as const).map(bound => <label className="field" key={bound}><span>{bound}</span>
      <input type="number" step="any" aria-label={`${props.node.id} ${bound}`} value={uniform[bound].kind === "constant" ? uniform[bound].value : 0}
        onChange={event => props.onChange({ ...model, factors: { ...model.factors, [factor.id]: {
          ...factor, distribution: { ...uniform, [bound]: { kind: "constant", value: Number(event.target.value) } }
        } } })} /></label>)}
    <small>Fixed bounds; estimating Uniform bounds is not implemented in this editor.</small>
  </section>;
  const relations = Object.values(model.relations ?? {}).filter(relation => relation.factorId === factor.id);
  const missingRelation = props.selectedEdgeId && !model.relations?.[props.selectedEdgeId]
    ? props.document.graph.edges.find(edge => edge.id === props.selectedEdgeId) : undefined;
  return <div className="graph-factor-editor">
    <StatisticalEquationEditor model={model} factor={factor} nodes={props.document.graph.nodes} generator={props.generator}
      viewKey={props.viewKey ?? `${props.document.id}:${props.node.id}`} selectedEdgeId={props.selectedEdgeId}
      parentIds={props.document.graph.edges.filter(e => e.kind === "directed" && e.target === props.node.id && props.document.dgp.edgeRealizations[e.id]?.kind !== "source_relation").map(e => e.source)}
      arrowControls={props.onRelationSemantics || props.onDeleteEdge ? relation => {
        const semantics = relationSemantics(props.document, relation.edgeId);
        const assertion = props.document.metadata.causal.edgeAssertions[relation.edgeId];
        const note = assertion?.note;
        const sources = assertion?.sourceIds.map(id => props.document.metadata.sources.find(source => source.id === id)?.label ?? id) ?? [];
        return <>{props.onDeleteEdge && <button type="button" className="remove-parent" aria-label={`Remove ${relation.sourceNodeId} contribution`} onClick={() => props.onDeleteEdge?.(relation.edgeId)}>Remove parent</button>}<details className="model-arrow-settings"><summary>Arrow settings</summary>
          {props.onRelationSemantics && <div className="edge-meaning-row"><span>Meaning</span><div role="group" aria-label="Arrow meaning">
            {[false, true].map(causal => <button type="button" key={String(causal)} aria-pressed={semantics.causal === causal}
              onClick={() => { if (causal !== semantics.causal) props.onRelationSemantics!(relation.edgeId, true, causal); }}>{causal ? "Causal" : "Statistical"}</button>)}
          </div></div>}
          {note && !["Causal interpretation chosen explicitly in the workbench.", "Arrow added in the workbench; numerical parameter authority is tracked separately."].includes(note) && <p>{note}</p>}
          {sources.length > 0 && <p>Sources: {sources.join(", ")}</p>}
        </details></>;
      } : undefined}
      point={suppliedModelParameters(props.document)}
      onChange={props.onChange} familyControl={familyControl} />
    {!factor.form && !probabilities && <p className="muted">Custom expression · Settings → Model JSON</p>}
    {missingRelation && factor.form?.kind === "linear_response" && <button type="button" onClick={() => props.onChange(addStatisticalRelation(model, missingRelation))}>Add contribution from {displayNodeName(missingRelation.source)}</button>}
    {props.onFit && <><button type="button" className="generation-fit" disabled={Boolean(props.fitDisabledReason)} title={props.fitDisabledReason} onClick={props.onFit}>Fit {label}…</button>
      {props.fitDisabledReason && <small>{props.fitDisabledReason}</small>}</>}
  </div>;
}

export function StatisticalRelationEditor(props: {
  document: ModelDocument;
  edge: GraphEdge;
  onChange: (model: StatisticalModelIntent) => void;
  onFit?: () => void;
  onAdd?: (nodeId: string, family?: EditableStatisticalFamily) => void;
  onRelationSemantics?: (edgeId: string, statistical: boolean, causal: boolean) => void;
  onDeleteEdge?: (edgeId: string) => void;
}) {
  const target = props.document.graph.nodes.find(node => node.id === props.edge.target);
  return target ? <GraphFactorEditor document={props.document} node={target} selectedEdgeId={props.edge.id}
    onChange={props.onChange} onFit={props.onFit} onAdd={props.onAdd}
    onRelationSemantics={props.onRelationSemantics} onDeleteEdge={props.onDeleteEdge} /> : null;
}
