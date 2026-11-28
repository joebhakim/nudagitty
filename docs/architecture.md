# Architecture

The application authors one `ModelDocument` (schema 5). Observations, generating mechanisms,
causal assertions and analysis questions are separate facts. A fitted joint distribution can
supply values to existing SEM equations without creating a second editable model.

## Ownership

| Owner | Responsibility |
| --- | --- |
| `packages/core/src/data/` | Dataset registry, asset identity, fingerprints, columns, observed bindings and import |
| `model/` | Current document construction, command transactions, scenario/analysis intent and provenance |
| `model/sources/` | Copula and fitted-distribution activation, membership, replacement and restoration |
| `compatibility/` | Old-document migration, legacy computation projections, old fit/replay adapters |
| `resolution/` | Validate/materialize authoring intent into scenario-independent `ResolvedDgp` |
| `fit/` | Equation, outcome, propensity, Gaussian and copula fitting |
| `stats/` | Shared numerical kernels with explicit missing-value, regularization and failure contracts |
| `simulation/` | Preparation, source providers, scalar/optimized execution and conditioning |
| `analysis/`, `longitudinal/` | Identification, estimators and literature-specific analyses |
| `probabilistic/` | Factor compilation, likelihood/posterior inference, run compatibility and binding |
| `examples/` | Catalogue, fixture loading, built-in picker metadata and demonstrations |
| `apps/web/src/app/` | App composition, routes, document state, persistence, telemetry and worker lifecycle |
| `workbench/canvas/`, `workbench/editing/` | Graph rendering, interaction, mechanism and scenario editing |
| `workbench/data/`, `workbench/sources/`, `workbench/inference/` | Observations, joint sources and advanced inference |
| `workbench/results/` | Results, with adjustment, comparison, question and diagnostic code grouped by responsibility |
| `workbench/examples/`, `workbench/tutorial/` | Example navigation, explanations, glossary and guided workflows |
| `pages/` | Standalone galleries, explainers, modeling and paper views |
| `shared/` | Reusable controls, charts, labels and simulation summaries; no app or feature imports |

Only the package API (`core/src/index.ts`) and browser entry (`web/src/main.tsx`) live directly
under their source roots. Types, constants and unit tests sit beside their owning implementation.
Graph types belong to `graph/`, simulation contracts to `simulation/`, and serialized legacy
documents to `compatibility/`; the public core exports remain available through the package API.
Golden simulation fixtures live under `simulation/__golden__/`.

Web features own their components, hooks, computations and styles. `app/styles/index.css` preserves
the shared cascade order while importing feature styles from their owners. `app/workers/workerTask.ts`
owns worker completion, cancellation, timeout and synchronous fallback; worker scripts sit alongside it.

The root core barrel is the web app's package API. Internal core code imports owners directly.
`npm run check:boundaries` rejects core-to-web imports, internal use of the public barrel,
runtime import cycles, and upward dependencies from data registry/identity or generic construction.
It also checks the source-root entrypoints and the independence of shared web modules.
The constructor does not load the example catalogue. Compatibility code is retained where a real
old-format or estimator caller needs it; it is not a second authoring lifecycle.

## Document lifecycle and parameter authority

`createModelDocument` creates current intent. `hydrateModelDocument` migrates saved versions and
validates persisted materialization; loading never silently estimates or activates a fit.
`applyDgpCommand` is the transaction boundary. Successful edits commit once to the workbench store,
including undo history. Invalid transactions report a conflict without partially changing the model.

Every parameter slot has an authority: authored, fitted, derived or unset. Fits retain recipes,
input identities and materialized results. Constraints such as an imposed effect derive their
owned coefficients. Editing a fitted functional form makes the fit stale; explicit refitting
recomputes it. Dragging nodes changes layout without changing simulation signatures.

`legacyComputationDocument` is a read projection for existing estimators and output modules.
It derives legacy roles and resolved values from current intent. It does not accept live authoring
writes. Versioned compatibility names remain on actual serialized formats and migration functions.

### Compatibility boundaries

There are three separate reasons old-format code remains:

- **Saved files and links.** Hydration accepts document schemas 2–5; the web decoder also retains
  old snapshot envelopes and compressed/uncompressed compact links. Migrations validate persisted
  materialization rather than silently fitting. The v3 response-law reset and its notice are deliberate.
- **Existing SEM and examples.** Equation fitting, imposed effects, two-part responses, copulas and
  replay still have callers using `LegacyGraphDocument`. The package exports these operations directly
  from their owners; an additional compatibility re-export facade is unnecessary.
- **Current read projections.** Some workbench controls and estimators still consume
  `legacyComputationDocument`. These are migration targets, not evidence that the underlying features
  can be deleted. Graph edits should use canonical intent, not write the projection back as authority.

Named dataset access shares `data/identity.ts:createDatasetAccess`. Each caller supplies its lookup
policy: live fitting/simulation allow carried data then the runtime registry; saved-file migration
allows carried data then built-ins, unless a caller explicitly supplies a different resolver. Do not
collapse that policy difference when consolidating the mechanics.

Canvas commands edit the selected facet's canonical graph directly. They do not round-trip through
`legacyComputationDocument`; copula values alone are read from resolution when a copula exists.
The canvas and joint editor share the same eligibility rule. `data/queries.ts` reads current attachments
and empirical blocks directly, adapting lookup edges only for actual v2 callers.

Stored built-in examples in `examples/documents.json` are current schema-5 authoring documents,
including fitted/derived materialization. The loader only clones them. The old runtime law upgrade,
parameter-reference rewrite, refit and v3 fixture generator have been removed. Change stored examples
in that document source, or add a native builder beside the existing Friedman/thermometer/car/DR
builders. Do not regenerate them through the v3 saved-file migration: that migration deliberately resets
ambiguous defaults. The retired old-format configurators are replaced by frozen regression inputs in
`compatibility/fixtures/legacyExamples.json`, loaded only by tests. These preserve the original documents
(including undefined/nonfinite entries) independently of current constructors and migrations. Shared layout
and table-import helpers remain in `examples/builders.ts`.

## Observations, sources and execution

Attached rows remain the fitting target regardless of the per-node Data/DGP forward-value choice.
Fitting updates the working parameters without switching a Data-active node to DGP. Parameter
bindings survive source switches; replacing observations marks them stale without erasing their
values. Optional reference models are comparisons, not declarations of where data originated.
Distribution-source activation validates data identity and complete membership,
replaces overlaps atomically, and remembers earlier policies for restoration. Source membership is
shared by the canvas, mechanism inspector and result panel. Source clouds do not assert causality.

The canonical path is document → resolution → preparation → scenario binding → execution.
Scenario-dependent providers are explicit inputs alongside `ResolvedDgp`; see the
[execution contract](simulation-execution-contract.md). Interventions take precedence over providers.
A missing/incompatible active source refuses simulation rather than supplying invented fitted values.

The common node/edge editor specifies working likelihood factors and their parameters.
[Factor inference](probabilistic-modeling-inference.md), the bounded
[joint distribution workflow](distribution-sources.md), and [manual mixture EM](em-workshop.md)
share the existing graph and parameter bindings. EM stores its pending responsibilities alongside
the current point; E does not update parameters and M does not silently run another E-step.
Arbitrary fitted-source causal estimation remains a separate integration task.

## Results and presentation

Core returns estimates and diagnostics. Web computation adapters collect simulation rows and attach
labels/plot domains. Example interpretation is separate from estimator kernels; study-specific
assumptions and longitudinal versus cross-sectional methods remain distinct. Equivalent Demo/Pro
pair requests reuse the same computed result.

A source-node histogram shows observed density. Its dashed curve is the fitted unconditional marginal,
using component means and covariance diagonals on the same density scale. It is unchanged by scenario
interventions or filtering. The source result plot compares observations with current generated rows;
the fit preview uses candidate-generated rows. Factor mini-plots use analytic PDFs/PMFs where
supported, independently of the Data/DGP source; unsupported analytic forms use labelled draws.
Histogram assignment is shared; callers explicitly choose count, probability-mass or density weights.
See [chart contracts](chart-layout-invariants.md) and [causal operations](causal-operations.md).

## Verification

- `npm test`: routine behavior contracts.
- `npm run test:scientific`: retained golden mechanisms and numerical/literature references.
- `npm run test:compatibility`: old documents, projections and share formats.
- `npm run test:all`: the union, with no duplicate suite membership.
- `npm run typecheck`, `npm run check:boundaries`, `npm run build`.
- Built-preview Playwright checks: source/inference, SEM editing, history, worker fallback, routing,
  persistence and responsive layouts. Optional simulation/authoring oracle specs use `NUDAGITTY_A6=1`
  and `NUDAGITTY_B4=1`.

There is one all-catalogue smoke pass. Golden fixtures cover representative mechanisms; numerical
reference changes require an explanation. Research notes retain scientific provenance, not current
implementation instructions. [ROLLING_TODOS.md](../ROLLING_TODOS.md) is the only active backlog.

## Generator/analyst comparisons

`ModelDocument.referenceDgp` is an optional independent specification made from the same
graph, DGP intent, scenario and materialization types as the main analyst document.
`model/modelFacets.ts` routes scientific edits to one specification, synchronizes shared
variable identity/layout, and provides the union graph for display. Observations have one
owner in `document.data`; only explicit sample generation changes them.

`StatisticalFactorIntent.jointTerms` owns multi-parent contributions, so an interaction
is evaluated once at the response input junction. Single-parent contributions remain
relations. Both lower through the same expression/likelihood kernel and existing fitting
pipeline; Gaussian models affine in free coefficients use unpenalized OLS with SSE/n.

`simulation/referenceDgp.ts` generates explicit paired samples; `modelComparison.ts`
compares conditional means on the attached complete rows. Neither uses the legacy
scalar-equation simulator as a fallback. The web `workbench/modeling/` module owns the
shared facet editor, junction controls, color vocabulary, and comparison results.
The [Friedman workshop](friedman-workshop.md) records numerical references and current
capability boundaries.

## Causal estimators and model ownership

`AnalysisPlan.modelSource` selects `canvas` or explicit `legacy` settings (missing on
older saves means legacy). `longitudinal/estimation/models.ts` resolves shared inputs;
`canvasModels.ts` obtains point predictions from the authored treatment/outcome
factors and compatible fixed/fitted parameters. OR, IPW, AIPW, matching, g-estimation
and overlap diagnostics consume those models; none invents a private canvas fit.
`ipwNormalization` records Hájek or Horvitz–Thompson. Smoothing and legacy binning
remain explicitly labeled; clipping and weight caps are absent. `fit/glm.ts` is the
shared unpenalized GLM implementation. See [audit boundaries](estimator-audit.md) and
[the independent four-model reference](doubly-robust-workshop.md).


## Recorded observations and model membership

`graph.nodes` is the shared variable registry and layout; `analystNodeIds` explicitly records
analyst membership (older documents infer their existing membership). The analyst graph owns
its edges. `referenceDgp.graph` owns independent generator variables and edges. Facet edits
preserve the other specification, and removing a model member retains a variable with recorded
columns. Shared label/layout changes are separate from each specification's variable semantics.

An attachment names a recorded table column. If several tables supply a variable, the first
attachment is the selected fitting table; `useObservationDataset` changes that ordering for the
selected table's variables and invalidates affected active fits. Observed plots and the inference
compiler use the same selection rule. Cross-table likelihoods cannot assume row pairing.
`generatedFrom` on the dataset descriptor stores its seed, size, signature and immutable generator
snapshot. Sampling creates a new table and preserves older tables and attachments. Generator edits
never alter these descriptors. Known-generator benchmarks resolve through the selected table;
a manually authored reference model alone is not provenance for arbitrary imported observations.

The primary model editor applies to imports and comparison documents alike. Existing equation-only
SEM forms retain their specialized controls until equivalent likelihood editing is implemented.
The independent observation explorer reuses the adaptive XY renderer with actual aligned rows;
its axes and table selection do not modify causal questions, model topology, or fitting attachments.
