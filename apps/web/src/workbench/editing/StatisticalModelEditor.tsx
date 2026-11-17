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
  replaceStatisticalFactorFamily,
  replaceStatisticalRelationBasis,
  updateStatisticalParameter,
  updateStatisticalRelation,
  setStatisticalJointTerm,
  setStatisticalFactorMarginal,
  setStatisticalFactorIntercept,
  removeStatisticalRelation,
  materializeStatisticalModel,
  suppliedModelParameters,
  relationSemantics, statisticalRelations, defaultStatisticalBasis, setStatisticalParameterFunction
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
    form.omitIntercept ? undefined : form.interceptParameterId,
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
type ContributionTarget = StatisticalRelationIntent["target"];

export function ParentPicker({ nodes, target, onAdd }: { nodes: GraphNode[]; target: string; onAdd: (ids: string[]) => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const matches = nodes.filter(n => (n.label || n.id).toLowerCase().includes(query.toLowerCase()));
  const selected = nodes.filter(n => picked.includes(n.id));
  if (!nodes.length) return null;
  return <div className="compact-add-parents" aria-label={`Add parents to ${target}`}>
    <span>Add parent</span>{nodes.slice(0, 3).map(node => <button type="button" key={node.id} aria-label={`Add ${displayNodeName(node.label || node.id)} to ${target}`} onClick={() => onAdd([node.id])}><code>{displayNodeName(node.label || node.id)}</code> +</button>)}
    <details><summary>Choose variables…</summary><div className="compact-parent-picker">
      <input type="search" aria-label={`Find parents for ${target}`} placeholder="Find variable…" value={query} onChange={e => setQuery(e.target.value)} />
      <label><input type="checkbox" aria-label={`Select matching parents for ${target}`} checked={matches.length > 0 && matches.every(n => picked.includes(n.id))} onChange={e => setPicked(e.target.checked ? [...new Set([...picked, ...matches.map(n => n.id)])] : picked.filter(id => !matches.some(n => n.id === id)))} />All matching</label>
      <div>{matches.map(node => <label key={node.id}><input type="checkbox" checked={picked.includes(node.id)} onChange={e => setPicked(e.target.checked ? [...picked, node.id] : picked.filter(id => id !== node.id))} /><code>{displayNodeName(node.label || node.id)}</code></label>)}</div>
      <button type="button" disabled={!selected.length} title={!selected.length ? "Select at least one parent from the list." : undefined} onClick={() => { onAdd(selected.map(n => n.id)); setPicked([]); }}>Add selected parents</button>
    </div></details>
  </div>;
}

/** Same compiled equation and contribution controls for variable, arrow and generator selection. */
export function StatisticalEquationEditor(props: {
  model: StatisticalModelIntent; factor: StatisticalFactorIntent; generator?: boolean;
  point?: Record<string, number[]> | null; showPrior?: boolean; viewKey?: string; nodes?: GraphNode[];
  familyControl?: ReactNode; selectedEdgeId?: string; parentIds?: string[];
  availableParents?: GraphNode[]; onAddParents?: (ids: string[], target: ContributionTarget) => void;
  onRemoveContribution?: (relation: StatisticalRelationIntent) => void;
  arrowControls?: (relation: StatisticalRelationIntent) => ReactNode;
  onChange: (model: StatisticalModelIntent) => void;
}) {
  const { model, factor } = props, form = factor.form;
  const key = props.viewKey ?? factor.id;
  const view = useWorkbenchStore(state => state.modelEditorViews[key] ?? EMPTY_VIEW);
  const setView = useWorkbenchStore(state => state.setModelEditorView);
  const pendingParent = useWorkbenchStore(state => state.tool === "edge" ? state.edgeSource : null);
  const [argument, setArgument] = useState<"location" | "scale" | "other">("location");
  const [showAll, setShowAll] = useState(false);
  const [jointParents, setJointParents] = useState<string[]>([]);
  const [jointForm, setJointForm] = useState<"product" | "sine_product">("product");
  const label = (id: string) => displayNodeName(props.nodes?.find(n => n.id === id)?.label ?? id);
  const relations = statisticalRelations(model).filter(r => r.factorId === factor.id);
  const jointTerms = factor.jointTerms ?? [];
  const coefficientIds = [...relations.flatMap(r => r.coefficientParameterIds), ...jointTerms.map(t => t.coefficientParameterId)];
  const symbol = (id: string): string => {
    const index = coefficientIds.indexOf(id);
    if (index >= 0) return `β${subscript(index + 1)}`;
    if (form?.kind === "linear_response") return id === form.interceptParameterId ? "α" : id === form.scaleParameterId ? "s" : id === form.degreesOfFreedomParameterId ? "ν" : id === form.shapeParameterId ? "k" : "φ";
    if (form?.kind === "normal_mixture") return id === form.weightParameterId ? "w" : id === form.meansParameterId ? "μ" : "σ";
    return "p";
  };
  const state = (id: string) => {
    const p = model.parameters.find(p => p.id === id)!;
    const values = p?.fixed !== undefined ? workingValues(p) : props.point?.[id];
    return { p, values, text: values?.map(v => Number(v.toPrecision(5))).join(", ") ?? "?", status: p?.fixed !== undefined ? "fixed" : values ? "fitted" : props.generator ? "unspecified" : "estimate" };
  };
  const parameter = (id: string) => {
    const { p, text, status } = state(id);
    if (!p) return null;
    const categoryLabels = p.domain.kind === "simplex" ? props.nodes?.find(n => n.id === factor.nodeId)?.variable.categories : undefined;
    if (categoryLabels && !props.generator && p.fixed === undefined) return <span className="compact-probabilities" data-parameter-id={id}>{categoryLabels.map((name, i) => <span key={name} aria-label={`${p.label ?? id} · ${name}`}><code>{name}</code> {state(id).values?.[i]?.toPrecision(4) ?? "?"}<small>{status === "fitted" ? " fitted" : ""}</small></span>)}</span>;
    return <span className="compact-coefficient" data-parameter-id={id} title={`${p.label ?? id} · ${status}${p.prior ? ` · prior: ${p.prior.distribution.family}` : ""}`}>
      <span>{symbol(id)}</span>{props.generator || p.fixed !== undefined ? <ParameterEditor generator parameter={p} valueLabels={categoryLabels} model={model} onChange={props.onChange} /> : <span className={status === "fitted" ? "is-fitted" : "is-unknown"}>{text}</span>}
      {p.fixed !== undefined && !props.generator && <small>fixed</small>}
    </span>;
  };
  const format = (e: Expression): string => {
    switch (e.kind) {
      case "constant": return String(e.value);
      case "parameter": {
        const value = state(e.parameterId);
        if (e.index?.kind === "constant") return value.values ? String(Number(value.values[e.index.value]!.toPrecision(5))) : `${symbol(e.parameterId)}${subscript(e.index.value + 1)}`;
        return value.values ? value.values.length === 1 ? value.text : `[${value.text}]` : symbol(e.parameterId);
      }
      case "variable": return label(e.variableId);
      case "indicator": {
        const id = e.value.kind === "variable" ? e.value.variableId : undefined;
        return `I(${format(e.value)} = ${props.nodes?.find(n => n.id === id)?.variable.categories[e.level] ?? e.level})`;
      }
      case "add": return e.values.map(format).join(" + ");
      case "multiply": return e.values.map(v => v.kind === "add" || v.kind === "subtract" ? `(${format(v)})` : format(v)).join("·");
      case "subtract": return `${format(e.left)} − ${format(e.right)}`;
      case "divide": return `(${format(e.left)}) / (${format(e.right)})`;
      case "power": return `(${format(e.left)})${e.right.kind === "constant" && e.right.value === 2 ? "²" : `^${format(e.right)}`}`;
      case "negate": return `−(${format(e.value)})`;
      default: return `${e.kind === "sigmoid" ? "logistic" : e.kind}(${format(e.value)})`;
    }
  };
  const distributionText = (d: StatisticalFactorIntent["distribution"]): string => {
    if (d.family === "mixture") return d.components.map((component, i) => `${format(d.weights[i]!)}·${component.family}(${distributionText(component)})`).join(" + ");
    const args: [string, Expression][] = d.family === "normal" || d.family === "laplace" ? [["μ", d.location], ["σ", d.scale]]
      : d.family === "student_t" ? [["μ", d.location], ["σ", d.scale], ["ν", d.degreesOfFreedom]]
      : d.family === "lognormal" ? [["μlog", d.logLocation], ["σlog", d.logScale]]
      : d.family === "bernoulli" ? [["p", d.probability]] : d.family === "poisson" ? [["λ", d.rate]]
      : d.family === "gamma" ? [["shape", d.shape], ["rate", d.rate]] : d.family === "exponential" ? [["rate", d.rate]]
      : d.family === "beta" ? [["a", d.alpha], ["b", d.beta]] : d.family === "uniform" ? [["lower", d.lower], ["upper", d.upper]] : [];
    return d.family === "categorical" ? `p = [${d.probabilities.map(format).join(", ")}]` : args.map(([name, e]) => `${name} = ${format(e)}`).join(", ");
  };
  useEffect(() => {
    const relation = relations.find(r => r.edgeId === props.selectedEdgeId);
    if (relation) setArgument(relation.target === "scale_predictor" ? "scale" : "location");
  }, [key, props.selectedEdgeId]);
  useEffect(() => {
    if (form?.kind !== "linear_response" || argument === "scale" && !form.scaleParameterId || argument === "other" && !parameterIds(factor).some(id => id !== form.interceptParameterId && id !== form.scaleParameterId)) setArgument("location");
  }, [form?.kind, form?.kind === "linear_response" ? form.family : "", argument]);
  const target: ContributionTarget = argument === "scale" ? "scale_predictor" : "linear_predictor";
  const current = relations.filter(r => r.target === target);
  const filtered = current.filter(r => label(r.sourceNodeId).toLowerCase().includes(view.query.toLowerCase()));
  const visible = showAll || view.query ? filtered : filtered.slice(0, 6);
  const isResponse = form?.kind === "linear_response";
  const baseId = isResponse ? argument === "scale" ? form.scaleParameterId : form.interceptParameterId : undefined;
  const candidates = props.availableParents?.filter(n => !current.some(r => r.sourceNodeId === n.id)) ?? [];
  const changeArgument = (next: "location" | "scale" | "other") => {
    setArgument(next);
    if (pendingParent && next !== "other" && props.onAddParents && props.availableParents?.some(n => n.id === pendingParent)) {
      props.onAddParents([pendingParent], next === "scale" ? "scale_predictor" : "linear_predictor");
      useWorkbenchStore.getState().setEdgeSource(null);
    }
  };
  const basisText = (r: StatisticalRelationIntent, id: string, index: number) => <>{parameter(id)}·{r.basis.kind === "indicator" ? <>I(<code>{label(r.sourceNodeId)}</code> = {props.nodes?.find(n => n.id === r.sourceNodeId)?.variable.categories[r.basis.levels[index]!] ?? r.basis.levels[index]})</> : <>{r.basis.center !== 0 && "("}<code>{label(r.sourceNodeId)}</code>{r.basis.center !== 0 && ` − ${r.basis.center})`}{r.basis.kind === "square" || r.basis.kind === "quadratic" && index === 1 ? "²" : ""}</>}</>;
  const jointText = (t: typeof jointTerms[number]) => `${t.form === "sine_product" ? "sin(π·" : ""}${t.sourceNodeIds.map(label).join("·")}${t.form === "sine_product" ? ")" : ""}`;
  return <div className="shared-model-editor compact-model-editor" aria-label={`Model for ${label(factor.nodeId)}`}>
    <div className="shared-model-equation" data-model-part="response" aria-label={`${factor.nodeId} model equation`}>
      <div className="shared-model-family"><code>{label(factor.nodeId)} ~</code>{props.familyControl}</div>
      <code className="compact-live-equation" aria-live="polite">({distributionText(factor.distribution)})</code>
    </div>
    {isResponse && <>
      <div className="compact-arguments"><button type="button" data-model-part="contributions" aria-pressed={argument === "location"} onClick={() => changeArgument("location")}>μ · {form.family === "normal" ? "Mean" : "Response"}</button>
        {form.scaleParameterId && <button type="button" aria-pressed={argument === "scale"} data-model-part="noise" onClick={() => changeArgument("scale")} title={pendingParent ? `Connect ${label(pendingParent)} to scale` : undefined}>σ · {form.family === "normal" ? "SD" : "Scale"}</button>}
        {parameterIds(factor).some(id => id !== form.interceptParameterId && id !== form.scaleParameterId) && <button type="button" aria-pressed={argument === "other"} onClick={() => changeArgument("other")}>Other parameters</button>}
      </div>
      {argument !== "other" && baseId && <section className="compact-contributions" data-model-part="contributions" aria-label={`${argument === "scale" ? "Scale" : "Mean"} contributions`}>
        <div className="compact-expression-tools"><span>{argument === "scale" ? "σ" : "μ"} =</span>
          {argument === "scale" || ["normal", "student_t", "laplace", "lognormal"].includes(form.family) ? <select aria-label={`${factor.nodeId} ${argument} function`} value={(argument === "scale" ? form.scaleTransform : form.locationTransform) ?? "identity"} onChange={e => props.onChange(setStatisticalParameterFunction(model, factor.nodeId, argument, e.target.value as "identity" | "exp"))}>
            <option value="heading" disabled>Parameter function</option><option value="identity">Sum</option><option value="exp">exp(Sum)</option>
          </select> : <span>{["bernoulli_logit", "beta_logit_mean"].includes(form.family) ? "logistic(Sum)" : "exp(Sum)"}</span>}
          {current.length > 6 && <input type="search" aria-label="Find parent" placeholder="Find parent…" value={view.query} onChange={e => setView(key, { ...view, query: e.target.value })} />}
        </div>
        <div className="compact-base">{argument === "location" && form.omitIntercept
          ? <button type="button" className="compact-show" aria-label={`Add intercept to ${label(factor.nodeId)}`} title="Restore the intercept and its previous parameter settings." onClick={() => props.onChange(setStatisticalFactorIntercept(model, factor.nodeId, true))}>+ α</button>
          : <>{parameter(baseId)}{argument === "location" && <button type="button" className="compact-remove" aria-label={`Remove intercept from ${label(factor.nodeId)}`} title="Omit α from the equation: no additive intercept." onClick={() => props.onChange(setStatisticalFactorIntercept(model, factor.nodeId, false))}>×</button>}</>}
        </div>
        {factor.omitParents && <p className="compact-marginal">Marginal · saved parent contributions omitted</p>}
        {!factor.omitParents && <div className="model-parent-list">{visible.map(r => <div key={r.edgeId} data-edge-id={r.edgeId} className={`compact-parent${r.edgeId === props.selectedEdgeId ? " focused-contribution" : ""}`}>
          <div className="compact-parent-row"><span className="compact-term">{r.coefficientParameterIds.map((id, i) => <span key={id}>{i > 0 && " + "}{basisText(r, id, i)}</span>)}</span>
            <select aria-label={`${r.edgeId} ${argument} input function`} value={r.basis.kind} onChange={e => props.onChange(replaceStatisticalRelationBasis(model, r.edgeId, e.target.value as StatisticalRelationIntent["basis"]["kind"], target, props.nodes?.find(n => n.id === r.sourceNodeId)))}>
              <option value="heading" disabled>Input function</option><option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="square">Square</option>
              {defaultStatisticalBasis(props.nodes?.find(n => n.id === r.sourceNodeId)).kind === "indicator" && <option value="indicator">Indicator</option>}
            </select>
            <button type="button" className="compact-remove" aria-label={`Remove ${label(r.sourceNodeId)} from ${argument}`} onClick={() => props.onRemoveContribution ? props.onRemoveContribution(r) : props.onChange(removeStatisticalRelation(model, r.edgeId, target))}>×</button>
          </div>
          <details className="compact-term-settings"><summary aria-label={`Options for ${label(r.sourceNodeId)}`}>⋯</summary>
            {r.basis.kind !== "indicator" && <label>Center input at <CommittedNumberInput label={`${r.edgeId} ${argument} center`} value={r.basis.center} onCommit={center => props.onChange(updateStatisticalRelation(model, { ...r, basis: { ...r.basis, center } }))} /></label>}
            {props.arrowControls?.(r)}
          </details>
        </div>)}</div>}
        {!factor.omitParents && filtered.length > 6 && !view.query && <button type="button" className="compact-show" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : "Show all"}</button>}
        {props.onAddParents && <ParentPicker nodes={candidates} target={argument === "scale" ? "σ" : "μ"} onAdd={ids => props.onAddParents!(ids, target)} />}
      </section>}
      {argument === "location" && !factor.omitParents && <section data-model-part="joint" className="compact-joints">
        {jointTerms.map(t => <div key={t.id} className="compact-joint-row"><span>{parameter(t.coefficientParameterId)}·<code>{jointText(t)}</code></span><select aria-label={`${t.id} joint form`} value={t.form} onChange={e => props.onChange(setStatisticalJointTerm(model, factor.id, { ...t, form: e.target.value as typeof jointForm }))}><option value="heading" disabled>Joint function</option><option value="product">Product</option><option value="sine_product">sin(π·product)</option></select><button type="button" aria-label={`Remove ${jointText(t)} interaction`} onClick={() => props.onChange(materializeStatisticalModel({ ...model, factors: { ...model.factors, [factor.id]: { ...factor, jointTerms: jointTerms.filter(other => other.id !== t.id) } } }))}>×</button></div>)}
        {(props.parentIds?.length ?? 0) > 1 && <details className="compact-add-interaction"><summary>+ interaction</summary><div className="joint-parent-options">{props.parentIds!.map(id => <label key={id}><input type="checkbox" checked={jointParents.includes(id)} onChange={e => setJointParents(e.target.checked ? [...jointParents, id] : jointParents.filter(p => p !== id))} /><code>{label(id)}</code></label>)}</div>
          <select aria-label="New joint contribution form" value={jointForm} onChange={e => setJointForm(e.target.value as typeof jointForm)}><option value="product">Product</option><option value="sine_product">sin(π·product)</option></select>
          <button type="button" disabled={jointParents.length < 2} title={jointParents.length < 2 ? "Select at least two parents for an interaction." : undefined} onClick={() => { const id = `${factor.nodeId}:joint:${jointParents.slice().sort().join(":")}`; props.onChange(setStatisticalJointTerm(model, factor.id, { id, sourceNodeIds: jointParents, form: jointForm, coefficientParameterId: `${id}:coefficient` })); setJointParents([]); }}>Add interaction</button>
        </details>}
      </section>}
      {(factor.conditionalOn.length > 0 || factor.omitParents) && <button type="button" className="compact-conditioning" onClick={() => props.onChange(setStatisticalFactorMarginal(model, factor.nodeId, !factor.omitParents))}>{factor.omitParents ? "Use parents" : "Use marginal model"}</button>}
    </>}
    {(!isResponse || argument === "other") && parameterIds(factor).filter(id => !isResponse || id !== form.interceptParameterId && id !== form.scaleParameterId).map(id => <div key={id} className="compact-extra-parameter"><span>{model.parameters.find(p => p.id === id)?.label}</span>{parameter(id)}</div>)}
    {factor.omitParents && form?.kind === "normal_mixture" && <small>Choose a conditional family to restore the saved parents.</small>}
  </div>;
}

/** Numerical starts are fitting controls. Structural constraints remain available without crowding the formula. */
export function StatisticalFitSettings({ model, parameters, onChange }: { model: StatisticalModelIntent; parameters: ParameterSpec[]; onChange: (model: StatisticalModelIntent) => void }) {
  return <>
    <details className="optimizer-starts"><summary>Optimizer initial values</summary><small>Numerical guesses, not estimates or priors.</small>
      {parameters.filter(p => p.fixed === undefined).map(p => <label className="optimizer-start" key={p.id}><span>{p.label ?? p.id}</span>{workingValues(p).map((value, i) => <CommittedNumberInput key={i} label={`${p.label ?? p.id} initial value${p.size ? ` ${i + 1}` : ""}`} value={value} onCommit={next => { const values = workingValues(p); values[i] = next; onChange(updateStatisticalParameter(model, p.id, { initial: p.size ? values : values[0] })); }} />)}</label>)}
    </details>
    <details className="parameter-constraints"><summary>Parameter constraints and priors</summary>
      {parameters.map(p => <details key={p.id} data-parameter-id={p.id}><summary>{p.label ?? p.id}{p.fixed !== undefined ? " · fixed" : p.prior ? ` · ${p.prior.distribution.family} prior` : ""}</summary><ParameterEditor parameter={p} model={model} onChange={onChange} /></details>)}
    </details>
  </>;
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
  availableParents?: GraphNode[];
  onAddParents?: (ids: string[], target: ContributionTarget) => void;
  onRemoveContribution?: (relation: StatisticalRelationIntent) => void;
}) {
  const model = props.document.dgp.statisticalModel;
  const factor = Object.values(model?.factors ?? {}).find(candidate => candidate.nodeId === props.node.id);
  const label = displayNodeName(props.node.label || props.node.id);
  if (!factor || !model) return <div className="shared-model-editor">
    {props.onAdd && <label className="shared-model-family"><span>Distribution</span><select aria-label={`${props.node.id} distribution`} value="" onChange={event => props.onAdd!(props.node.id, event.target.value === "categorical" ? undefined : event.target.value as EditableStatisticalFamily)}>
      <option value="" disabled>Choose distribution…</option>
      {props.node.variable.valueType === "categorical" ? <option value="categorical">Categorical</option> : allowedFamilies(props.node, props.document.graph.edges.some(e => e.target === props.node.id && e.kind === "directed" && props.document.dgp.edgeRealizations[e.id]?.kind !== "source_relation")).map(family => <option key={family} value={family}>{FAMILY_LABELS[family]}</option>)}
    </select></label>}
    {props.onAddParents && <ParentPicker nodes={props.availableParents ?? []} target="μ" onAdd={ids => props.onAddParents!(ids, "linear_predictor")} />}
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
  return <div className="graph-factor-editor">
    <StatisticalEquationEditor availableParents={props.availableParents} onAddParents={props.onAddParents} onRemoveContribution={props.onRemoveContribution} model={model} factor={factor} nodes={props.document.graph.nodes} generator={props.generator}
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
