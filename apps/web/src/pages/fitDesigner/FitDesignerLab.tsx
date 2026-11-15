import { useState } from "react";
import type { ReactNode } from "react";

// Isolated interaction study. No workbench state, data writes or inference calls.
type Parameter = { mode: "estimate" | "fixed"; value: string; prior: "none" | "normal"; priorMean: string; priorSd: string };
type Input = { id: string; label: string; kind: "observed" | "latent" | "benchmark"; binary?: boolean };
type Term = Input & { included: boolean; form: "linear" | "quadratic" | "indicator"; center: string; beta: Parameter; beta2: Parameter };
type Model = { family: "Normal" | "StudentT"; intercept: Parameter; scale: Parameter; df: Parameter; terms: Term[]; latentSpecified: boolean; latentMean: Parameter; latentSd: Parameter };
type Case = { id: string; label: string; target: string; rows: number; table: string; inputs: Input[]; initial: string[]; calibrated?: boolean };
type Editor = { model: Model; update: (patch: Partial<Model>) => void; changeTerm: (id: string, patch: Partial<Term>) => void; fixture: Case };
type Variant = "tree" | "inspector" | "sheet";

const parameter = (value = "0", mode: Parameter["mode"] = "estimate"): Parameter => ({ mode, value, prior: "none", priorMean: "0", priorSd: "1" });
const thermometers: Input[] = [{ id: "A", label: "thermometer_A", kind: "observed" }, { id: "T", label: "room_temperature", kind: "latent" }];
const CASES: Case[] = [
  { id: "reading", label: "One reading", target: "thermometer_B", rows: 160, table: "paired_readings", inputs: thermometers, initial: [] },
  { id: "measurement", label: "Latent measurement", target: "thermometer_B", rows: 160, table: "paired_readings", inputs: thermometers, initial: ["T"], calibrated: true },
  { id: "ihdp", label: "IHDP · 26 inputs", target: "y_factual", rows: 747, table: "ihdp", initial: ["treatment", ...Array.from({ length: 25 }, (_, i) => `x${i + 1}`)],
    inputs: [{ id: "treatment", label: "treatment", kind: "observed", binary: true }, ...Array.from({ length: 25 }, (_, i): Input => ({ id: `x${i + 1}`, label: `x${i + 1}`, kind: "observed", binary: ![1, 2, 3, 4, 5, 6, 14].includes(i + 1) })),
      { id: "mu0", label: "mu0", kind: "benchmark" }, { id: "mu1", label: "mu1", kind: "benchmark" }] }
];
const VARIANTS: { id: Variant; title: string; note: string }[] = [
  { id: "tree", title: "Expandable formula", note: "Distribution → parameter → contribution." },
  { id: "inspector", title: "Formula inspector", note: "Select a piece of the formula; edit it below." },
  { id: "sheet", title: "Model worksheet", note: "A formula above a compact, grouped ledger." }
];
const sub = (n: number) => String(n).replace(/\d/g, d => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]!);
const coefficient = (editor: Editor, id: string) => `β${sub(editor.model.terms.findIndex(t => t.id === id) + 1)}`;
const active = (model: Model) => model.terms.filter(t => t.included);
const meanSymbol = (model: Model) => active(model).length ? "α" : "μ";
const locationLabel = (model: Model) => model.family === "Normal" ? "mean" : "location";
const spreadLabel = (model: Model) => model.family === "Normal" ? active(model).length ? "residual SD" : "SD" : "scale";
const parameterText = (p: Parameter, symbol: string) => p.mode === "fixed" ? p.value || "?" : symbol;
const shortTerm = (editor: Editor, term: Term) => {
  const x = term.form === "indicator" ? `I(${term.label} == 1)` : Number(term.center) === 0 ? term.label : `(${term.label} − ${term.center || "?"})`;
  return `${parameterText(term.beta, coefficient(editor, term.id))}·${x}${term.form === "quadratic" ? ` + ${parameterText(term.beta2, `γ${sub(editor.model.terms.indexOf(term) + 1)}`)}·${x}²` : ""}`;
};

function createModel(fixture: Case): Model {
  return { family: "Normal", intercept: parameter("0", fixture.calibrated ? "fixed" : "estimate"), scale: parameter("1"), df: parameter("5", "fixed"), latentSpecified: false, latentMean: parameter("20"), latentSd: parameter("2"),
    terms: fixture.inputs.map(input => ({ ...input, included: fixture.initial.includes(input.id), form: input.binary ? "indicator" : "linear", center: "0",
      beta: parameter(fixture.calibrated && input.kind === "latent" ? "1" : "0", fixture.calibrated && input.kind === "latent" ? "fixed" : "estimate"), beta2: parameter() })) };
}

function NodeName({ children, latent = false }: { children: ReactNode; latent?: boolean }) {
  return <code title={typeof children === "string" ? children : undefined} className={`fd-node${latent ? " fd-latent" : ""}`}>{children}</code>;
}

function Authority({ name, value, onChange }: { name: string; value: Parameter; onChange: (value: Parameter) => void }) {
  return <span className="fd-authority" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <select aria-label={`${name} handling`} value={value.mode} onChange={e => onChange({ ...value, mode: e.target.value as Parameter["mode"] })}>
      <option value="estimate">Estimate</option><option value="fixed">Fixed</option>
    </select>
    {value.mode === "fixed" ? <input type="number" step="any" aria-label={`${name} fixed value`} value={value.value} onChange={e => onChange({ ...value, value: e.target.value })} />
      : <span className="fd-unknown" title="Not fitted">?</span>}
  </span>;
}

function ParameterOptions({ name, value, onChange }: { name: string; value: Parameter; onChange: (value: Parameter) => void }) {
  return <div className="fd-options">
    {value.mode === "estimate" && <label>Start<input type="number" step="any" aria-label={`${name} starting value`} value={value.value} onChange={e => onChange({ ...value, value: e.target.value })} /></label>}
    {value.mode === "estimate" && <label>Prior<select aria-label={`${name} prior`} value={value.prior} onChange={e => onChange({ ...value, prior: e.target.value as Parameter["prior"] })}>
      <option value="none">None</option><option value="normal">Normal</option>
    </select></label>}
    {value.mode === "estimate" && value.prior === "normal" && <div className="fd-prior">Normal(
      <label>μ<input type="number" aria-label={`${name} prior mean`} value={value.priorMean} onChange={e => onChange({ ...value, priorMean: e.target.value })} /></label>,
      <label>σ<input type="number" min="0" step="any" aria-label={`${name} prior SD`} value={value.priorSd} onChange={e => onChange({ ...value, priorSd: e.target.value })} /></label>)
    </div>}
    {value.mode === "fixed" && <span className="fd-muted">Held at {value.value || "?"} during fitting.</span>}
  </div>;
}

function ParameterRow({ name, description, value, onChange }: { name: string; description: string; value: Parameter; onChange: (value: Parameter) => void }) {
  return <details className="fd-parameter"><summary><span className="fd-symbol">{name}</span><span className="fd-parameter-description">{description}</span>
    <Authority name={name} value={value} onChange={onChange} /></summary><ParameterOptions name={name} value={value} onChange={onChange} /></details>;
}

function Family({ editor }: { editor: Editor }) {
  return <select className="fd-family" aria-label="Response distribution" value={editor.model.family} onChange={e => editor.update({ family: e.target.value as Model["family"] })}>
    <option>Normal</option><option>StudentT</option>
  </select>;
}

function Predictor({ editor, onTerm }: { editor: Editor; onTerm?: (id: string) => void }) {
  const terms = active(editor.model);
  const expression = (term: Term) => {
    const atom = <>{term.form === "indicator" ? "I(" : Number(term.center) !== 0 ? "(" : ""}<NodeName latent={term.kind === "latent"}>{term.label}</NodeName>{term.form === "indicator" ? " == 1)" : Number(term.center) !== 0 ? ` − ${term.center || "?"})` : ""}</>;
    return <>{parameterText(term.beta, coefficient(editor, term.id))}·{atom}{term.form === "quadratic" && <> + {parameterText(term.beta2, `γ${sub(editor.model.terms.indexOf(term) + 1)}`)}·{atom}²</>}</>;
  };
  return <span className="fd-predictor">{parameterText(editor.model.intercept, terms.length ? "α" : "?")}{terms.slice(0, 2).map(term => <span key={term.id}> + {onTerm
    ? <button type="button" className="fd-equation-token" onClick={() => onTerm(term.id)} title={`Edit ${term.label}`}>{expression(term)}</button>
    : <span>{expression(term)}</span>}</span>)}
    {terms.length > 2 && <span className="fd-more-terms"> + {terms.length - 2} terms</span>}
  </span>;
}

function AddInput({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const candidates = editor.model.terms.filter(t => !t.included && t.label.toLowerCase().includes(query.toLowerCase()));
  return <div className="fd-add-input">
    <button type="button" className="fd-text-button" aria-expanded={open} onClick={() => setOpen(!open)}>＋ Add input</button>
    {open && <div className="fd-input-picker"><input type="search" aria-label="Find an input" placeholder="Find a variable…" value={query} onChange={e => setQuery(e.target.value)} />
      <div>{candidates.map(term => <button type="button" key={term.id} onClick={() => { editor.changeTerm(term.id, { included: true }); setOpen(false); setQuery(""); }}>
        <NodeName latent={term.kind === "latent"}>{term.label}</NodeName><small>{term.kind === "benchmark" ? "benchmark truth" : term.kind}</small>
      </button>)}</div>
      {!candidates.length && <small>No remaining matches.</small>}
    </div>}
  </div>;
}

function TermOptions({ editor, term }: { editor: Editor; term: Term }) {
  const change = (patch: Partial<Term>) => editor.changeTerm(term.id, patch);
  return <div className="fd-term-options">
    {term.form === "indicator" ? <p className="fd-muted">Indicator for level 1 · reference 0</p> : <label className="fd-center">Center at<input type="number" step="any" aria-label={`Center ${term.label}`} value={term.center} onChange={e => change({ center: e.target.value })} /></label>}
    <ParameterOptions name={coefficient(editor, term.id)} value={term.beta} onChange={beta => change({ beta })} />
    {term.form === "quadratic" && <ParameterRow name={`γ${sub(editor.model.terms.indexOf(term) + 1)}`} description="squared contribution" value={term.beta2} onChange={beta2 => change({ beta2 })} />}
    {term.kind === "latent" && <div className="fd-latent-note"><NodeName latent>{term.label}</NodeName><small>unobserved</small>
      <details><summary>{editor.model.latentSpecified ? "Normal model specified" : "Specify its distribution"}</summary>
        <label>Distribution<select aria-label="Latent distribution" value={editor.model.latentSpecified ? "Normal" : ""} onChange={e => editor.update({ latentSpecified: Boolean(e.target.value) })}>
          <option value="">Unspecified</option><option>Normal</option>
        </select></label>
        {editor.model.latentSpecified && <div className="fd-nested-law">
          <p className="fd-muted">{term.label} ~ Normal(μᵀ, σᵀ)</p>
          <ParameterRow name="μᵀ" description="mean" value={editor.model.latentMean} onChange={latentMean => editor.update({ latentMean })} />
          <ParameterRow name="σᵀ" description="SD" value={editor.model.latentSd} onChange={latentSd => editor.update({ latentSd })} />
        </div>}
      </details>
    </div>}
    {term.kind === "benchmark" && <p className="fd-muted">Benchmark potential outcome; including it changes the analysis.</p>}
    <button type="button" className="fd-text-button fd-remove" onClick={() => change({ included: false })}>Remove {term.label} from μ</button>
  </div>;
}

function TermList({ editor, worksheet = false }: { editor: Editor; worksheet?: boolean }) {
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState("linear");
  const terms = active(editor.model), matches = terms.filter(t => t.label.toLowerCase().includes(query.toLowerCase()));
  const visible = all || query ? matches : matches.slice(0, 5);
  const picked = terms.filter(t => selected.includes(t.id));
  const bulk = terms.length > 6;
  return <div className={`fd-terms ${worksheet ? "fd-worksheet" : ""}`}>
    {bulk && <div className="fd-term-toolbar"><span>{terms.length} inputs</span><input type="search" placeholder="Find input…" aria-label="Find included input" value={query} onChange={e => setQuery(e.target.value)} /></div>}
    {bulk && <div className="fd-batch">
      <label><input type="checkbox" aria-label="Select matching inputs" checked={matches.length > 0 && matches.every(t => selected.includes(t.id))}
        onChange={e => setSelected(e.target.checked ? [...new Set([...selected, ...matches.map(t => t.id)])] : selected.filter(id => !matches.some(t => t.id === id)))} />{query ? "Matches" : "All"}</label>
      <span>{picked.length} selected</span><select aria-label="Batch change" value={batch} onChange={e => setBatch(e.target.value)}>
        <option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="estimate">Estimate</option><option value="exclude">Remove from μ</option>
      </select><button type="button" disabled={!picked.length} onClick={() => { editor.update({ terms: editor.model.terms.map(t => !picked.some(p => p.id === t.id) ? t : batch === "exclude" ? { ...t, included: false } : batch === "estimate" ? { ...t, beta: { ...t.beta, mode: "estimate" }, beta2: { ...t.beta2, mode: "estimate" } } : { ...t, form: batch as Term["form"] }) }); setSelected([]); }}>Apply</button>
    </div>}
    {worksheet && terms.length > 0 && <div className="fd-column-labels"><span>Contribution</span><span>Form</span><span>Coefficient</span></div>}
    {visible.map(term => <details className="fd-term" key={term.id}><summary>
      {bulk && <input type="checkbox" aria-label={`Select ${term.label}`} checked={selected.includes(term.id)} onClick={e => e.stopPropagation()}
        onChange={e => setSelected(e.target.checked ? [...selected, term.id] : selected.filter(id => id !== term.id))} />}
      <span className="fd-term-name"><span className="fd-symbol">{coefficient(editor, term.id)}·</span><NodeName latent={term.kind === "latent"}>{term.label}</NodeName></span>
      <select aria-label={`${term.label} form`} value={term.form} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onChange={e => editor.changeTerm(term.id, { form: e.target.value as Term["form"] })}>
        <option value="linear">Linear</option><option value="quadratic">Quadratic</option>{term.binary && <option value="indicator">Indicator</option>}
      </select><Authority name={coefficient(editor, term.id)} value={term.beta} onChange={beta => editor.changeTerm(term.id, { beta })} />
    </summary><TermOptions editor={editor} term={term} /></details>)}
    {matches.length > 5 && !query && <button type="button" className="fd-show-all" onClick={() => setAll(!all)}>{all ? "Show first 5" : `Show all ${matches.length} inputs`}<span aria-hidden="true">{all ? "↑" : "↓"}</span></button>}
    {query && !matches.length && <p className="fd-muted">No matching inputs.</p>}
    <AddInput editor={editor} />
  </div>;
}

function MeanEditor({ editor, worksheet = false }: { editor: Editor; worksheet?: boolean }) {
  return <><ParameterRow name={meanSymbol(editor.model)} description={active(editor.model).length ? "intercept" : locationLabel(editor.model)} value={editor.model.intercept} onChange={intercept => editor.update({ intercept })} />
    <TermList editor={editor} worksheet={worksheet} /></>;
}

function NestedFormula({ editor }: { editor: Editor }) {
  return <div className="fd-formula-tree">
    <div className="fd-formula-head"><NodeName>{editor.fixture.target}</NodeName><span>~</span><Family editor={editor} /><span>(</span></div>
    <div className="fd-call-body">
      <details className="fd-branch" open><summary><span className="fd-symbol">μ =</span><Predictor editor={editor} /></summary><div className="fd-branch-body"><MeanEditor editor={editor} /></div></details>
      <div className="fd-argument"><span className="fd-comma">,</span><ParameterRow name="σ" description={spreadLabel(editor.model)} value={editor.model.scale} onChange={scale => editor.update({ scale })} /></div>
      {editor.model.family === "StudentT" && <div className="fd-argument"><span className="fd-comma">,</span><ParameterRow name="ν" description="degrees of freedom" value={editor.model.df} onChange={df => editor.update({ df })} /></div>}
    </div><div className="fd-close-paren">)</div>
  </div>;
}

function FormulaLine({ editor, focus, setFocus, onTerm }: { editor: Editor; focus?: string; setFocus?: (id: string) => void; onTerm?: (id: string) => void }) {
  return <div className="fd-formula-block"><div className="fd-formula-head"><NodeName>{editor.fixture.target}</NodeName><span>~</span><Family editor={editor} /><span>(</span></div>
    <div className="fd-formula-arguments">
      <div><button type="button" className={`fd-arg-token ${focus === "mu" ? "is-active" : ""}`} onClick={() => setFocus?.("mu")}>μ =</button><Predictor editor={editor} onTerm={onTerm} /></div>
      <div><span className="fd-comma">,</span><button type="button" className={`fd-arg-token ${focus === "sigma" ? "is-active" : ""}`} onClick={() => setFocus?.("sigma")}>σ = {editor.model.scale.mode === "fixed" ? editor.model.scale.value : "σ"}</button>
        {editor.model.family === "StudentT" && <><span className="fd-comma">,</span><button type="button" className={`fd-arg-token ${focus === "df" ? "is-active" : ""}`} onClick={() => setFocus?.("df")}>ν = {editor.model.df.mode === "fixed" ? editor.model.df.value : "ν"}</button></>}
      </div>
    </div><div className="fd-close-paren">)</div>
    <details className="fd-full-formula"><summary>Full formula</summary><code>{editor.fixture.target} ~ {editor.model.family}(μ = {parameterText(editor.model.intercept, meanSymbol(editor.model))}{active(editor.model).map(t => ` + ${shortTerm(editor, t)}`).join("")}, σ = {parameterText(editor.model.scale, "σ")}{editor.model.family === "StudentT" ? `, ν = ${parameterText(editor.model.df, "ν")}` : ""})</code></details>
  </div>;
}

function FormulaInspector({ editor }: { editor: Editor }) {
  const [focus, setFocus] = useState("mu");
  const term = editor.model.terms.find(t => t.id === focus && t.included);
  const resolved = focus === "sigma" || focus === "df" && editor.model.family === "StudentT" || term ? focus : "mu";
  return <><FormulaLine editor={editor} focus={resolved} setFocus={setFocus} onTerm={setFocus} />
    <div className="fd-inspector"><div className="fd-inspector-heading"><button type="button" onClick={() => setFocus("mu")}>μ · {locationLabel(editor.model)}</button>
      {resolved === "sigma" ? <strong>σ · spread</strong> : resolved === "df" ? <strong>ν · tails</strong> : term ? <><span>›</span><NodeName>{term.label}</NodeName></> : <span>{active(editor.model).length ? `${active(editor.model).length} inputs` : "No inputs"}</span>}
    </div>
    {resolved === "mu" ? <MeanEditor editor={editor} /> : term ? <>
      <label className="fd-inspector-form">Form<select aria-label={`${term.label} inspector form`} value={term.form} onChange={e => editor.changeTerm(term.id, { form: e.target.value as Term["form"] })}>
        <option value="linear">Linear</option><option value="quadratic">Quadratic</option>{term.binary && <option value="indicator">Indicator</option>}
      </select></label>
      <div className="fd-focused-coefficient"><span className="fd-symbol">{coefficient(editor, term.id)}</span><Authority name={coefficient(editor, term.id)} value={term.beta} onChange={beta => editor.changeTerm(term.id, { beta })} /></div><TermOptions editor={editor} term={term} />
    </> : <ParameterRow name={resolved === "sigma" ? "σ" : "ν"} description={resolved === "sigma" ? spreadLabel(editor.model) : "degrees of freedom"} value={resolved === "sigma" ? editor.model.scale : editor.model.df} onChange={p => editor.update(resolved === "sigma" ? { scale: p } : { df: p })} />}
    </div>
  </>;
}

function ModelSheet({ editor }: { editor: Editor }) {
  const [section, setSection] = useState("mu");
  return <><FormulaLine editor={editor} focus={section} setFocus={id => setSection(id === "sigma" || id === "df" ? id : "mu")} />
    <section className="fd-sheet-section"><button type="button" className="fd-sheet-heading" aria-expanded={section === "mu"} onClick={() => setSection(section === "mu" ? "" : "mu")}><span>μ <small>{editor.model.family === "Normal" ? "Mean" : "Location"}</small></span><span>{active(editor.model).length} inputs {section === "mu" ? "−" : "+"}</span></button>
      {section === "mu" && <MeanEditor editor={editor} worksheet />}
    </section>
    <section className="fd-sheet-section"><button type="button" className="fd-sheet-heading" aria-expanded={section === "sigma"} onClick={() => setSection(section === "sigma" ? "" : "sigma")}><span>σ <small>Spread</small></span><span>{editor.model.scale.mode === "fixed" ? editor.model.scale.value : "Estimate"} {section === "sigma" ? "−" : "+"}</span></button>
      {section === "sigma" && <ParameterRow name="σ" description={spreadLabel(editor.model)} value={editor.model.scale} onChange={scale => editor.update({ scale })} />}
    </section>
    {editor.model.family === "StudentT" && <section className="fd-sheet-section"><button type="button" className="fd-sheet-heading" aria-expanded={section === "df"} onClick={() => setSection(section === "df" ? "" : "df")}><span>ν <small>Tails</small></span><span>{section === "df" ? "−" : "+"}</span></button>
      {section === "df" && <ParameterRow name="ν" description="degrees of freedom" value={editor.model.df} onChange={df => editor.update({ df })} />}
    </section>}
  </>;
}

function Candidate({ variant, fixture, index }: { variant: typeof VARIANTS[number]; fixture: Case; index: number }) {
  const [model, setModel] = useState(() => createModel(fixture));
  const [review, setReview] = useState(false);
  const update = (patch: Partial<Model>) => { setModel(previous => ({ ...previous, ...patch })); setReview(false); };
  const editor: Editor = { model, fixture, update, changeTerm: (id, patch) => update({ terms: model.terms.map(t => t.id === id ? { ...t, ...patch } : t) }) };
  const terms = active(model), latent = terms.find(t => t.kind === "latent");
  const params = [model.intercept, model.scale, ...(model.family === "StudentT" ? [model.df] : []), ...terms.flatMap(t => t.form === "quadratic" ? [t.beta, t.beta2] : [t.beta])];
  const estimated = params.filter(p => p.mode === "estimate").length;
  return <section className="fd-candidate" aria-label={variant.title} data-variant={variant.id}>
    <header className="fd-candidate-label"><span>{String.fromCharCode(65 + index)}</span><div><h2>{variant.title}</h2><p>{variant.note}</p></div></header>
    <article className={`fd-card fd-${variant.id}`}>
      <header className="fd-card-header"><span className="fd-owner"><i /> Analyst model</span><span className="fd-unfitted">Unfitted</span></header>
      <details className="fd-data"><summary><span className="fd-table-icon">▦</span><code>{fixture.table}</code><span>{fixture.rows} rows</span></summary><p>Recorded observations · {fixture.target}{terms.filter(t => t.kind !== "latent").map(t => `, ${t.label}`).join("")}</p><p>Model edits leave recorded values unchanged.</p></details>
      <div className="fd-design">{variant.id === "tree" ? <NestedFormula editor={editor} /> : variant.id === "inspector" ? <FormulaInspector editor={editor} /> : <ModelSheet editor={editor} />}</div>
      <footer className="fd-fit-footer">
        <div className="fd-fit-facts"><span>{estimated} estimated · {params.length - estimated} fixed</span><span>{terms.length ? "Conditional" : "Marginal"}</span></div>
        {latent && <div className="fd-fit-dependency"><span className="fd-latent-dot" /><NodeName latent>{latent.label}</NodeName><span>{model.latentSpecified ? "joint fit needed" : "model needed"}</span></div>}
        <button type="button" className="fd-fit-button" onClick={() => setReview(!review)}>Fit <span>{fixture.target}</span><span aria-hidden="true">→</span></button>
        {review && <div className="fd-review" role="status"><strong>Fit preview</strong><p>{latent ? `This specification uses latent ${latent.label}. ${model.latentSpecified ? "Choose the measurements to fit jointly; this card alone does not identify the latent model." : "Specify its distribution, then choose the measurements to fit jointly."}` : `${model.family} likelihood · ${fixture.rows} recorded rows · ${estimated} parameters to estimate.`}</p><small>Design prototype — no estimation was run.</small></div>}
        <details className="fd-settings"><summary>Settings <span>MLE</span></summary><p>Parameter starts and priors live with their parameters. Fitting and method settings are outside this interaction study.</p></details>
      </footer>
    </article>
  </section>;
}

export function FitDesignerLab() {
  const [caseId, setCaseId] = useState("reading");
  const [revision, setRevision] = useState(0);
  const [width, setWidth] = useState("standard");
  const fixture = CASES.find(c => c.id === caseId)!;
  return <main className={`fd-lab fd-width-${width}`}>
    <header className="fd-page-header"><a className="fd-brand" href="/workbench"><span>Σ</span> nudagitty <span className="fd-slash">/</span> design studies</a><span className="fd-prototype-label">INTERACTIVE PROTOTYPE</span></header>
    <section className="fd-intro"><div><p className="fd-eyebrow">FORMULA-LED EDITING</p><h1>Fit designer</h1><p>Three candidates. Same starting specification; each editor is independent.</p></div><div className="fd-prototype-note"><span>↳</span><p>Edit the family, inputs and parameters.<br />Fit previews the request; it does not run an analysis.</p></div></section>
    <div className="fd-review-controls"><div className="fd-case-switch" aria-label="Example specification">{CASES.map(c => <button type="button" aria-pressed={caseId === c.id} key={c.id} onClick={() => { setCaseId(c.id); setRevision(0); }}>{c.label}</button>)}</div>
      <div className="fd-review-tools"><label>Card width<select aria-label="Card width" value={width} onChange={e => setWidth(e.target.value)}><option value="standard">420 px</option><option value="narrow">340 px</option></select></label><button type="button" onClick={() => setRevision(r => r + 1)}>Reset edits ↺</button></div>
    </div>
    <div className="fd-case-note"><span className="fd-data-dot" /><span>{fixture.id === "reading" ? "Start with B alone. Add thermometer_A to its mean, then remove it again." : fixture.id === "measurement" ? "Supplied calibration: offset 0 and sensitivity 1. Inspect the latent input inside the mean." : "Illustrative IHDP specification. Inspect all 26 inputs, filter by name, or select terms for a batch edit."}</span></div>
    <div className="fd-comparison">{VARIANTS.map((variant, index) => <Candidate key={`${caseId}:${revision}:${variant.id}`} variant={variant} fixture={fixture} index={index} />)}</div>
    <footer className="fd-page-footer"><span><i className="fd-analyst-dot" /> Analyst choices <i className="fd-data-dot" /> Recorded data</span><a href="/fit-designer.html">New inline study →</a><span>Input lists expand into the page · no embedded scrollbars</span></footer>
  </main>;
}
