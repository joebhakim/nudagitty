import { EXAMPLE_DOMAINS, exampleModelDocument, EXAMPLES, setupScript } from "@nudagitty/core";
import { useMemo, useState } from "react";

interface RenderedExample {
  id: string;
  title: string;
  domain: string;
  reviewStatus?: "pending_review";
  draft?: {
    dataShape: string;
    logic: string;
    userValue: string;
  };
  text: string;
}

const RENDERED_EXAMPLES: RenderedExample[] = EXAMPLES.flatMap((example) => {
  const document = exampleModelDocument(example.id);
  return document ? [{
    id: example.id,
    title: example.title,
    domain: example.domain,
    reviewStatus: example.reviewStatus,
    draft: example.draft,
    text: setupScript(document, 1)
  }] : [];
});

export function SetupSummary() {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const visible = useMemo(() => normalizedQuery.length === 0
    ? RENDERED_EXAMPLES
    : RENDERED_EXAMPLES.filter((example) =>
        `${example.title} ${example.id} ${example.domain} ${example.draft?.dataShape ?? ""} ${example.draft?.logic ?? ""} ${example.draft?.userValue ?? ""} ${example.text}`.toLowerCase().includes(normalizedQuery)),
  [normalizedQuery]);

  return (
    <div className="setup-summary-root">
      <header className="setup-summary-header">
        <div className="setup-summary-heading">
          <a href="/" className="setup-summary-back">← app</a>
          <div>
            <h1>Compact setup summary</h1>
            <p>Every example as the boxless, one-glyph-per-node setup script. WIP mechanisms are placeholders pending review.</p>
          </div>
        </div>
        <label className="setup-summary-search">
          <span>filter examples</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="title, id, warning, node…"
          />
        </label>
        <details className="setup-summary-key">
          <summary>Glyph key</summary>
          <div>
            <p><b>position</b> τ exposure · Υ outcome · ∧ confounder · ∨ collider · → mediator · ↑ treatment-only · ↓ outcome-only · ø inert</p>
            <p><b>operations</b> | adjusted · ⊂ selected · ⊢ declared instrument · ◌ unmeasured</p>
            <p><b>family</b> ∼ continuous · ½ binary · ≥ two-part · &gt; positive · λ count · χ categorical · ≤ ordinal · % proportion</p>
            <p><b>authority</b> · plumbing/unset · x observed replay · ^ fitted · * authored</p>
          </div>
        </details>
        <div className="setup-summary-count" role="status">{visible.length} / {RENDERED_EXAMPLES.length} examples</div>
      </header>

      <main className="setup-summary-main">
        {EXAMPLE_DOMAINS.map((domain) => {
          const examples = visible.filter((example) => example.domain === domain.id);
          if (examples.length === 0) return null;
          return (
            <section className="setup-summary-domain" key={domain.id} aria-labelledby={`domain-${domain.id}`}>
              <div className="setup-summary-domain-head">
                <h2 id={`domain-${domain.id}`}>{domain.label}</h2>
                <span>{examples.length}</span>
              </div>
              <div className="setup-summary-grid">
                {examples.map((example) => (
                  <article className="setup-summary-example" key={example.id} data-example-id={example.id}>
                    <div className="setup-summary-id-row">
                      <code className="setup-summary-id">{example.id}</code>
                      {example.reviewStatus === "pending_review" && <span className="setup-summary-wip">WIP · pending review</span>}
                    </div>
                    {example.draft && (
                      <div className="setup-summary-review">
                        <p><b>Data</b>{example.draft.dataShape}</p>
                        <p><b>Logic</b>{example.draft.logic}</p>
                        <p><b>User value</b>{example.draft.userValue}</p>
                      </div>
                    )}
                    <pre className="setup-summary-script">{example.text}</pre>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
        {visible.length === 0 && <p className="setup-summary-empty">No examples match “{query}”.</p>}
      </main>
    </div>
  );
}
