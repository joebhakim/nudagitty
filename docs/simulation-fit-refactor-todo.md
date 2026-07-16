# Simulation semantics + `fitDgp` refactor TODO

Status: complete on `canary` through A6 and B4. The implementation closeout is `b7f545b`; its full automated,
build, fixture, and app-oracle evidence is recorded below. The prototype lifecycle originally planned as B2
has been replaced by a schema-versioned authoring-intent/resolution architecture. Schema-v2 public API
adapters remain quarantined for the later public-types pass; they are no longer live authoring state or a
construction dependency. Performance work remains deliberately separate from this refactor.

This is the working checklist for two related cleanups:

1. make every simulation path implement one explicit set of structural semantics; and
2. replace the prototype fit/provenance lifecycle with explicit data attachments, generative sources,
   parameter authorities, fit recipes, constraints, and a resolved execution model.

The unrelated public-type audit, dense-graph analysis caps, and literal-NUL source separators are deliberately
deferred until these two refactors are complete. The schema-v3 boundary required to remove the prototype
lifecycle belongs to B2 and is not deferred with the broader public-type audit.

## Working rules

- [x] Keep filesystem moves and semantic changes in separate commits.
- [x] Preserve the `@nudagitty/core` public surface during the mechanical split.
- [x] Treat RNG consumption and seeded reproducibility as compatibility behavior.
- [x] Explain every golden-snapshot change; do not rebaseline unexplained movement.
- [x] Run automated checks while the same commit is manually inspected in the browser.
- [x] Record the commit hash beside every manual result so an eyeball pass is reproducible.

## Track A — harmonize simulation semantics

### A0. Freeze the contract before moving code

- [x] Write `docs/simulation-execution-contract.md` covering the intended value-source precedence:
  `dynamic intervention > hard do() > joint/root provider > replay/root/structural equation`.
- [x] Keep dynamic interventions and joint-root draws as separate executor inputs. A joint draw must stand
  below a hard `do()` without relying on a callback convention.
- [x] Define the replacement for the conceptual `forceDraw` boolean as two named policies:
  - `representative`: respect the node's expected-value/sample display setting;
  - `stochastic`: draw every stochastic response for population simulation.
- [x] Document that the representative pass is a plug-in structural trajectory, not generally `E[Y]`.
- [x] State that replay means the data cell bypasses the node equation, other structural parents, noise,
  and response-family realization.
- [x] State that conditioning is a sampling/inference policy around the DGP, not another DGP evaluator.
- [x] Document the current seed domains for representative, empirical, and intervened runs.
- [x] Decide and document the internal meaning of `SimulationResult.values`, `nodeStates.value`, and
  `nodeStates.empirical.mean`; defer any public rename until the later public-types pass.

### A1. Add automated characterization and parity coverage

- [x] Add a direct parity harness that runs the same graph/spec/order through interpreted and optimized
  execution with the same seed (it will move to `PreparedDgp` when A2 introduces that type).
- [x] Compare full per-node sample arrays by canonical binary SHA-256, not only means/variances; locate the
  first raw value on a hash mismatch.
- [x] Add an RNG sentinel assertion: call count and the hash of the next eight draws must also match.
- [x] Cover roots, structural nodes, both interactions, absorbing edges, disabled edges, and all edge forms.
- [x] Cover every realized response family: continuous, binary, count, ordinal, categorical, positive,
  proportion, and semicontinuous.
- [x] Cover representative versus stochastic realization explicitly.
- [x] Cover dynamic-intervention versus hard-override precedence.
- [x] Verify hard overrides and dynamic interventions canonicalize count, ordinal, and categorical values
  identically in interpreted and optimized execution before descendants consume them.
- [x] Cover hard override versus root-provider precedence once A2/A3 replaces the copula callback convention
  with an explicit root-provider seam.
- [x] Verify a dynamic-intervention callback sees only the current partial row, never downstream values from
  the preceding sample.
- [x] Verify runtime datasets work when `runIntervenedEmpiricalSimulation` is called without first calling
  `runSimulation`.
- [x] Add optimized/interpreted replay parity for continuous, binary, count, ordinal, and categorical data,
  plus conditioned interpreted contracts for positive, proportion, and semicontinuous replay.
- [x] Specifically lock the intended fix: replayed count/ordinal/categorical cells are not re-drawn by the
  interpreted path when conditioning disables the optimized path.
- [x] Retain the joint golden fingerprint coverage added by the dependence redesign; the full golden suite
  passes without rebaselining.

### A2. Prepare the model once

#### A2′ completed scope: organizational consolidation only

- [x] Add internal `prepareDgp(graph, spec)` plus `PreparedDgp`, `PreparedNode`, and `PreparedEdge`.
- [x] Make preparation the single owner of runtime dataset registration, active-edge filtering, graph and
  disabled-edge diagnostics, topological ordering/cycle status, normalized node/variable/mechanism facts,
  selection normalization, empirical sample count, and copula activation/preparation.
- [x] Pre-resolve stable node/edge indices and incoming regular, absorbing, and lookup groups while retaining
  the legacy parallel-edge first-match and last-lookup classification exactly.
- [x] Route representative, interpreted, conditioned empirical, optimized-plan, and analytic-joint paths
  through the same prepared facts; no executor normalizes models or scans the graph while drawing a row.
- [x] Add independent shadow-preparation characterization plus raw-row/RNG parity coverage; retain all
  existing result and golden tests without rebaselining.
- [x] Keep `PreparedDgp` and prepared-plan entry points out of the package barrel while preserving all existing
  public function signatures exactly.

A2′ deliberately does **not** add caching, scenario batching, output projection, worker changes, packed
operators, benchmarks, or kernel/RNG tuning. Those are performance work to revisit separately. It also does
not adopt the target replay contract, capability/decline-result types, or the intervened-result cleanup; those
remain explicit semantic follow-ons below. A3 subsequently delivered the root-provider seam and canonical
scalar evaluator.

- [x] Add `prepareDgp(graph, spec)` as the single owner of:
  - runtime dataset registration;
  - active directed-edge filtering;
  - disabled-edge and graph-kind diagnostics;
  - topological ordering/cycle failure;
  - normalized nodes, variables, mechanisms, and incoming edges;
  - replay/source classification; and
  - analytic/optimized capability flags.
- [x] Introduce backend-neutral `PreparedDgp`, `PreparedNode`, `PreparedEdge`, capability, and scenario types.
- [x] Keep structural preparation reusable when only overrides, selections, seed, realization policy, or a
  dynamic strategy changes.
- [x] Pre-resolve regular, absorbing, and lookup parents instead of scanning graph edges inside sample loops.
- [x] Encode canonical edge, interaction, gate, sampler, and response-family operators in the semantic plan;
  leave JavaScript closures, typed layouts, and future opcode/WASM lowering to execution backends.
- [x] Return analytic/optimized capability decisions with decline reasons rather than unexplained `null`.
- [x] Add a shadow-preparation test that compares prepared facts to every legacy derivation before consumers
  migrate.
- [x] Move no execution behavior in the first preparation commit.

### A3. Establish one canonical node evaluator

- [x] Implement source precedence once.
- [x] Implement root, replay, and structural-node evaluation once.
- [x] Implement predictor construction once: intercept, regular contributions, interactions, noise, gate,
  absorbing contributions, then response realization.
- [x] Make optional contribution tracing a flag/output of the evaluator rather than a separate loop.
- [x] Migrate the representative pass to the prepared evaluator.
- [x] Migrate the slow empirical loop to the prepared evaluator.
- [x] Migrate dynamic-intervention simulation to the prepared evaluator; optimized execution shares the same
  external-source resolver and remains a separately parity-checked lowering.
- [x] Preserve the existing seed partitions and expected-value display behavior during migration.

### A4. Make optimized execution a backend, not a second semantics

- [x] Make the optimized batch runner consume `PreparedDgp`.
- [x] Reuse the same prepared response-family and edge functions; remove its duplicate family switch where
  practical.
- [x] Retain the existing typed-array row storage and lowered parent/interaction access in the backend.
- [x] Ensure the optimized backend cannot silently acquire a different replay or intervention contract.
- [x] Delete the duplicated response-family and special-cased edge formulas only after raw-array/RNG parity
  passes.

The separate A4 performance pass remains deferred: benchmark representative examples, then consider packed
layouts, batching, caching, workers, RNG/kernel changes, or WASM only with measured evidence.

### A5. Put conditioning around the canonical executor

- [x] Keep rejection sampling as post-row matching around canonical forward draws.
- [x] Express guided root/noise draws as proposal adapters that return a draw and log weight.
- [x] Keep response-family finalization in the canonical evaluator after a proposed noise/root draw.
- [x] Derive analytic and linear-Gaussian-importance eligibility from `PreparedDgp` capabilities.
- [x] Verify conditioning changes the target population, not the structural meaning of any replayed node.
- [x] Keep analytic sampling as an explicit specialized backend, with a reason when it declines.

### A6. Manual distribution oracle — parallel browser pass

For each item, record `commit / example or setup / pass-fail / surprising detail`. These are shape and
direction checks, not substitutes for numerical tests.

- [x] **Normal root:** `N(10, 2)` is bell-shaped around 10 with spread about 2; changing only the seed changes
  the draw, not the empirical shape.
- [x] **Binary root:** `Bernoulli(.25)` has only 0/1 bars with roughly 25% ones; representative expected-value
  mode displays `.25`, while stochastic mode displays 0 or 1.
- [x] **Poisson count:** `lambda=4` has non-negative integer support, right skew, and mean/variance near 4;
  increasing a parent on a log-mean link shifts the distribution right.
- [x] **Ordinal:** only `0..K-1` occur; increasing the predictor moves mass toward higher ordered levels
  without inventing intermediate values.
- [x] **Categorical:** at predictor 0, the current symmetric softmax is roughly balanced; positive and
  negative predictors move mass toward opposite ends, with no invalid category ids.
- [x] **Positive/log-linked:** support stays positive and right-skewed; a positive coefficient acts
  multiplicatively rather than as a constant additive shift.
- [x] **Proportion/logit-linked:** values remain in `[0,1]`; raising the predictor moves the mass right and
  shows saturation near the boundaries.
- [x] **Semicontinuous:** a visible point mass at zero plus a positive tail; moving a gate coefficient changes
  participation, while moving an amount coefficient changes the positive tail.
- [x] **Absorbing binary:** an earlier event cannot be undone downstream; setting the absorbing parent to 1
  forces or raises the later-event probability as authored.
- [x] **Product interaction:** the `X x Z` response surface changes conditional slope/sign as the modifier
  changes; it must not look like two unrelated main effects.
- [x] **Nonlinear edges:** threshold, smooth threshold, saturation, piecewise, Hill/Emax, log-linear, power,
  and spline scatterplots have the authored qualitative shape.
- [x] **Hard `do()`:** the intervened node becomes a point mass; ancestors do not move; descendants move in
  the authored direction.
- [x] **Selection versus intervention:** conditioning changes the observed selected population; `do()` cuts
  the target's incoming mechanism. A collider-selection example should look different from intervention.
- [x] **Replay:** a replayed column retains its empirical support and recognizable histogram. In particular,
  a count column must not become a fresh Poisson and ordinal/categorical columns must not be reclassified.
- [x] **Dynamic strategy:** always/never/dynamic treatment curves are ordered as the authored DGP suggests,
  and repeated execution does not show cross-row contamination.
- [x] **Dependence smoke test:** after the executor refactor, copula/joint examples retain their marginal
  histograms, visible joint shape/tail behavior, and intervention behavior.
- [x] **Representative-value sanity:** where nonlinear propagation makes the representative trajectory differ
  from the empirical mean, the UI does not imply they are the same quantity.

Reusable app pass: run `cd apps/web && npm run oracle:simulation` (set
`PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium` when using a system Chromium). It records numerical UI checks,
manual shape prompts, and screenshots under `apps/web/screenshots/a6/`. The completed pass deliberately uses
“recover the RCT” for replay: the superficially tempting “real LaLonde rows, plasmode” replays covariates
but generates its outcome.

Recorded app observations at `b7f545bab81304c05acaaface35e4c1f9642a0c2` (`10/10`, 2.5 minutes):

- `Normal(10,2)` means 9.99 and 10.00 across resamples; `Bernoulli(.25)` displays only 0/1 with 25% ones.
- `do(Program=0/1)` leaves the ancestor law unchanged and moves mean ER visits 4.46 → 2.56; Program itself
  is a point mass.
- Crossover subgroup effects are +0.95/−0.96; categorical and ordinal ids stay on their discrete supports;
  positive and proportion responses remain on their constrained supports.
- Generated two-part earnings has an 11% zero spike; replayed observed earnings has a 12% zero spike and its
  recognizable long tail.
- All eight nonlinear previews have their named qualitative shape. Collider selection and intervention are
  visibly distinct. Copula, absorbing-survival, and dynamic-strategy results finish and remain legible.
- Core characterization supplies the numerical direction, representative/stochastic, absorbing-state,
  replay-family, and cross-row-contamination assertions behind the browser shape pass.

### A6 follow-up — UI semantics debt

- [x] Restore an explicit non-root noise-family control where the response family actually has a separate
  noise law. The equation editor currently exposes only Normal `ε` scale, and hides the noise row entirely
  for Gamma/two-part noise; Bernoulli and Poisson should continue to explain that the response draw itself
  supplies the stochasticity rather than implying that a separate `ε` picker is missing.
- [x] Collapse the redundant response-family/link surface. Today the visible `type` picker chooses the
  canonical family/link, while the equation's tiny `▾` reveals a second combiner dropdown; one coherent
  control should expose family, link/combiner, and any legitimate advanced override without a dropdown that
  merely reveals another dropdown.
- [x] Keep “Estimator setting — outcome model” on the analysis/output side—it changes the estimator, not the
  DGP—but scope and label it to the active analysis pair/outcome. A single global `outcomeModel` is ambiguous
  when the graph has multiple outcome variables; consider per-analysis-pair state or at least “Outcome model
  for Y in X → Y.”
- [x] Make split provenance legible in the labels: a node's badge means its *marginal column* comes from data,
  while edge/number badges own the fitted or authored equation. In fitted-DGP examples, “data-derived” nodes
  plus mostly fitted edges and one authored imposed-effect edge are simultaneously correct, but the current
  node wording makes that look contradictory.
- [x] Let both top-bar tool groups wrap their buttons at narrow widths instead of forcing horizontal overflow.

The UI semantics pass is covered by focused unit tests plus `apps/web/tests/ui-semantics.spec.ts`, including
an actual 900 px layout assertion that the model-action buttons occupy multiple rows without overflowing.

## Track B — split `fitDgp`

### B0. Mechanical module extraction, no behavior change

- [x] Keep `fitDgp.ts` as a compatibility facade re-exported by `packages/core/src/index.ts`.
- [x] Extract leaf modules first:
  - `fit/keys.ts` — pin-key encoding/decoding;
  - `fit/links.ts` — family/link selection and transformations;
  - `fit/regression.ts` — linear algebra, OLS, and logistic IRLS;
  - `fit/dataBinding.ts` — node-column and drawn-data-parent discovery.
- [x] Remove the inverted dependency on `examples/builders`: move generic mechanism-editing helpers
  (`ZERO_NOISE`, `setNode`, and `setLinearCoefficient`) to a neutral module, then re-export them from the
  examples layer so the public surface does not move.
- [x] Extract point-mass and categorical-node document authoring to `data/derivedNodes.ts`; keep
  `data/pointMass.ts` as the lower-level dataset transformation layer.
- [x] Extract read-only provenance to `fit/provenance.ts`: `nodeProvenance`, `edgeProvenance`,
  `nodeGenerates`, `nodeDataMode`, and their public types. Do not mix commands into this module.
- [x] Extract `fit/diagnostics.ts` after provenance — residual, distance-correlation, heteroskedasticity,
  normality, and gate diagnostics with its own cache.
- [x] Split imposed-effect code into four dependency layers:
  - `imposedEffect/query.ts` — cheap metadata, edge, family-eligibility, and gate-ownership lookup;
  - `imposedEffect/solver.ts` — read-only context, contour, feasibility, and decomposition math;
  - `imposedEffect/estimation.ts` — the two-regression data-implied effect and share suggestion;
  - `imposedEffect/authoring.ts` — set, impose, and clear commands.
- [x] Extract non-reconciling ownership changes to `fit/stateTransitions.ts`: author, unlearn, unpin,
  generative-state synchronization, and whole-equation pin preparation.
- [x] Extract reconciliation to `fit/reconcile.ts` only after its query, solver, regression, link, binding,
  and key dependencies no longer live in the facade. Preserve the recursive implementation exactly in B0.
- [x] Extract reconcile-backed orchestration last:
  - `fit/commands.ts` — data-mode changes, single-number pinning, and whole-DGP fitting;
  - `imposedEffect/authoring.ts` — imposed-effect creation may depend on reconciliation and state transitions,
    while reconciliation must depend only on the imposed solver.
- [x] Make internal core callers import their leaf modules directly; retain `fitDgp.ts` only as a public
  compatibility facade. In particular, remove facade imports from `familyGuardrail.ts`, `setupScript.ts`,
  and `examples/configurators.ts` once their destinations exist.
- [x] Run the full suite after this leaf-extraction commit; repeat after every later extraction and expect no
  golden changes. Leaf pass and completed B0 pass: 69 files / 527 tests plus `npx tsc -b`, with no snapshot
  changes.

### B1. Remove the reconciliation knot

- [x] Extract a pure `fitPinnedNode(document, nodeId, policy) -> FitPatch | null`.
- [x] Give pure fit/solve functions explicit resolved dataset access; do not let correctness depend on the
  process-global runtime dataset registry having been populated by an earlier simulation.
- [x] Represent fitted edge coefficients, intercept, noise, gate, signatures, and changed keys explicitly in
  the patch rather than mutating during design construction.
- [x] Add `applyFitPatches` as the only fit-patch mutation point.
- [x] Extract pure `solveImposedPatch(document, datasets) -> EffectPatch | null`.
- [x] Replace recursive reconciliation with an explicit bounded fixed-point loop:
  fit pinned equations → apply → solve imposed effect → apply → stop when unchanged.
- [x] Preserve no-op object identity and stable `changed` key reporting.
- [x] Preserve authored-offset, mechanism-form, gate/intensive, and fit-versus-author precedence.
- [x] Keep cache hits as performance only; correctness must follow from signatures and patches.
- [x] Make fit, gate, and residual cache invalidation depend on a real dataset identity/version or complete
  fingerprint, not only dataset name, row count, selected cells, and column indices.
- [x] Return convergence metadata so hitting the iteration guard is observable.
- [x] Apply imposed-effect coefficient patches by the resolved `edgeId`; do not re-find an edge from only its
  source/target pair when parallel or mixed-kind edges may exist.
- [x] Keep `reconcilePins` as the public compatibility name until the later public-API pass.

B1 landed as `b512b95`, `250bdbd`, and `ec4260a`. Document-carried data now wins over the legacy runtime
registry, cache signatures include a full-content dataset fingerprint, and cache hits reuse solved values but
still apply/compare patches against the current document. Characterization tests cover in-place data edits,
cached-patch self-repair, no-op identity, mixed-kind parallel effect edges, and observable guard exhaustion.
The completed pass is green under `npx tsc -b` and 72 Vitest files / 534 tests, with no golden changes.

### B2. Replace the prototype lifecycle with authoring intent and resolution

The decisions are fixed in `docs/dgp-authoring-resolution-architecture.md`. In particular, `read | fit |
author` is not a persisted node state; observed attachment, generative source, parameter authority, and
resolution status are separate axes. Hydration migrates and validates but does not refit.

#### B2a. Introduce the target schema and a shadow migration

- [x] Decide the layer boundary, target concepts, persistence policy, and legacy migration rules before
  implementation.
- [x] Add internal schema-v3 types separating graph, data intent, DGP intent, run scenario, and resolution
  materialization, including dataset descriptors/column derivations, attachments, equation/empirical/copula
  sources, empirical blocks, typed parameter references/authorities, fit specs, and constraints.
- [x] Keep the types internal while the legacy `GraphDocument` remains the public compatibility input.
- [x] Implement a pure v2 → v3 shadow migration and inspect its output for every curated example, imported
  dataset workflow, point-mass/dummy derivation, copula/plasmode block, and imposed-effect document.
- [x] Report migration warnings explicitly, especially enabled lookup plus interactions, ambiguous/multiple
  lookup bindings, missing assets, and legacy materializations without reconstructable fingerprints.
- [x] Move no simulation or UI behavior in the schema/shadow-migration commit.

B2a landed as `5bb36c1`, `97541a6`, and `9e57fdb`. The target schema and migration remain internal under
`packages/core/src/resolution`; no barrel export or runtime consumer changed. The migration records every
lookup as an attachment, reconstructs the v2 simulator's last-enabled replay source separately, groups row
sources, externalizes solver-owned parameter authority, seeds fitted/derived materializations, and emits
typed warnings instead of resolving ambiguities silently. Dataset descriptors now carry full, row-order, and
per-column fingerprints; legacy fit signatures use only their selected outcome/predictor columns. The audit
covers every curated example plus imported joint/independent rows, point-mass and dummy lineage, copulas,
fits, constraints, missing data, lookup/interactions, and multiple bindings. The completed pass is green
under `npm run typecheck` and 73 Vitest files / 542 tests, with no golden changes.

#### B2b. Separate observed attachments from empirical generation

- [x] Make fitting, diagnostics, observed plots, and estimators resolve columns through the attachment layer;
  they must not discover data through simulation edges.
- [x] Represent exact-row replay through explicit empirical source blocks, including joint-row versus
  independent-row sampling and stable dataset fingerprints.
- [x] Give data assets row-order and per-column fingerprints. Fit/source signatures consume only selected
  columns, and deterministic point-mass/dummy derivations retain lineage and row-block membership.
- [x] Require a visible latent graph source for a multi-member joint-row block so identification sees the
  common cause.
- [x] Supply empirical values through the prepared external-source seam below interventions. Empirical source
  unconditionally bypasses the equation, including interactions, gates, noise, and response realization.
- [x] Preserve legacy behavior during migration by converting lookup-plus-interaction nodes to equation
  sources with a warning; do not preserve the ambiguity in newly authored documents.
- [x] Stop retaining `table_lookup` as a fit/diagnostic binding or executable replay decision below the one
  schema-v2 compatibility projection. Physical v2 authoring/persistence still encodes attachments and source
  arrows with lookup mechanisms; deleting that encoding remains the schema-v3 command/persistence cutover in
  B2e–B2g, not a temporary sidecar format.

B2b centralizes the remaining v2 interpretation in `resolution/legacyData.ts`. Attachment-backed queries now
serve fitting, residual/family diagnostics, imposed-effect estimation, provenance, dataset UI, derived-column
lineage, and replay warnings. Preparation turns the projection into fingerprinted empirical blocks; both
forward engines and conditioned execution receive those cells through the external-source provider after
dynamic interventions and hard overrides. Migrated binary cells retain their historical no-op Bernoulli RNG
draw solely for seeded compatibility, without passing the cell through response realization.

Characterization covers selected-column invalidation, derived row-block membership, joint versus independent
rows, visible-latent validation, unconditional equation bypass, intervention precedence, the warned legacy
lookup-plus-interaction equation exception, and compiled/interpreted hash parity. The completed pass is green
under `npm run typecheck` and 74 Vitest files / 547 tests with unchanged engine goldens.

#### B2c. Resolve intent into a concrete DGP

- [x] Implement pure `resolveDgp(intent, datasets, previousMaterialization)` with explicit current, detached,
  stale, unresolved, and failed statuses.
- [x] Validate that each ownable parameter slot has exactly one authority and that every structural equation
  needed for execution has a concrete non-stale value.
- [x] Resolve fit recipes and constraints as a dependency graph. Handle only the known fit/imposed-effect SCC
  with B1's bounded patch loop; reject unknown cycles with their members.
- [x] Persist materialized fitted/derived values and dependency signatures so a data-less compact share can
  execute a valid detached model without pretending it can refit.
- [x] Treat graph-parent changes as fit-recipe staleness, not permission to silently rewrite the statistical
  model. Updating predictors is an explicit fit command.
- [x] Return a concrete immutable `ResolvedDgp` or structured diagnostics—never an unexplained null or a model
  filled with active default `+1` coefficients.

B2c0–B2c3 now provide typed equation/copula/frozen-fit recipes, explicit edge realizations, stable dataset
assets, pure equation and imposed-effect kernels, dependency signatures, SCC scheduling, persisted scalar and
copula artifacts, and a scenario-independent `ResolvedDgp`. Validation mode never estimates; recomputation is
an explicit authoring operation. A temporary internal lowering proves migrated mechanism and seeded sample
hash parity through the existing v2 engine without moving the application boundary early. The gate solver now
correctly treats non-owned gate coefficients as fixed offsets; hydration remains byte-identical, while an
explicit recompute no longer reproduces the prototype fitter's ignored-fixed-slot bug.

Characterization covers all five statuses, exclusive ownership, unset structural slots, parent-recipe
staleness, wrong/missing assets, detached equation execution versus missing empirical rows, migration-only
observed terms, native and frozen copula artifacts, the known fit/constraint fixed point, bounded failure,
unknown-cycle rejection, current/detached concrete-model identity, and large-array SHA-256 parity. The
completed pass is green under `npm run typecheck` and 77 Vitest files / 566 tests.

#### B2d. Put the resolved boundary in front of simulation

- [x] Make `prepareDgp` consume scenario-independent `ResolvedDgp`; it must not inspect pins, provenance, fit
  bindings, runtime dataset registration, lookup enablement, overrides, or selections.
- [x] Supply seed, realization policy, selections, and interventions through an execution scenario after
  resolution; scenario-only edits must neither refit nor rebuild structural intent.
- [x] Keep graph-only identification available when resolution fails; route simulation-dependent consumers
  to resolution diagnostics.
- [x] Preserve seeded execution/RNG parity for migrated documents except the separately characterized target
  empirical-source semantics.
- [x] Keep compiled/optimized lowering, batching, caching, and other performance work out of this phase.

#### B2e. Replace commands and provenance queries

- [x] Replace node modes with explicit commands: attach/detach observed data, use observed rows, use equation,
  fit selected parameters, set a parameter manually, impose/clear a constraint.
- [x] Editing a fitted slot changes only that slot to authored. Mechanism form remains authored independently
  of a fitted scale; mixed fitted/authored/derived equations are normal.
- [x] Make constraint ownership exclusive. Attempting to fit a derived effect returns a conflict rather than
  disabling derivation while leaving an authoritative-looking estimand.
- [x] Report the four axes separately in core/UI queries: observed attachment, generative source, parameter
  authority, and resolution status.
- [x] Narrow imposed-effect update types to supported fields and compare every admitted field.
- [x] Put example construction and setup output behind the schema-v3 lifecycle, and move live data import,
  derived-node authoring, and editors to v3 commands. Replacing the legacy example factories themselves is
  part of B2g's compatibility deletion.

#### B2f. Cut over persistence and lifecycle

- [x] Write schema-v3 documents and compact-share v4 while continuing to decode v2 documents and compact
  v2/v3 links through the deterministic migration.
- [x] Make initial hash/example/localStorage loading, snapshot import, ordinary load, and undo/redo install
  intent plus validated materialization without refitting or flashing parameter changes.
- [x] Resolve only transactions whose intent/data dependencies changed. One user transaction produces one
  history entry regardless of internal fit/constraint iterations.
- [x] Require examples and new exports to carry a current materialization; enforce this when building or
  exporting them rather than repairing them on open.
- [x] Keep missing-data intent intact. Reattachment by expected fingerprint restores recomputation; a same-name
  different-fingerprint dataset requires explicit rebinding and marks dependents stale.

B2d–B2f make schema v3 the live application model. Structural preparation now consumes only `ResolvedDgp`;
scenario binding happens afterward, and the worker returns resolution diagnostics without preventing graph
analysis. The schema-v2 graph/spec preparer is quarantined under an explicit legacy name for the compatibility
projection that B2g will delete. Direct resolved execution retains the large-array SHA-256 seed parity suite,
including replay, fitted equations, copulas, and selection.

The command layer owns graph/source/equation/parameter/fit/constraint/scenario transactions and rejects
ownership conflicts before commit. The app's parameter, node-source, equation, imposed-effect, import,
derived-column, bulk-fit, family, copula, and empirical-sampling paths use those v3 transactions; the inspector
reports observation, generation, authority, and resolution separately. Copula/source-node structure changes
atomically, overlapping generators are rejected, and shared versus independent empirical sampling no longer
round-trips through schema v2. Schema-v3 examples carry current materializations (the formerly frozen
fitted-joint example now carries its exact copula recipe), and new imports resolve directly.

Local state, snapshots, history, and compact-share v4 now persist v3. Hydration and undo/redo validate but do
not estimate. Old schema-v2 documents, snapshot-v1 files, and compact v2/v3 links still migrate
deterministically. New exports reject non-current materializations; compact links may omit carried rows while
retaining attachments, recipes, expected fingerprints, and detached values. Exact reattachment restores
resolution, while replacement data needs an explicit rebind and leaves dependencies stale. The completed
pass is green under `npm run typecheck`, the production build, and 80 Vitest files / 583 tests, without
rebaselining engine goldens.

#### B2g. Delete the prototype representation

Sequence this as (1) remove the remaining projection-backed UI/query and model-text write adapter, (2) make
example factories emit v3 directly, then (3) delete the prototype core. Do not mix this deletion with prepared
plan caching or packed execution; those use the new boundary afterward.

- [x] Remove `metadata.pins`, `metadata.authored`, pin-key state transitions, `nodeDataMode`, `nodeGenerates`,
  `syncGenerativeState`, and unconditional reconciliation from the live store/editor path. Editors now pass
  `ParameterRef` values and query v3 authorities directly; the dead `changedPins` store/canvas path is gone.
- [x] Remove `table_lookup` as an authored fit/replay/data-binding mechanism. Native documents use attachments,
  empirical blocks, source relations, and equation realizations; `table_lookup` survives only in v2 migration
  and the narrow resolved-execution view for estimator modules whose public types are still schema v2.
- [x] Remove live `reconcilePins` callers. Its remaining callers are the quarantined schema-v2 API and the
  offline fixture generator; the app, v3 commands, hydration, imports, and example loading never invoke it.
- [x] Delete runtime-dataset registration from native construction. Carried imports persist their exact asset;
  built-ins are located by descriptor and accepted only when their fingerprints match.
- [x] Verify serialized v3 examples contain no `table_lookup`, pins, or authored-key arrays and are loaded
  without building or migrating v2 documents. The deterministic generator is an offline compatibility tool.

B2g keeps one explicit type bridge: `legacyComputationDocumentV3` lowers resolved execution for estimator,
diagnostic, and output modules still typed as `GraphDocument`. It projects no v2 authority, cannot be committed,
and is not an authoring input. Renaming/converting those public computation types belongs to the already
deferred public-types pass, not this lifecycle deletion.

The generated fixtures also retain 18 `legacy_noop` realizations as migration audit records for old disabled
or attachment-only edges. Native constructors and commands do not create them. Canonicalizing those records
would change characterized legacy examples, so it belongs with an explicit migration rebaseline rather than
being hidden inside this refactor.

### B3. Automated architecture and resolution gates

- [x] V2 migration is deterministic, leaves its input untouched, and produces the expected intent for every
  curated example and canonical imported-data workflow.
- [x] Migrated current examples produce byte-equivalent resolved mechanisms and unchanged simulation/RNG
  goldens; every intentional empirical-source semantic change has its own characterization.
- [x] Data attachment alone never changes a node's generative source.
- [x] Empirical source always returns the realized cell and bypasses every equation component, including an
  authored interaction.
- [x] Joint-row blocks preserve rowwise dependence and expose a latent source; independent-row blocks preserve
  marginals while breaking the joint.
- [x] A structural edge with an unset parameter remains available to graph analysis but prevents resolution
  when its equation source needs that edge.
- [x] A parameter slot cannot have fitted and derived owners simultaneously.
- [x] Editing one fitted slot authors only that slot and preserves sibling authorities and mechanism form.
- [x] Parent-set edits mark a fit recipe stale without silently changing its predictors.
- [x] Fit/gate/intensive caches invalidate from complete dependency signatures; cache state cannot change a
  resolution result.
- [x] The imposed-effect target remains exact across share changes and refits, and guard exhaustion is a
  structured failed status.
- [x] Current and detached parameter materializations execute identically when generative sources are
  available; detached fits/diagnostics clearly decline, as does a missing empirical source.
- [x] Stale, unresolved, and failed materializations do not silently execute as the current DGP.
- [x] Missing or replaced data never erases attachments, recipes, authorities, constraints, or stored values.
- [x] Hydration, share decode, localStorage restore, example load, and undo/redo do not refit or change a valid
  materialization.
- [x] Residual diagnostic outputs and verdicts remain stable on canonical resolved examples.
- [x] No native schema-v3 authoring/resolution consumer imports the legacy mode/provenance/reconciliation
  APIs. The schema-v2 public compatibility facade, offline generator, and read-only computation bridge remain
  intentionally quarantined for the deferred public-types pass.

### B4. Manual authoring/resolution oracle — parallel browser pass

- [x] **Separate labels:** a data-attached, equation-generated node shows its observed attachment separately
  from its source and from each parameter's fitted/authored/derived authority.
- [x] **Observed rows ↔ equation:** changing source visibly switches between the exact empirical cell and the
  equation; dormant equation edits never leak into empirical generation.
- [x] **Fit recipe:** fitting names its outcome/predictors and updates only its owned parameters; a graph edit
  reports staleness rather than silently changing the recipe.
- [x] **Manual edit:** editing one fitted value makes only that value authored and it does not snap back.
- [x] **Unresolved edge:** drawing an unparameterized causal edge changes structural analysis but produces an
  explicit incomplete-DGP message until it is fitted or authored.
- [x] **Mechanism form:** fitting a log-linear or power-law scale preserves the authored form and shape.
- [x] **Two-part fit:** gate and intensive parameters retain distinct authorities; zero share and positive-tail
  shape remain recognizable.
- [x] **Imposed constraint:** changing the extensive/intensive story changes derived gamma/delta while the
  displayed and simulated `do()` contrast retains the target.
- [x] **Joint empirical source:** joint rows retain visible dependence and its latent source; independent rows
  retain marginals but break that dependence.
- [x] **Detached share:** an equation-generated model whose missing rows were used only for fitting simulates
  its saved materialization while declining refitting/diagnostics; a model that still uses those rows as an
  empirical source explicitly declines simulation. Neither changes intent.
- [x] **Reattach/replace:** attaching the expected fingerprint restores fitting; a different dataset marks the
  model stale and requires an explicit rebind.
- [x] **Load/history:** example load, share round-trip, localStorage restore, undo, and redo preserve identical
  intent/materialization without a delayed first-edit jump or load-time pin flash.

Recorded app observations at `b7f545bab81304c05acaaface35e4c1f9642a0c2` (`4/4`, 3.4 minutes) via
`cd apps/web && npm run oracle:authoring`:

- An attached outcome switches observed rows → equation → observed rows without changing its attachment or
  dormant equation.
- Exactly one fitted slot becomes authored; undo/redo round-trips it; a two-part share edit retains the
  `1794` target and the same derived ownership set.
- Changing the fitted Age → Earnings basis makes the recipe stale. Explicit refit returns it to current while
  preserving `log_linear` form and fitted scale ownership.
- A new unparameterized edge remains in the graph with `unset` authority and produces the explicit
  “Simulation disabled because the DGP is unresolved” state.
- Nonvisual boundary cases are exact core/store acceptance tests: joint/independent empirical rows,
  detached equation versus missing empirical source, expected-fingerprint reattachment versus explicit
  replacement rebinding, compact-share byte stability, validated commits, and one-entry undo/redo.

## Per-phase validation gate

- [x] `npx vitest run` — 82 files / 592 tests at `b7f545b`.
- [x] `npx tsc -b` — passed at `b7f545b`.
- [x] Relevant Playwright/browser smoke checks when UI lifecycle behavior changes — A6 10/10, B4 4/4,
  and deep-link/share bootstrap 3/3 with system Chromium.
- [x] Golden joint and example snapshots unchanged, or every change explained in the commit — engine/scientific
  values are unchanged; the generated V3 fixture moved only complete dependency signatures. Two consecutive
  regenerations produced SHA-256 `5c10ac2078b7fff8bb16d8c7bf0220df9b7609004058464848acb98922e3627f`.
- [x] Manual distribution/fit items affected by the phase checked against the exact commit.
- [x] `git status` contains only the intended phase changes.

Closeout build: `npm run build` passed at `b7f545b` (the existing Vite large-chunk warning remains performance
debt, not a correctness failure).

## Deferred follow-up after Tracks A and B

- [ ] Audit public types that advertise unimplemented behavior.
- [ ] Make dense-graph path/search caps explicit and report truncation.
- [ ] Replace literal NUL source separators with escaped source text.
