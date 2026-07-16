# Simulation semantics + `fitDgp` refactor TODO

Status: active on `canary`; A1 through the organizational A4′ pass and A5 are complete. Performance work
remains deliberately separate from A4′.

This is the working checklist for two related cleanups:

1. make every simulation path implement one explicit set of structural semantics; and
2. split `packages/core/src/fitDgp.ts` without breaking provenance, fitting, or imposed-effect fixed points.

The public-type cleanup, dense-graph analysis caps, and literal-NUL source separators are deliberately
deferred until these two refactors are complete.

## Working rules

- [ ] Keep filesystem moves and semantic changes in separate commits.
- [ ] Preserve the `@nudagitty/core` public surface during the mechanical split.
- [ ] Treat RNG consumption and seeded reproducibility as compatibility behavior.
- [ ] Explain every golden-snapshot change; do not rebaseline unexplained movement.
- [ ] Run automated checks while the same commit is manually inspected in the browser.
- [ ] Record the commit hash beside every manual result so an eyeball pass is reproducible.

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
- [ ] Introduce backend-neutral `PreparedDgp`, `PreparedNode`, `PreparedEdge`, capability, and scenario types.
- [ ] Keep structural preparation reusable when only overrides, selections, seed, realization policy, or a
  dynamic strategy changes.
- [x] Pre-resolve regular, absorbing, and lookup parents instead of scanning graph edges inside sample loops.
- [ ] Encode canonical edge, interaction, gate, sampler, and response-family operators in the semantic plan;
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
- [ ] **Binary root:** `Bernoulli(.25)` has only 0/1 bars with roughly 25% ones; representative expected-value
  mode displays `.25`, while stochastic mode displays 0 or 1.
- [ ] **Poisson count:** `lambda=4` has non-negative integer support, right skew, and mean/variance near 4;
  increasing a parent on a log-mean link shifts the distribution right.
- [ ] **Ordinal:** only `0..K-1` occur; increasing the predictor moves mass toward higher ordered levels
  without inventing intermediate values.
- [ ] **Categorical:** at predictor 0, the current symmetric softmax is roughly balanced; positive and
  negative predictors move mass toward opposite ends, with no invalid category ids.
- [ ] **Positive/log-linked:** support stays positive and right-skewed; a positive coefficient acts
  multiplicatively rather than as a constant additive shift.
- [ ] **Proportion/logit-linked:** values remain in `[0,1]`; raising the predictor moves the mass right and
  shows saturation near the boundaries.
- [ ] **Semicontinuous:** a visible point mass at zero plus a positive tail; moving a gate coefficient changes
  participation, while moving an amount coefficient changes the positive tail.
- [ ] **Absorbing binary:** an earlier event cannot be undone downstream; setting the absorbing parent to 1
  forces or raises the later-event probability as authored.
- [ ] **Product interaction:** the `X x Z` response surface changes conditional slope/sign as the modifier
  changes; it must not look like two unrelated main effects.
- [ ] **Nonlinear edges:** threshold, smooth threshold, saturation, piecewise, Hill/Emax, log-linear, power,
  and spline scatterplots have the authored qualitative shape.
- [x] **Hard `do()`:** the intervened node becomes a point mass; ancestors do not move; descendants move in
  the authored direction.
- [ ] **Selection versus intervention:** conditioning changes the observed selected population; `do()` cuts
  the target's incoming mechanism. A collider-selection example should look different from intervention.
- [ ] **Replay:** a replayed column retains its empirical support and recognizable histogram. In particular,
  a count column must not become a fresh Poisson and ordinal/categorical columns must not be reclassified.
- [ ] **Dynamic strategy:** always/never/dynamic treatment curves are ordered as the authored DGP suggests,
  and repeated execution does not show cross-row contamination.
- [ ] **Dependence smoke test:** after the executor refactor, copula/joint examples retain their marginal
  histograms, visible joint shape/tail behavior, and intervention behavior.
- [ ] **Representative-value sanity:** where nonlinear propagation makes the representative trajectory differ
  from the empirical mean, the UI does not imply they are the same quantity.

Reusable app pass: run `cd apps/web && npm run oracle:simulation` (set
`PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium` when using a system Chromium). It records numerical UI checks,
manual shape prompts, and screenshots under `apps/web/screenshots/a6/`. The first pass covers an authored
Normal root plus resampling, a Poisson response, Bernoulli support, crossover signs, categorical support,
semicontinuous support, hard intervention, and an actually replayed outcome. It deliberately uses
“recover the RCT” for replay: the superficially tempting “real LaLonde rows, plasmode” replays covariates
but generates its outcome.

Recorded app observations at `4d0f67b`:

- `Normal(10,2)` root — pass: means 9.99 and 10.00 across resamples; both saved histograms retain the
  authored bell shape.
- `do(Program=0/1)` — pass: Program becomes a point mass, the Illness law stays `Normal(0,1)`, and mean
  ER visits moves 4.46 → 2.56 in the authored direction.
- Partial coverage (not enough to close the broader checklist rows): `Bernoulli(.25)` displays only 0/1;
  crossover subgroup effects are +0.95/−0.96; categorical ids are 0/1/2; generated two-part earnings has
  an 11% zero spike; replayed observed earnings has a 12% zero spike and its recognizable long tail.

### A6 follow-up — UI semantics debt

- [ ] Restore an explicit non-root noise-family control where the response family actually has a separate
  noise law. The equation editor currently exposes only Normal `ε` scale, and hides the noise row entirely
  for Gamma/two-part noise; Bernoulli and Poisson should continue to explain that the response draw itself
  supplies the stochasticity rather than implying that a separate `ε` picker is missing.
- [ ] Collapse the redundant response-family/link surface. Today the visible `type` picker chooses the
  canonical family/link, while the equation's tiny `▾` reveals a second combiner dropdown; one coherent
  control should expose family, link/combiner, and any legitimate advanced override without a dropdown that
  merely reveals another dropdown.
- [ ] Keep “Estimator setting — outcome model” on the analysis/output side—it changes the estimator, not the
  DGP—but scope and label it to the active analysis pair/outcome. A single global `outcomeModel` is ambiguous
  when the graph has multiple outcome variables; consider per-analysis-pair state or at least “Outcome model
  for Y in X → Y.”
- [ ] Make split provenance legible in the labels: a node's badge means its *marginal column* comes from data,
  while edge/number badges own the fitted or authored equation. In fitted-DGP examples, “data-derived” nodes
  plus mostly fitted edges and one authored imposed-effect edge are simultaneously correct, but the current
  node wording makes that look contradictory.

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

### B2. Make the document lifecycle explicit

- [ ] Define one internal generative-document normalization pipeline for `syncGenerativeState` plus fitting
  and imposed-effect reconciliation.
- [ ] Make `read`, `fit`, and `author` transitions update lookup enablement and pin/authored ownership as one
  atomic state change. In particular, reading must not retain authored keys that immediately re-disable the
  lookup, and authoring must establish ownership rather than immediately falling back to replay.
- [ ] Reconcile the currently different state predicates in `nodeDataMode`, `nodeGenerates`, lookup
  enablement, and `nodeReplaysData`, including the interaction/replay case.
- [ ] Decide whether initial hydration runs that pipeline or serialized documents are required to be fixed
  points already.
- [ ] Correct the share/hydration comments and tests to match the decision.
- [ ] Verify undo/redo, example load, share decode, localStorage restore, import, and ordinary commit all obey
  the same invariant.

### B3. Automated fit/provenance gates

- [ ] No-op reconciliation returns the identical document object.
- [ ] A second reconciliation is structurally identical and reports no changes.
- [ ] Cache invalidates for data, parent set/form, interaction, authored offset, and pin changes.
- [ ] Fitted coefficients preserve the authored edge mechanism form.
- [ ] Read/fit/author transitions keep provenance and lookup enablement synchronized.
- [ ] The imposed-effect target remains exact across share changes and after refitting.
- [ ] `setImposedEffect` either supports every field admitted by `Partial<ImposedEffect>` or narrows its
  accepted patch type; exposure/outcome-only changes must not be silently discarded by the no-op check.
- [ ] Pinning the effect edge continues to disable derivation rather than silently claiming both states.
- [ ] Gate and intensive fits retain their distinct ownership and cache dependencies.
- [ ] Residual diagnostic outputs and verdicts remain stable on canonical examples.
- [ ] Existing example fixed-point and compact-share tests remain unchanged.

### B4. Manual fit/provenance oracle — parallel browser pass

- [ ] **Replay → fit → author:** the same data-backed node visibly moves through all three states; replay uses
  the column, fit generates from learned numbers, and an authored edit sticks.
- [ ] **Pinned edit:** editing a pinned number detaches it to authored and does not snap back later.
- [ ] **Mechanism form:** fitting a log-linear or power-law edge learns its scale without turning it into a
  plain linear edge.
- [ ] **Two-part fit:** zero share and positive-tail shape remain recognizable; gate and amount controls move
  the intended margin.
- [ ] **Imposed effect:** moving the extensive/intensive story changes gamma/delta and visible margins while
  the displayed/simulated `do()` contrast stays at the same target.
- [ ] **Refit fixed point:** after a structural edit, the first commit refits; a second no-op commit produces
  no visible movement or pin flash.
- [ ] **Residual diagnostics:** canonical good/bad specifications retain their qualitative green/yellow/red
  verdicts and recognizable residual plots.
- [ ] **Derived nodes:** point-mass indicators and categorical dummies still share the source row and have the
  expected 0/1 empirical bars.
- [ ] **Load/share:** an example and its shared round-trip open in the same fit/provenance state without a
  delayed first-edit jump.

## Per-phase validation gate

- [ ] `npx vitest run`
- [ ] `npx tsc -b`
- [ ] Relevant Playwright/browser smoke checks when UI lifecycle behavior changes.
- [ ] Golden joint and example snapshots unchanged, or every change explained in the commit.
- [ ] Manual distribution/fit items affected by the phase checked against the exact commit.
- [ ] `git status` contains only the intended phase changes.

## Deferred follow-up after Tracks A and B

- [ ] Audit public types that advertise unimplemented behavior.
- [ ] Make dense-graph path/search caps explicit and report truncation.
- [ ] Replace literal NUL source separators with escaped source text.
