import { builtInDatasets, EXAMPLE_DOMAINS, EXAMPLES } from "@nudagitty/core";
import type { ExampleDomain, ExampleModel } from "@nudagitty/core";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useEffect, useMemo, useRef, useState } from "react";
import { isExampleVerified, verifiedExamples } from "./visibility";

function normalizedSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase();
}

export function searchExamples(examples: ExampleModel[], query: string): ExampleModel[] {
  const terms = normalizedSearchText(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return examples;
  return examples.filter((example) => {
    const domain = EXAMPLE_DOMAINS.find((candidate) => candidate.id === example.domain);
    const haystack = normalizedSearchText([
      example.id,
      example.title,
      example.summary,
      domain?.label,
      domain?.description,
      example.draft?.dataShape,
      example.draft?.logic,
      example.draft?.userValue,
      example.code
    ].filter(Boolean).join(" "));
    return terms.every((term) => haystack.includes(term));
  });
}

const DATASET_DOMAIN = { id: "datasets" as const, label: "Datasets", description: "Recorded data, ready for you to build and fit a model." };
type MenuDomain = ExampleDomain | "datasets";

export function ExampleMenu(props: { activeExampleId: string | null; workspaceModified?: boolean; onSelect: (id: string) => void; onSelectDataset: (id: string) => void; onOpenGlossary?: () => void; compact?: boolean }) {
  // "Include WIP examples" (default on) exposes every example; off restricts to the curated
  // (verified / joe-approved) allowlist. Lets us sanity-check changes against the full set.
  const [includeWip, setIncludeWip] = useState<boolean>(() => {
    try { return localStorage.getItem("nudagitty.includeWip") !== "0"; } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem("nudagitty.includeWip", includeWip ? "1" : "0"); } catch { /* ignore */ }
  }, [includeWip]);

  const wipCount = EXAMPLES.length - verifiedExamples().length;
  const examples = useMemo(() => includeWip ? EXAMPLES.slice() : verifiedExamples(), [includeWip]);
  const datasets = useMemo(() => builtInDatasets().map((dataset) => ({
    id: `dataset:${dataset.id}`, datasetId: dataset.id, title: dataset.label,
    summary: dataset.blurb, domain: DATASET_DOMAIN.id,
    rows: dataset.rows, columns: dataset.columns
  })), []);
  const choices = [...examples, ...datasets];
  const domains = [...EXAMPLE_DOMAINS.filter((domain) => examples.some((example) => example.domain === domain.id)), DATASET_DOMAIN];
  // Look the active example up against the full set so the trigger title is right even when
  // the toggle is off and a WIP example is loaded.
  const activeExample = EXAMPLES.find((example) => example.id === props.activeExampleId);
  const activeDomain = domains.find(domain => domain.id === activeExample?.domain)?.id ?? domains[0]?.id ?? "datasets";
  const [open, setOpen] = useState(false);
  const [highlightedDomain, setHighlightedDomain] = useState<MenuDomain>(activeDomain);
  const [query, setQuery] = useState("");
  const [searchDomain, setSearchDomain] = useState<MenuDomain | "all">("all");
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setHighlightedDomain(activeDomain);
  }, [activeDomain]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => searchInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const searchMatches = useMemo(() => {
    const terms = normalizedSearchText(query).split(/\s+/).filter(Boolean);
    return [...searchExamples(examples, query), ...datasets.filter((dataset) => {
      const haystack = normalizedSearchText(`${dataset.title} ${dataset.summary} datasets`);
      return terms.every((term) => haystack.includes(term));
    })];
  }, [examples, datasets, query]);

  // Dataset imports remain available when every workspace example is WIP and hidden.
  if (choices.length === 0) return null;

  const searching = normalizedSearchText(query).length > 0;
  const matchingDomains = domains.filter((domain) => searchMatches.some((example) => example.domain === domain.id));
  const highlighted = domains.find((domain) => domain.id === highlightedDomain) ?? domains[0];
  // Curated examples first within each domain, WIP ones after (stable sort keeps source order).
  const domainExamples = (searching
    ? searchMatches.filter((example) => searchDomain === "all" || example.domain === searchDomain)
    : choices.filter((example) => example.domain === highlighted?.id))
    .sort((a, b) => Number("datasetId" in b || isExampleVerified(b.id)) - Number("datasetId" in a || isExampleVerified(a.id)));
  const resultDomain = searchDomain === "all" ? null : domains.find((domain) => domain.id === searchDomain);
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setQuery("");
      setSearchDomain("all");
    }
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={handleOpenChange}>
      <div className="example-menu">
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="Examples"
            className="example-menu-trigger"
          >
            <span className="example-menu-trigger-text">
              <span className="example-menu-label">{props.compact ? "More examples" : props.workspaceModified ? "Workspace" : "Examples"}</span>
              {!props.compact && <span className="example-menu-title">
                {activeExample
                  ? <>{props.workspaceModified ? "Based on " : ""}{activeExample.title}</>
                  : props.workspaceModified ? "Autosaved draft" : "Choose one"}
              </span>}
              {!props.compact && props.workspaceModified && <span className="example-modified-badge">Modified</span>}
              {!props.compact && activeExample && !isExampleVerified(activeExample.id) && <span className="example-wip-badge">WIP</span>}
            </span>
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          className="example-menu-popover"
          aria-label="Example choices"
          aria-labelledby="example-menu-content-label"
          align="start"
          side="bottom"
          sideOffset={-1}
          collisionPadding={8}
        >
            <span id="example-menu-content-label" className="screen-reader-only">Example choices</span>
            <div className="example-sheet-head">
              <div>
                <strong>Examples</strong>
                <span>{highlighted?.label}</span>
              </div>
              <button type="button" aria-label="Close menu" onClick={() => handleOpenChange(false)}>close</button>
            </div>
            <label className="example-search">
              <span className="screen-reader-only">Search examples</span>
              <input
                ref={searchInput}
                type="search"
                value={query}
                placeholder="Search examples — dose, longitudinal, outcomes…"
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSearchDomain("all");
                }}
                onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }}
              />
              <span className="example-search-count" aria-live="polite">
                {searching ? `${searchMatches.length} result${searchMatches.length === 1 ? "" : "s"}` : `${examples.length} examples · ${datasets.length} datasets`}
              </span>
            </label>
            <div className="example-domain-list" aria-label="Example domains">
              <label className="example-wip-toggle" title="Show work-in-progress examples that aren't curated yet">
                <input type="checkbox" checked={includeWip} onChange={(event) => setIncludeWip(event.target.checked)} />
                <span>Include WIP{wipCount > 0 ? ` (${wipCount})` : ""}</span>
              </label>
              {searching && (
                <button
                  type="button"
                  className={searchDomain === "all" ? "active" : ""}
                  aria-pressed={searchDomain === "all"}
                  onClick={(event) => { event.preventDefault(); setSearchDomain("all"); }}
                >
                  <span>All results</span>
                  <small>{searchMatches.length}</small>
                </button>
              )}
              {(searching ? matchingDomains : domains).map((domain) => (
                <button
                  type="button"
                  className={(searching ? domain.id === searchDomain : domain.id === highlightedDomain) ? "active" : ""}
                  aria-pressed={searching ? domain.id === searchDomain : domain.id === highlightedDomain}
                  onMouseEnter={() => { if (!searching) setHighlightedDomain(domain.id); }}
                  onFocus={() => { if (!searching) setHighlightedDomain(domain.id); }}
                  onClick={(event) => {
                    event.preventDefault();
                    if (searching) setSearchDomain(domain.id);
                    else setHighlightedDomain(domain.id);
                  }}
                  key={domain.id}
                >
                  <span>{domain.label}</span>
                  {searching && <small>{searchMatches.filter((example) => example.domain === domain.id).length}</small>}
                </button>
              ))}
            </div>
            <div className="example-choice-list">
              <div className="example-choice-head">
                <strong>{searching ? resultDomain?.label ?? "Search results" : highlighted?.label}</strong>
                <span>{searching
                  ? `${domainExamples.length} results match “${query.trim()}”.`
                  : highlighted?.description}</span>
                {!searching && highlighted?.id === "disambiguation" && props.onOpenGlossary && (
                  <button
                    type="button"
                    className="example-glossary-link"
                    onClick={() => { setOpen(false); props.onOpenGlossary!(); }}
                  >
                    Open the glossary →
                  </button>
                )}
              </div>
              {domainExamples.length === 0 && (
                <div className="example-search-empty">
                  <strong>No matching examples or datasets</strong>
                  <span>Try a mechanism, outcome, field, or variable name.</span>
                </div>
              )}
              {domainExamples.map((example) => (
                <DropdownMenu.Item key={example.id} asChild onSelect={() => "datasetId" in example ? props.onSelectDataset(example.datasetId) : props.onSelect(example.id)}>
                  <button
                    type="button"
                    className={example.id === props.activeExampleId ? "active" : ""}
                  >
                    <strong className="example-choice-title-row">
                      <span className="example-choice-title">{example.title}</span>
                      {searching && searchDomain === "all" && (
                        <span className="example-domain-badge">{domains.find((domain) => domain.id === example.domain)?.label}</span>
                      )}
                      {"datasetId" in example ? <span className="example-domain-badge">{example.rows} rows × {example.columns} cols</span> : !isExampleVerified(example.id) && (
                        <span className="example-wip-badge">
                          {example.reviewStatus === "pending_review" ? "WIP · pending review" : "WIP"}
                        </span>
                      )}
                    </strong>
                    <span>{example.summary}</span>
                  </button>
                </DropdownMenu.Item>
              ))}
            </div>
        </DropdownMenu.Content>
      </div>
    </DropdownMenu.Root>
  );
}
