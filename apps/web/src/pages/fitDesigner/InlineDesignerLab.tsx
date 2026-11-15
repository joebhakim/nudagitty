import { useState } from "react";

// Presentation-only drafts. No graph, recorded-data or inference state is touched.
type Parameter = { symbol: string; mode: "estimate" | "fixed" | "distribution"; value: string; family: "Normal" | "HalfNormal"; mean: string; sd: string };
type Term = { id: number; input: string; form: "linear" | "quadratic" | "product" | "indicator"; other: string; center: string; beta: Parameter; squared: Parameter };
type Argument = { id: "mu" | "sigma" | "nu"; symbol: string; transform: "identity" | "exp"; base: Parameter; terms: Term[] };
type Model = { family: "Normal" | "StudentT"; args: Argument[]; nextId: number };
type Fixture = { id: string; title: string; target: string; rows: number; table: string; inputs: string[]; note: string };
type Layout = "inline" | "expand" | "grid" | "compact";
type Focus = { argument: Argument["id"]; term?: number; parameter?: "base" | "beta" | "squared" };
type Context = { model: Model; fixture: Fixture; focus: Focus | null; setFocus: (focus: Focus | null) => void; update: (model: Model) => void; change: (arg: Argument) => void; compact?: boolean };

const FIXTURES: Fixture[] = [
  { id: "small", title: "One reading", target: "thermometer_B", rows: 160, table: "paired_readings", inputs: ["thermometer_A", "room_temperature"], note: "Start marginal. Add a parent inside μ or σ; remove it to return to a marginal model." },
  { id: "spread", title: "Mean + spread", target: "B", rows: 160, table: "example_rows", inputs: ["A", "Z", "room_temperature"], note: "A enters the mean; Z enters the SD through exp(…). Try putting A in both arguments." },
  { id: "many", title: "IHDP · 26 parents", target: "y_factual", rows: 747, table: "ihdp", inputs: ["treatment", ...Array.from({ length: 25 }, (_, i) => `x${i + 1}`)], note: "Illustrative specification, not a fitted IHDP analysis. Try interactions, search, and batch edits." }
];
const LAYOUTS: { id: Layout; title: string; note: string }[] = [
  { id: "inline", title: "Flowing formula", note: "Edit the symbols where they appear." },
  { id: "expand", title: "Expanding arguments", note: "A compact call; unfold the part you need." },
  { id: "grid", title: "Term grid", note: "Aligned contributions, one expression per row." }
];
const sub = (n: number) => String(n).replace(/\d/g, d => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]!);
const param = (symbol: string, value = "0", fixed = false): Parameter => ({ symbol, value, mode: fixed ? "fixed" : "estimate", family: "Normal", mean: "0", sd: "1" });
const makeTerm = (input: string, id: number, arg: Argument["id"]): Term => ({ id, input, form: "linear", other: "", center: "0", beta: param(`${arg === "mu" ? "β" : arg === "sigma" ? "δ" : "κ"}${sub(id)}`), squared: param(`γ${sub(id)}`) });
const parameterText = (p: Parameter) => p.mode === "fixed" ? p.value || "?" : p.symbol;
const inputText = (t: Term) => Number(t.center) === 0 ? t.input : `(${t.input} − ${t.center || "?"})`;
const termText = (t: Term) => {
  const x = inputText(t);
  if (t.form === "indicator") return `${parameterText(t.beta)}·I(${t.input} = 1)`;
  return `${parameterText(t.beta)}·${x}${t.form === "quadratic" ? ` + ${parameterText(t.squared)}·${x}²` : t.form === "product" ? `·${t.other || "?"}` : ""}`;
};
const expression = (a: Argument, compact = false) => {
  const limit = compact ? 1 : a.terms.length;
  const sum = parameterText(a.base) + a.terms.slice(0, limit).map(t => ` + ${termText(t)}`).join("") + (a.terms.length > limit ? ` + ${a.terms.length - limit} more` : "");
  return a.transform === "exp" ? `exp(${sum})` : sum;
};
const formula = (m: Model, target: string) => `${target} ~ ${m.family}(${m.args.filter(a => a.id !== "nu" || m.family === "StudentT").map(a => `${a.symbol} = ${expression(a)}`).join(", ")})`;
const label = (a: Argument, m: Model) => a.id === "mu" ? m.family === "Normal" ? "Mean" : "Location" : a.id === "sigma" ? m.family === "Normal" ? "SD" : "Scale" : "Degrees of freedom";
const parameters = (a: Argument) => [a.base, ...a.terms.flatMap(t => t.form === "quadratic" ? [t.beta, t.squared] : [t.beta])];
function initial(f: Fixture): Model {
  const args: Argument[] = [
    { id: "mu", symbol: "μ", transform: "identity", base: param("α"), terms: [] },
    { id: "sigma", symbol: "σ", transform: "identity", base: param("s", "1"), terms: [] },
    { id: "nu", symbol: "ν", transform: "identity", base: param("ν", "5", true), terms: [] }
  ];
  if (f.id === "spread") {
    args[0]!.terms = [makeTerm("A", 1, "mu")];
    args[1] = { ...args[1]!, transform: "exp", base: param("s"), terms: [makeTerm("Z", 2, "sigma")] };
  }
  if (f.id === "many") args[0]!.terms = f.inputs.map((input, i) => ({ ...makeTerm(input, i + 1, "mu"), form: input === "treatment" || /^x\d+$/.test(input) && ![1, 2, 3, 4, 5, 6, 14].includes(Number(input.slice(1))) ? "indicator" : "linear" }));
  return { family: "Normal", args, nextId: f.id === "many" ? 27 : f.id === "spread" ? 3 : 1 };
}
function Chip({ children }: { children: string }) { return <code className={`if-node ${children === "room_temperature" ? "if-latent" : ""}`} title={`${children} · ${children === "room_temperature" ? "unobserved, per row" : "observed, per row"}`}>{children}</code>; }
function NumberField({ name, value, change, positive = false }: { name: string; value: string; change: (value: string) => void; positive?: boolean }) {
  return <input aria-label={name} type="number" step="any" value={value} aria-invalid={value === "" || !Number.isFinite(Number(value)) || positive && Number(value) <= 0} onChange={e => change(e.target.value)} />;
}
function ParamButton({ p, ctx, arg, term, slot = "base" }: { p: Parameter; ctx: Context; arg: Argument; term?: Term; slot?: Focus["parameter"] }) {
  const selected = ctx.focus?.argument === arg.id && ctx.focus.term === term?.id && ctx.focus.parameter === slot;
  return <button type="button" className={`if-param ${selected ? "is-active" : ""}`} aria-label={`Edit ${p.symbol}`} aria-expanded={selected} title={ctx.compact ? `${p.symbol} · not fitted · edit starting value` : `${p.symbol} · ${p.mode === "distribution" ? p.family + " distribution" : p.mode === "fixed" ? "fixed" : "estimate"} · shared across rows`} onClick={() => ctx.setFocus(selected ? ctx.compact ? { argument: arg.id } : null : { argument: arg.id, term: term?.id, parameter: slot })}>{parameterText(p)}{ctx.compact ? <span className="if-unknown"> ?</span> : p.mode === "distribution" && <sup>~</sup>}</button>;
}
function ParameterEditor({ p, change, close }: { p: Parameter; change: (p: Parameter) => void; close: () => void }) {
  return <div className="if-parameter-editor">
    <div className="if-detail-heading"><span><code>{p.symbol}</code> · shared across rows</span><button type="button" aria-label="Close parameter" onClick={close}>×</button></div>
    <div className="if-parameter-call"><code>{p.symbol}</code>{p.mode === "distribution" ? <><span>~</span><select aria-label={`${p.symbol} distribution`} value={p.family} onChange={e => change({ ...p, family: e.target.value as Parameter["family"] })}><option>Normal</option><option>HalfNormal</option></select><span>(</span>
      {p.family === "Normal" && <label>μ = <NumberField name={`${p.symbol} distribution mean`} value={p.mean} change={mean => change({ ...p, mean })} /><span>,</span></label>}
      <label>σ = <NumberField name={`${p.symbol} distribution ${p.family === "Normal" ? "SD" : "scale"}`} value={p.sd} positive change={sd => change({ ...p, sd })} /></label><span>)</span>
    </> : <><span>=</span><select aria-label={`${p.symbol} handling`} value={p.mode} onChange={e => change({ ...p, mode: e.target.value as "estimate" | "fixed" })}><option value="estimate">Estimate</option><option value="fixed">Fixed</option></select>{p.mode === "fixed" && <NumberField name={`${p.symbol} value`} value={p.value} change={value => change({ ...p, value })} />}</>}</div>
    <div className="if-param-tools">{p.mode === "estimate" && <label>Start <NumberField name={`${p.symbol} start`} value={p.value} change={value => change({ ...p, value })} /></label>}
      <button type="button" className="if-text" onClick={() => change({ ...p, mode: p.mode === "distribution" ? "estimate" : "distribution" })}>{p.mode === "distribution" ? "Remove distribution" : "+ Distribution"}</button></div>
  </div>;
}
function FocusedParameter({ ctx, arg }: { ctx: Context; arg: Argument }) {
  const focus = ctx.focus;
  if (focus?.argument !== arg.id || !focus.parameter) return null;
  const term = arg.terms.find(t => t.id === focus.term);
  const p = focus.parameter === "base" ? arg.base : term?.[focus.parameter];
  if (!p) return null;
  const change = (value: Parameter) => ctx.change(focus.parameter === "base" ? { ...arg, base: value } : { ...arg, terms: arg.terms.map(t => t.id === focus.term ? { ...t, [focus.parameter!]: value } : t) });
  if (ctx.compact) return <div className="if-start-row"><code>{p.symbol}</code><label>Starting value <NumberField name={`${p.symbol} starting value`} value={p.value} change={value => change({ ...p, value })} /></label><button type="button" aria-label="Close parameter" onClick={() => ctx.setFocus({ argument: arg.id })}>×</button></div>;
  return <ParameterEditor p={p} close={() => ctx.setFocus({ argument: arg.id })} change={change} />;
}
function TermExpression({ ctx, arg, term }: { ctx: Context; arg: Argument; term: Term }) {
  const x = <>{Number(term.center) !== 0 && "("}<Chip>{term.input}</Chip>{Number(term.center) !== 0 && ` − ${term.center || "?"})`}</>;
  return <><ParamButton p={term.beta} ctx={ctx} arg={arg} term={term} slot="beta" />·{term.form === "indicator" ? <>I(<Chip>{term.input}</Chip> = 1)</> : x}
    {term.form === "quadratic" && <> + <ParamButton p={term.squared} ctx={ctx} arg={arg} term={term} slot="squared" />·{x}<sup>2</sup></>}
    {term.form === "product" && <>·{ctx.compact ? <select className="if-partner" aria-label={`${arg.symbol} ${term.input} interaction partner`} value={term.other} onChange={e => ctx.change({ ...arg, terms: arg.terms.map(t => t.id === term.id ? { ...t, other: e.target.value } : t) })}><option value="" disabled>Choose input…</option>{ctx.fixture.inputs.map(x => <option key={x}>{x}</option>)}</select> : term.other ? <Chip>{term.other}</Chip> : <span className="if-empty">?</span>}</>}
  </>;
}
function TermForm({ ctx, arg, term }: { ctx: Context; arg: Argument; term: Term }) {
  return <select aria-label={`${arg.symbol} ${term.input} ${ctx.compact ? "input function" : "form"}`} title="Input function" value={term.form} onChange={e => ctx.change({ ...arg, terms: arg.terms.map(t => t.id === term.id ? { ...t, form: e.target.value as Term["form"] } : t) })}>{ctx.compact && <option value="heading" disabled>Input function</option>}<option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="product">Interaction</option><option value="indicator">Indicator</option></select>;
}
function TermSettings({ ctx, arg, term }: { ctx: Context; arg: Argument; term: Term }) {
  const change = (patch: Partial<Term>) => ctx.change({ ...arg, terms: arg.terms.map(t => t.id === term.id ? { ...t, ...patch } : t) });
  return <div className="if-term-settings">{term.form === "product" && <label>Multiply by <select aria-label={`${arg.symbol} ${term.input} interaction partner`} value={term.other} onChange={e => change({ other: e.target.value })}><option value="">Choose…</option>{ctx.fixture.inputs.map(x => <option key={x}>{x}</option>)}</select></label>}
    {term.form !== "indicator" && <label>Center {term.input} at <NumberField name={`${arg.symbol} ${term.input} center`} value={term.center} change={center => change({ center })} /></label>}
    {term.form === "indicator" && <span>Level 1 · reference 0</span>}
    {term.input === "room_temperature" && <span>Unobserved per row · its distribution is outside this card.</span>}
    <button type="button" className="if-text if-remove" onClick={() => { ctx.change({ ...arg, terms: arg.terms.filter(t => t.id !== term.id) }); ctx.setFocus({ argument: arg.id }); }}>Remove expression</button>
  </div>;
}
function AddExpression({ ctx, arg }: { ctx: Context; arg: Argument }) {
  const [open, setOpen] = useState(false), [input, setInput] = useState(ctx.fixture.inputs[0]!), [form, setForm] = useState<Term["form"]>("linear"), [other, setOther] = useState("");
  return <div className="if-add"><button type="button" className="if-text" aria-label={`Add expression to ${arg.symbol}`} aria-expanded={open} onClick={() => setOpen(!open)}>+ expression</button>
    {open && <div className="if-add-picker"><label>Input<select aria-label="New expression input" value={input} onChange={e => setInput(e.target.value)}>{ctx.fixture.inputs.map(x => <option key={x}>{x}</option>)}</select></label><label>{ctx.compact ? "Input function" : "Form"}<select aria-label="New expression form" value={form} onChange={e => setForm(e.target.value as Term["form"])}>{ctx.compact && <option value="heading" disabled>Input function</option>}<option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="product">Interaction</option><option value="indicator">Indicator</option></select></label>
      {form === "product" && <label>×<select aria-label="New interaction partner" value={other} onChange={e => setOther(e.target.value)}><option value="">Choose…</option>{ctx.fixture.inputs.map(x => <option key={x}>{x}</option>)}</select></label>}
      <button type="button" disabled={form === "product" && !other} onClick={() => { const term = { ...makeTerm(input, ctx.model.nextId, arg.id), form, other }; ctx.update({ ...ctx.model, nextId: ctx.model.nextId + 1, args: ctx.model.args.map(a => a.id === arg.id ? { ...a, terms: [...a.terms, term] } : a) }); ctx.setFocus({ argument: arg.id, term: term.id }); setOpen(false); }}>Add</button>
    </div>}
  </div>;
}
function ArgumentTools({ ctx, arg }: { ctx: Context; arg: Argument }) {
  if (ctx.compact) return <div className="if-parameter-function"><code>{arg.symbol} =</code><select aria-label={`${arg.symbol} parameter function`} title="Parameter function" value={arg.transform} onChange={e => ctx.change({ ...arg, transform: e.target.value as Argument["transform"] })}><option value="heading" disabled>Parameter function</option><option value="identity">Sum</option><option value="exp">exp(Sum)</option></select><span>{label(arg, ctx.model)}</span></div>;
  return <div className="if-arg-tools"><span><b>{arg.symbol}</b> {label(arg, ctx.model)}</span><label>Wrap<select aria-label={`${arg.symbol} transformation`} value={arg.transform} onChange={e => ctx.change({ ...arg, transform: e.target.value as Argument["transform"] })}><option value="identity">None</option><option value="exp">exp(…)</option></select></label></div>;
}
function TermRows({ ctx, arg, layout }: { ctx: Context; arg: Argument; layout: "expand" | "grid" }) {
  const [all, setAll] = useState(false), [query, setQuery] = useState(""), [selected, setSelected] = useState<number[]>([]), [batch, setBatch] = useState("linear");
  const matches = arg.terms.filter(t => `${t.input} ${t.other}`.toLowerCase().includes(query.toLowerCase()));
  const visible = all || query ? matches : matches.slice(0, 5);
  const picked = arg.terms.filter(t => selected.includes(t.id));
  return <div className={`if-rows if-rows-${layout}`}>
    {arg.terms.length > 6 && <><div className="if-filter"><span>{arg.terms.length} expressions</span><input type="search" aria-label={`${arg.symbol} find expression`} placeholder="Find a parent…" value={query} onChange={e => setQuery(e.target.value)} /></div>
      <div className="if-batch"><label><input type="checkbox" aria-label={`${arg.symbol} select matching`} checked={matches.length > 0 && matches.every(t => selected.includes(t.id))} onChange={e => setSelected(e.target.checked ? [...new Set([...selected, ...matches.map(t => t.id)])] : selected.filter(id => !matches.some(t => t.id === id)))} />{query ? "Matches" : "All"}</label><span>{picked.length} selected</span><select aria-label={`${arg.symbol} batch change`} value={batch} onChange={e => setBatch(e.target.value)}><option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="remove">Remove</option></select><button type="button" disabled={!picked.length} onClick={() => { ctx.change({ ...arg, terms: batch === "remove" ? arg.terms.filter(t => !selected.includes(t.id)) : arg.terms.map(t => selected.includes(t.id) ? { ...t, form: batch as Term["form"] } : t) }); setSelected([]); }}>Apply</button></div></>}
    {layout === "grid" && <div className="if-grid-head"><span>Input</span><span>Contribution</span><span>Form</span></div>}
    <div className="if-base-row"><span>Constant</span><ParamButton p={arg.base} ctx={ctx} arg={arg} /><small>{arg.base.mode === "estimate" ? "estimate" : arg.base.mode}</small></div>
    {ctx.focus?.argument === arg.id && ctx.focus.parameter === "base" && <FocusedParameter ctx={ctx} arg={arg} />}
    {visible.map(term => <div key={term.id} className="if-term-row">
      <div className="if-row-main">
        <div className="if-row-input">{arg.terms.length > 6 && <input type="checkbox" aria-label={`Select ${arg.symbol} ${term.input}`} checked={selected.includes(term.id)} onChange={e => setSelected(e.target.checked ? [...selected, term.id] : selected.filter(id => id !== term.id))} />}<button type="button" className="if-term-open" aria-label={`Edit ${arg.symbol} ${term.input} expression`} aria-expanded={ctx.focus?.argument === arg.id && ctx.focus.term === term.id} onClick={() => ctx.setFocus(ctx.focus?.term === term.id ? { argument: arg.id } : { argument: arg.id, term: term.id })}>{layout === "grid" ? <Chip>{term.input}</Chip> : <span>›</span>}</button></div>
        <span className="if-contribution"><TermExpression ctx={ctx} arg={arg} term={term} /></span><TermForm ctx={ctx} arg={arg} term={term} />
      </div>
      {(ctx.focus?.argument === arg.id && ctx.focus.term === term.id || term.form === "product" && !term.other) && <TermSettings ctx={ctx} arg={arg} term={term} />}
      {ctx.focus?.argument === arg.id && ctx.focus.term === term.id && ctx.focus.parameter && <FocusedParameter ctx={ctx} arg={arg} />}
    </div>)}
    {query && !matches.length && <p className="if-no-matches">No matching expressions.</p>}
    {matches.length > 5 && !query && <button type="button" className="if-show-all" onClick={() => setAll(!all)}>{all ? "Show first 5" : `Show all ${matches.length} expressions`} <span>{all ? "↑" : "↓"}</span></button>}
    <AddExpression ctx={ctx} arg={arg} />
  </div>;
}
function CompactRows({ ctx, arg }: { ctx: Context; arg: Argument }) {
  const [all, setAll] = useState(false), [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number[]>([]), [batch, setBatch] = useState("linear");
  const matches = arg.terms.filter(t => `${t.input} ${t.other}`.toLowerCase().includes(query.toLowerCase()));
  const visible = all || query ? matches : matches.slice(0, 5);
  const picked = arg.terms.filter(t => selected.includes(t.id));
  const hasSelection = arg.terms.length > 6;
  return <div className={`if-compact-rows ${hasSelection ? "has-selection" : ""}`}>
    {hasSelection && <div className="if-compact-search">
      <input type="checkbox" aria-label={`${arg.symbol} select matching`} title="Select matching contributions" checked={matches.length > 0 && matches.every(t => selected.includes(t.id))} onChange={e => setSelected(e.target.checked ? [...new Set([...selected, ...matches.map(t => t.id)])] : selected.filter(id => !matches.some(t => t.id === id)))} />
      <input type="search" aria-label={`${arg.symbol} find expression`} placeholder="Find a parent…" value={query} onChange={e => setQuery(e.target.value)} />
      {picked.length > 0 && <><select aria-label={`${arg.symbol} batch change`} value={batch} onChange={e => setBatch(e.target.value)}><option value="heading" disabled>Selected contributions</option><option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="remove">Remove</option></select><button type="button" title={`Apply to ${picked.length} selected contributions`} onClick={() => { ctx.change({ ...arg, terms: batch === "remove" ? arg.terms.filter(t => !selected.includes(t.id)) : arg.terms.map(t => selected.includes(t.id) ? { ...t, form: batch as Term["form"] } : t) }); setSelected([]); }}>Apply</button></>}
    </div>}
    <div className="if-compact-head"><span>Contribution</span><span>Center</span></div>
    <div className="if-compact-base"><ParamButton p={arg.base} ctx={ctx} arg={arg} /><small>constant term</small></div>
    {ctx.focus?.argument === arg.id && ctx.focus.parameter === "base" && <FocusedParameter ctx={ctx} arg={arg} />}
    {visible.map(term => <div className="if-compact-term" key={term.id}>
      <div className="if-compact-row">
        {hasSelection && <input type="checkbox" aria-label={`Select ${arg.symbol} ${term.input}`} checked={selected.includes(term.id)} onChange={e => setSelected(e.target.checked ? [...selected, term.id] : selected.filter(id => id !== term.id))} />}
        <span className="if-contribution"><TermExpression ctx={ctx} arg={arg} term={term} /></span>
        <TermForm ctx={ctx} arg={arg} term={term} />
        {term.form === "indicator" ? <span className="if-no-center" title="Indicator: level 1, reference 0">—</span> : <NumberField name={`${arg.symbol} ${term.input} center`} value={term.center} change={center => ctx.change({ ...arg, terms: arg.terms.map(t => t.id === term.id ? { ...t, center } : t) })} />}
        <button type="button" className="if-row-remove" aria-label={`Remove ${arg.symbol} ${term.input} expression`} title="Remove contribution" onClick={() => { ctx.change({ ...arg, terms: arg.terms.filter(t => t.id !== term.id) }); if (ctx.focus?.term === term.id) ctx.setFocus({ argument: arg.id }); }}>×</button>
      </div>
      {ctx.focus?.argument === arg.id && ctx.focus.term === term.id && ctx.focus.parameter && <FocusedParameter ctx={ctx} arg={arg} />}
    </div>)}
    {query && !matches.length && <p className="if-no-matches">No matching parents.</p>}
    {matches.length > 5 && !query && <button type="button" className="if-show-all" onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all"}<span>{all ? "↑" : "↓"}</span></button>}
    <AddExpression ctx={ctx} arg={arg} />
  </div>;
}
function FlowingArgument({ ctx, arg }: { ctx: Context; arg: Argument }) {
  const [all, setAll] = useState(false);
  const terms = all ? arg.terms : arg.terms.slice(0, 4);
  return <div className="if-flow-arg"><div className="if-flow-expression"><button type="button" className="if-arg-label" aria-label={`Edit ${arg.symbol} expression`} aria-expanded={ctx.focus?.argument === arg.id} onClick={() => ctx.setFocus(ctx.focus?.argument === arg.id && !ctx.focus.term && !ctx.focus.parameter ? null : { argument: arg.id })}>{arg.symbol} =</button>
    <span className="if-inline-slot">{arg.transform === "exp" && <span className="if-function">exp(</span>}<ParamButton p={arg.base} ctx={ctx} arg={arg} />
      {terms.map(term => <span className="if-flow-term" key={term.id}> + <TermExpression ctx={ctx} arg={arg} term={term} /><button type="button" className="if-dot-button" aria-label={`Edit ${arg.symbol} ${term.input} expression`} onClick={() => ctx.setFocus({ argument: arg.id, term: term.id })}>⋯</button></span>)}
      {arg.terms.length > 4 && <button type="button" className="if-more" onClick={() => setAll(!all)}>{all ? "fold" : `+ ${arg.terms.length - 4} more`}</button>}{arg.transform === "exp" && ")"}
    </span></div>
    {ctx.focus?.argument === arg.id && <div className="if-inline-expansion"><ArgumentTools ctx={ctx} arg={arg} />{arg.terms.filter(t => t.id === ctx.focus?.term).map(term => <div key={term.id}><div className="if-flow-edit"><Chip>{term.input}</Chip><TermForm ctx={ctx} arg={arg} term={term} /></div><TermSettings ctx={ctx} arg={arg} term={term} /></div>)}<FocusedParameter ctx={ctx} arg={arg} /><AddExpression ctx={ctx} arg={arg} /></div>}
  </div>;
}
function ModelCard({ layout, fixture }: { layout: Layout; fixture: Fixture }) {
  const compact = layout === "compact";
  const [model, setModel] = useState(() => {
    const model = initial(fixture);
    if (compact) model.args = model.args.map(a => ({ ...a, base: { ...a.base, mode: "estimate" } }));
    return model;
  });
  const [focus, setFocus] = useState<Focus | null>(layout === "inline" ? null : { argument: "mu" });
  const ctx: Context = { model, fixture, focus, setFocus, compact, update: setModel, change: arg => setModel(previous => ({ ...previous, args: previous.args.map(a => a.id === arg.id ? arg : a) })) };
  const args = model.args.filter(a => a.id !== "nu" || model.family === "StudentT");
  const open = args.find(a => a.id === focus?.argument);
  const ps = args.flatMap(parameters);
  const parents = [...new Set(args.flatMap(a => a.terms.flatMap(t => [t.input, ...(t.form === "product" && t.other ? [t.other] : [])])))];
  return <article className={`if-card if-${layout}`}>
    <header className="if-card-meta"><span><i className="fd-analyst-dot" /> Analyst</span><span>Draft</span></header>
    <div className="if-data"><span>▦ <code>{fixture.table}</code></span><span>{fixture.rows} rows</span></div>
    <div className="if-design"><div className="if-call"><Chip>{fixture.target}</Chip><span>~</span><select aria-label="Response distribution" value={model.family} onChange={e => { setModel({ ...model, family: e.target.value as Model["family"] }); if (focus?.argument === "nu") setFocus(null); }}><option>Normal</option><option>StudentT</option></select><span>(</span>
      {layout !== "inline" && args.map((arg, i) => <span className="if-slot-group" key={arg.id}>{i > 0 && <span>, </span>}<span className="if-slot-name">{arg.symbol} =</span><button type="button" className={`if-slot ${open?.id === arg.id ? "is-active" : ""}`} aria-label={`Edit ${arg.symbol} expression`} aria-expanded={open?.id === arg.id} title={expression(arg)} onClick={() => setFocus(open?.id === arg.id ? null : { argument: arg.id })}>{compact && arg.terms.length > 1 ? `${arg.transform === "exp" ? "exp(" : ""}${parameterText(arg.base)} + …${arg.transform === "exp" ? ")" : ""}` : layout === "grid" && arg.terms.length > 3 ? `${parameterText(arg.base)} + ${arg.terms.length} contributions` : expression(arg, true)}<span>{open?.id === arg.id ? "▴" : "▾"}</span></button></span>)}
      {layout !== "inline" && <span>)</span>}
    </div>
      {layout === "inline" ? <><div className="if-flow-body">{args.map((arg, i) => <div key={arg.id}>{i > 0 && <span className="if-comma">,</span>}<FlowingArgument ctx={ctx} arg={arg} /></div>)}</div><span className="if-closing">)</span></> : open && <div className="if-argument-body" key={open.id}><ArgumentTools ctx={ctx} arg={open} />{layout === "compact" ? <CompactRows ctx={ctx} arg={open} /> : <TermRows ctx={ctx} arg={open} layout={layout} />}</div>}
    </div>
    <footer className="if-card-footer">{!compact && <div><span>{parents.length ? `${parents.length} parent${parents.length === 1 ? "" : "s"}` : "Marginal"}</span><span>{ps.filter(p => p.mode === "estimate").length} estimate · {ps.filter(p => p.mode === "fixed").length} fixed{ps.some(p => p.mode === "distribution") && ` · ${ps.filter(p => p.mode === "distribution").length} distributed`}</span></div>}
      <details className="if-spec"><summary>Full specification</summary><code>{formula(model, fixture.target)}</code>{ps.filter(p => p.mode === "distribution").map(p => <code key={p.symbol}>{p.symbol} ~ {p.family}({p.family === "Normal" ? `μ = ${p.mean}, ` : ""}σ = {p.sd}) · shared</code>)}{args.some(a => a.terms.some(t => t.form === "product" && !t.other)) && <p>Choose the missing interaction input.</p>}<small>Editable design study · no analysis is run.</small></details>
    </footer>
  </article>;
}
export function InlineDesignerLab() {
  const comparison = new URLSearchParams(location.search).get("study") !== "inline";
  const candidates = comparison ? [{ ...LAYOUTS[2]!, badge: "C" }, { id: "compact" as Layout, title: "Compact contributions", note: "One expression, with its controls alongside.", badge: "C2" }] : LAYOUTS.map((layout, i) => ({ ...layout, badge: String.fromCharCode(65 + i) }));
  const [caseId, setCaseId] = useState(comparison ? "many" : "spread"), [width, setWidth] = useState("standard"), [revision, setRevision] = useState(0);
  const fixture = FIXTURES.find(f => f.id === caseId)!;
  return <main className={`fd-lab if-lab fd-width-${width}`}>
    <header className="fd-page-header"><a className="fd-brand" href="/workbench"><span>Σ</span> nudagitty <span className="fd-slash">/</span> design studies</a><nav className="if-study-links"><a className="if-earlier" href={comparison ? "?study=inline" : "?study=c2"}>{comparison ? "A / B / C" : "C → C2"}</a><a className="if-earlier" href="?study=earlier">Earlier study ↗</a></nav></header>
    <section className="fd-intro"><div><p className="fd-eyebrow">{comparison ? "03 / C → C2" : "02 / INLINE EXPRESSIONS"}</p><h1>{comparison ? "More controls. Less table." : "The formula is the editor."}</h1><p>{comparison ? "C alongside a denser C2. In C2, coefficients are estimated; click one to edit its starting value." : "Three ways to unfold the same model. Click an argument, coefficient, or contribution."}</p></div><div className="if-prototype"><span>INTERACTIVE STUDY</span><p>Independent drafts.<br />No fitting or data changes.</p></div></section>
    <div className="fd-review-controls"><div className="fd-case-switch" aria-label="Example specification">{FIXTURES.map(f => <button type="button" key={f.id} aria-pressed={f.id === caseId} onClick={() => setCaseId(f.id)}>{f.title}</button>)}</div><div className="fd-review-tools"><label>Card width<select aria-label="Card width" value={width} onChange={e => setWidth(e.target.value)}><option value="standard">420 px</option><option value="narrow">340 px</option></select></label><button type="button" onClick={() => setRevision(r => r + 1)}>Reset edits ↺</button></div></div>
    <p className="fd-case-note"><span className="fd-data-dot" />{fixture.note}</p>
    <div className={`fd-comparison ${comparison ? "if-c2-comparison" : ""}`}>{candidates.map(layout => <section className="fd-candidate" aria-label={layout.title} data-layout={layout.id} key={`${layout.id}:${fixture.id}:${revision}`}><header className="fd-candidate-label"><span>{layout.badge}</span><div><h2>{layout.title}</h2><p>{layout.note}</p></div></header><ModelCard fixture={fixture} layout={layout.id} /></section>)}</div>
    <div className="if-try"><span>Try this</span><p>{comparison ? <>Change <code>x1</code> to Quadratic. Center it at <code>2</code>. Open <code>σ</code> and add a parent, then choose <code>exp(Sum)</code>.</> : <>Open <code>σ</code> → add a parent. Open <code>β₁</code> → give it a distribution. Switch to IHDP → expand the long sum.</>}</p></div>
    <footer className="fd-page-footer"><span><i className="fd-analyst-dot" /> Model choices <i className="fd-data-dot" /> Recorded data</span><span>Expressions expand into the page · no inner scrollbars</span></footer>
  </main>;
}
