# Active backlog

The code cleanup completed on `code-cleanup` (2026-09-27) and was merged into `main` on
2026-09-28. Current ownership and execution
contracts are in [architecture](docs/architecture.md). This file is the only active backlog;
completed plans and the old diary remain recoverable in Git.

## Next product work

**Data/DGP propagation — implemented checkpoint (2026-11-17).**

The existing Question panel now has a **Quantity** card and a separate **Estimates from**
control. Quantities use recorded rows, the current source configuration, or a recording's
frozen snapshot. Generic single-exposure benchmarks use the same dispatcher; specialized
longitudinal strategy benchmarks retain their existing sampler and now name its method.
New calculations and continuous-effect comparisons run in cancellable workers. Previous
results disappear while their inputs update. Closing Quantity retains its specification.

Implemented paths: symbolic affine Gaussian propagation with shared-ancestor covariance;
finite sums and conditional-law averaging over paired recorded rows; supplied Gaussian
joint-mixture marginals; supported univariate moments; low-dimensional Gaussian/Uniform
quadrature with refinement comparison; and seeded joint Monte Carlo fallback. Conditional
outcome moments/CDFs are evaluated directly when available. Normal quadrature covers ±10 SD
(tail mass below 1.6e-23); the displayed refinement difference is not a rigorous error bound.
Individual benefit needs cross-world assumptions and remains explicitly unavailable.
Recorded-data causal methods still estimate ATE: new ATT, conditional-effect and quantile
queries are DGP quantities, not new observational estimators. Posterior-parameter query
integration is explicitly unavailable rather than silently substituting posterior means.

**Keep sample** freezes the actual rows and all input assets/source choices without
selecting a new fit table. It rejects a stale display or weighted integration sample.
**Use table for fitting and Data** is a separate undoable action. Missing cells retain
row positions; unrelated tables are not implicitly joined; explicit uniform shared or
independent resampling remains available. CSV exports retain numeric precision. Data/DGP
source switches, recording and reloading were exercised in the browser and core checks.

Validation: typecheck; 44 focused tests including numerical targets and a lossless forward
comparison of all 110 older stored examples; isolated production build; targeted browser
walkthrough. Independent targets: `python3 scripts/audit-live-estimands.py` (SciPy 1.18.1,
no smoothing/clipping/regularization). Crude −3.2648385656762855; ATE/ATT 5; heterogeneous
ATT 5.826483856567629. Removed the probabilistic Poisson sampler's hidden rounded-Normal
substitution and checked its third central moment against the Poisson target.

Known pre-existing failure, separately reproduced on `b2ad574`: the IHDP overlap assertion
in `apps/web/src/workbench/results/diagnosis.test.ts:107` expects 723 boundary propensities
and receives 747. Overlap work remains paused; its numerical baseline was not rewritten.

Hosting audit (2026-11-17): the deployment wrapper's full suite also fails on pre-existing
copula-adjustment, longitudinal censoring/positivity/estimator, setup-script catalog,
curated-DGP validation and example-denouement expectations; each was reproduced on
`b2ad574`. Review those fixtures separately. Updated three checks that still expected
row cycling or dropped missing-row positions, plus stale thermometer copy. Their focused
run passed 30 checks; only the pre-existing denouement assertion remained.

**Original checklist.** The per-node source
switch and manual EM provided the foundation for this completed propagation pass.
Keep the current working-model representation. The later agreement below supersedes a
recorded-data-only interpretation of live simulation analyses. Broad XY/plot redesign is
deferred; amber sample bars and computation-method labels are now in the planned scope.

**Agreed computation behavior — 2026-11-17.** An estimand, its source/population, and
the method used to calculate it are separate. A quantity of the current DGP refreshes
when relevant parameters, mechanisms, source choices or interventions change. Prefer
analytic formulas/finite sums, then suitable deterministic integration, then Monte Carlo.
These routes must answer the same specified question; no silent substitute estimand,
unrequested smoothing, assumed independence or Normal approximation.

- [x] Route existing DGP results through their actual supported calculation methods.
  Capabilities are per quantity: an analytic mean does not imply an analytic marginal
  density. Linear Gaussian cases can avoid sampling; Gaussian node families alone do not
  make nonlinear, selected or mixture models jointly Gaussian. Reuse existing analytic
  solvers and factor-density evaluation rather than introducing another modeling language.
- [x] Identify each result's method succinctly: **Analytic**, **Numerical integration**,
  or **Monte Carlo · N**. Report numerical/Monte Carlo accuracy separately from statistical
  uncertainty. Numerical integration is not labelled exact. No observational data and no
  sufficiently specified model means unavailable, with the missing requirement named.
- [x] Use **amber filled histogram bars** for distributions represented by DGP draws;
  grey bars remain recorded observations. Evaluated continuous densities remain amber
  curves. Deterministic numerical density evaluation does not need sample bars. Exact
  discrete masses use distinct probability marks and an Analytic label, so bar geometry
  alone does not imply Monte Carlo. A displayed sample histogram must not imply that an
  unrelated result, such as its analytic mean, was also estimated from those draws.
- [x] Refresh computational draws and live synthetic estimation exercises automatically
  with their DGP. Reuse stable base randomness/seed where appropriate so edits do not add
  needless random jitter. Cache invalidation must cover the full dependency set. Integration
  draws are internal approximations, not new recorded datasets or fitting observations.
- [x] Keep finite synthetic study size separate from integration sample count/tolerance.
  A live study regenerates its rows and reruns the explicitly chosen estimator. Downstream
  estimator fits must not automatically overwrite the producing DGP or create a feedback
  loop. Existing explicit fitting/application actions remain distinct.
- [x] Imported observations and explicitly kept synthetic tables remain fixed. Keeping a
  live synthetic sample as recorded data is an explicit action with its source snapshot.
  Estimates using that table and its benchmark retain that context when the editable DGP
  changes. Default DGP exploration does not require saving a table or managing stale draws.
- [x] For mixed Data/DGP calculations, use recorded parent rows as the stated empirical
  target when selected; evaluate/average conditional means, moments and CDFs directly when
  possible. Do not draw outcomes merely to average them when their expectations are known.
  Preserve joint/coupled inputs and identify missing inputs or unsupported marginalization.
- [x] Expose the additional estimands in this pass (explicitly requested): observational
  summaries/contrasts, intervention means and distributions, ATE, ATT, conditional effects,
  raw second moments, variance, threshold probabilities, quantiles/quantile contrasts and
  policy values. Extend the existing question controls; show intervention values, target
  population, conditioning and estimator assumptions. ATT uses natural treatment membership
  before intervention; quantiles of treatment effects are not differences of marginal
  quantiles. Missing identification, model capabilities or support must be reported, never
  silently supplied. Individual-effect distributions/probability of benefit additionally
  require explicit cross-world assumptions, not automatic inverse-CDF coupling.
- [x] Audit the 110 stored older examples and saved-workspace hydration against this
  contract. Preserve exact equations, copulas, empirical replay, latents, interventions,
  selection and specialized longitudinal mechanisms. Migration must not approximate an
  unsupported form or silently invent a fit. Verify numerical/teaching behavior, not only
  schema validity; retain unsupported editable mechanisms until equivalent support exists.

- [x] **Unify source controls and labels.** All editors, node summaries and joint-source
  controls must read the same active Data/DGP choice. Preserve the inactive source and
  its parameters. Identify which members switch together for a genuinely joint source;
  retire contradictory legacy source labels without removing supported mechanisms.
  One compact Data/DGP control now serves canvas, node/edge editors and joint-source
  panels. Saved joint distributions remain visible while inactive, name the members that
  switch together and reject partial replacements even while inactive. Re-selecting the
  current source preserves its row policy. Removed the obsolete generation-mode classifier
  and contradictory source cards; stored SEM/coupling settings remain editable while Data
  is active. Posterior parameter-draw settings distinguish shared parameters from source
  switching. Legacy replay and diagnostic labels distinguish stored settings from active
  values. Checked with typecheck, 22 focused tests, an isolated production build and a
  browser round trip between canvas/editor controls, including layout and reload. This first checkpoint made no
  plotting changes; the later tasks below are now implemented.
- [x] **Distinguish recorded tables from the current sample.** Use consistent names in
  the Data window, dataset-icon actions and exports. Show the actual table or current
  source configuration being inspected; distinguish an ephemeral sample from saved rows.
  Data-window headings, inspection selector, per-column sources and CSV filename prefixes
  distinguish recorded tables from the current sample. Recording is explicit and freezes
  the displayed source configuration.
- [x] **Record the current configuration as data.** Support explicitly saving a new table
  from mixed Data/DGP sources without requiring a separate Reference model. Preserve
  earlier tables and record the source configuration, model snapshot, seed and row policy.
  Merely changing a model or source must not regenerate or replace recorded observations.
- [x] **Make row pairing and counts explicit.** For a mixed configuration based on one
  recorded table, default to one generated row per recorded row and preserve its paired
  inputs. Remove silent modulo cycling to satisfy another sample count. Any resampling
  must be explicit, uniform over eligible rows and shared across paired columns. Do not
  silently zip unrelated tables or describe independently generated values as the original
  observed pairs; explain incompatible inputs before recording a table.
- [x] **Audit fitting and estimator inputs.** Show the recorded table actually used.
  Data/DGP switching must leave that table, authored model decisions and existing fit
  results intact. Explicit canvas fitting still needs its declared observations; live
  synthetic estimation exercises may fit their automatically refreshed finite sample,
  clearly distinguished from direct calculation of a DGP quantity.
  Selecting replacement fitting data must visibly invalidate affected fits. Audit any
  remaining implicit simulation fallback in data-based estimators without disabling
  explicitly requested simulation analyses.
- [x] **Expose intervention overrides.** When an intervention supersedes the selected
  Data/DGP source, show that effective override. Removing it restores the saved source
  choice; neither operation changes recorded observations or causal assumptions.
  The shared control shows `do(value)` and labels the saved choice as the underlying source.
  Its tooltip explains precedence and restoration. A focused regression verifies that the
  intervention wins after a source switch and leaves recorded data and fit parameters intact.
- [x] **Identify the benchmark DGP.** Distinguish the immutable DGP snapshot associated
  with a generated table from the current editable DGP. Label which one supplies an oracle
  or comparison. Current-DGP results and live-study benchmarks refresh with edits; benchmarks
  for explicitly kept tables follow their immutable snapshots. Never imply that an authored
  DGP is the known origin of imported data.
- [x] **Dogfood the propagation as a whole.** Check paired A/B data under Data/Data,
  Data/DGP, DGP/Data and DGP/DGP, plus a joint source and an intervention. Verify values,
  pairing, row counts, explicit recording, fit-table selection, Undo and reload. Confirm
  source changes preserve observations and fit results; use focused numerical checks for
  pairing/generation and a short interaction walkthrough rather than a blanket test run.

**Deferred: broader plotting options.** Amber sample bars and method labels above are
in scope; the following XY/density-strip redesign remains deferred.

- [ ] Bring node and XY displays into agreement about observations, active forward values
  and the distribution being inspected; allow inspection of an inactive DGP without
  activating it or replacing data. Preserve independent exploratory axis selection.
- [ ] Consider a one-variable observed rug/histogram plus a single-hue density strip,
  evaluated directly from the DGP PDF. For two variables, consider conditional density
  shading over the existing value axes, with recorded points overlaid. Also retain generated
  points as an option; analytic density rendering must not require random draws.
- [ ] Settle distribution semantics before implementing: marginal versus conditional or
  joint density, treatment of additional parents, density versus categorical probability
  mass, and outcome spread versus parameter uncertainty. A single colour at each observed
  X cannot encode a whole distribution of Y. Use a shared density colour scale across
  conditional slices; do not silently smooth, average over parents or substitute sampling
  when direct evaluation/marginalization is unavailable.

**Data/DGP source choice and manual EM — 2026-11-17.** Grey Data and orange DGP
controls choose forward values per node without changing the observations used for fitting.
Authored and fitted parameters belong to one working model; an optional blue Reference
supports comparisons. Data replacement marks fits stale while retaining their parameters.
Joint sources switch their members together. Toggling one imported column preserves row
alignment with untouched partners; explicit resampling and legacy block policies remain available.

**Old Faithful · manual EM** exposes an actual latent component → eruption graph, editable
component tables, marginal/component PDFs and per-row soft membership probabilities.
E and M are separate persisted, undoable actions. No hidden regularization, resampling,
restarts or hard assignments. [Walkthrough and numerical targets](docs/em-workshop.md).
All 29 iterations and every responsibility match the independent Python calculation to at
least nine decimal places. 30 focused tests and typecheck pass. Browser checks cover E/M,
reload between steps, source switching, Undo/reset, dragging and a separate CSV mixture.
Manual EM currently supports a two-category latent parent with one Normal response;
arbitrary latent graphs still use their existing supported inference methods.

The EM UI now separates model specification, starting values/iteration estimates,
and an explicit **Fit · EM** stage (**E: infer memberships → M: fit parameters**).
Labelled **Values supplied by: Data / DGP** controls remain separate on the nodes.
Typecheck and a focused browser walkthrough confirm that E leaves parameters unchanged,
M updates the estimates, and the observed node remains Data-active. No algorithm changes.

**Explicit strata and estimator plots — 2026-11-16.** Native keeps exact values;
Bins carries authored cutpoints through to stratification and legacy propensity tables.
Automatic coarsening is removed; **Use quartiles** explicitly generates visible, editable,
persisted cuts. Unsupported strata still refuse the full-population estimate. Accumulation
is one pass so exact continuous values do not trigger repeated full-table scans. Canvas
estimating models and their point estimates are unaffected by representation changes.
Adjusted/oracle plots retain estimates and point clouds, omit unsupported intervals, and
say intervals are not implemented; observed summaries keep their descriptive intervals.
Arithmetic targets, the browser walkthrough and limits are in the
[estimator audit](docs/estimator-audit.md#explicit-strata-and-honest-plots-2026-11-16).
Validated with 40 focused tests, typecheck and the production-preview browser walkthrough;
no browser exceptions. Old simulation tests now specify their requested quantile cuts explicitly.

**Explicit fitting constraints — 2026-11-16.** Distribution-source mixture EM defaults
covariance ridge to zero. The source panel exposes the standardized-unit ridge, records it
with the fit and restores it on refit; existing sources keep their settings. Removed the
hidden component-mass cutoff, report failed starts, prefer converged candidates, and refuse
activation after nonconvergence. Both SEM Gamma moment-fitting paths use unbounded
shape = (mean / residual SD)²; no shape cap or denominator floor. Invalid or degenerate
moments refuse a fit (the explicit solver reports why).
Independent scikit-learn references for ridge 0 and 0.001 and reproduction settings are in
[distribution-reference.json](docs/audits/2026-11-16/distribution-reference.json).
Focused checks cover those references, the earlier explicit 1e-6 reference, small mixture
components, singular fits and Gamma shapes outside the former bounds. Browser dogfooding
covered candidate invalidation, activation, reload and refit with a persisted nonzero ridge.
Typecheck and 17 targeted tests pass; no browser exceptions. Overlap work remains paused.

**Adjustment selection and estimator inputs — 2026-11-16.** The canvas workflow labels
the graph adjustment set separately from the models. Estimator controls and method details
show the actual compiled expression inputs, including selected-but-unused and unselected inputs.
Long lists expand without nested scrolling. OR uses the outcome model; weighting/matching/
g-estimation use the treatment model; AIPW uses both. Differences remain allowed and never
rewrite or refit models. Graph status explicitly concerns the selected set, not model validity.
Checked against the existing independent doubly robust references, selection changes in the
browser, and IHDP's 25-input treatment model. No estimator values changed.

**IHDP canvas audit — 2026-11-16.** [Actual UI steps and independent numbers](docs/audits/2026-11-16/ihdp-canvas.md).
Imported 747 rows, batch-authored both models with 25 baseline covariates, fit both in
one action as independent factors, adjusted via multiselect, changed IPW normalization, and checked
selective invalidation/Undo/reload. 23 independent comparisons pass within 3.56e-13.
OR = 3.9286717509; tightly converged HT-IPW = 3.6958438004; AIPW = 3.9624894220.
The old Berkeley recipe's 3.6956988430 reflects its looser L-BFGS stopping rule;
the same objective's score and coefficient differences are recorded, not hidden.

- [ ] **Paused:** show both arms in overlap diagnostics. IHDP's control ESS is 587.8, but treated
  ESS is 83.5 and its maximum weight 29.8; the current headline only reports controls.

**Four-example dogfood — 2026-11-16.** [Walkthroughs and independent numerical audit](docs/audits/2026-11-16/README.md)
cover Friedman, Auto MPG, imported severity/recovery, and all four doubly robust model
combinations on `d46ed8d`. Coefficients, reconstructed predictions and key displayed
effect estimates agree with independent NumPy/SciPy references; largest unrounded
discrepancy is 4.11e-10. No application changes during this audit. Examples remain WIP.

- [x] **Clipped Analysis models controls:** pane grid rows now retain their content
  height and scroll. Normal mouse clicks verified at 1600×1100 and 1280×800.
- [x] Causal analysis starts open when adding models introduces the fit-results pane;
  explicit collapse/expand choices survive editing within the workspace.
- [x] New questions/imports default to Canvas models. Saved legacy plans retain their
  analysis choices; renaming variables preserves model source, normalization and smoothing.
  Fresh severity import shows crude results, with nuisance-model estimators unavailable
  until fitting. Fitting treatment/recovery restores OR/IPW/AIPW at +10 pp.
- [x] The multi-dataset blocker names matching tables in Data and histogram and, when
  a generator exists, selecting inputs and outputs together. Dogfooded Y-only generation
  refusal followed by successful joint regeneration and fitting on 37 paired rows.
  Checked with typecheck, 19 focused tests and the isolated production preview; no browser
  exceptions. The audit below remains a record of the earlier build.
- [x] Full precision now includes generator/analyst comparison metrics. Numeric table
  values stay on one line; causal columns adapt to the displayed digits and wide
  comparison tables can scroll horizontally. Checked with fitted Friedman and IHDP.
- [x] Categorical marginal results and uncertainty rows use named probabilities such
  as `severity · P(mild)` / `P(severe)`, with indexed fallback for unnamed vectors.
  Verified against the saved severity fit; numeric values are unchanged.

**Optional intercept — 2026-11-15.** The compact editor's α row can be removed and restored.
Omission changes the actual likelihood and generator expression, excludes the intercept from
fitting and preserves its parameter settings for restoration. Marginal models retain the explicit
zero-intercept choice. Full equations and canvas summaries agree; edits invalidate affected fits.

- [ ] Broaden latent MLE beyond the current fixed-calibration subset. Distinguish identification
  restrictions from implementation limits: a fixed loading or latent variance anchors scale, but
  two noisy indicators can need further restrictions depending on the mean/calibration assumptions.

**Fitting blockers — 2026-11-15.** Disabled Fit, generation and contribution buttons explain why
on hover. Latent-fit messages distinguish absent observations, unselected latent parameters and
the current fitter's calibration requirements; required latents can be added to the selection even
after their distributions are specified. Marginal fitting and calibration settings are named directly.

**Compact editor in the workbench — 2026-11-15.** C2 now underlies the shared node, arrow and
generator editor. The complete compiled equation is always visible, with dense contribution rows,
one-click and batch parent additions, optional centering, and optimizer starts in fitting Settings.
Calibration constraints and priors remain available there. Arrows add unfitted contributions;
declared categorical inputs use indicators. Mean and SD can use the same parent independently,
including explicit exp functions, actual heteroskedastic fitting and conditional density averaging.
The [thermometer walkthrough](docs/two-thermometers-workshop.md) covers the controls. The earlier
studies remain for comparison; shared/per-observation parameters and their naming remain deferred.
Validated with typecheck and ownership checks, 40 focused unit checks and five thermometer browser
workflows. Independent numerical targets cover OLS, categorical group means and unequal variances;
browser dogfooding also covers 25 IHDP parents and connecting directly to SD without adding a mean term.

**C2 compact editor study — 2026-11-15.** `/fit-designer.html?study=c2` compares C with C2
(now the default review). C2 has one contribution column, inline centering/removal, input-function
menu headings, and a parameter-function selector showing `Sum` / `exp(Sum)`. It removes expression
counts and coefficient Fixed/Estimate/distribution controls; parameters are estimated, with starts
editable beside their expression. The other candidates remain at `?study=inline` and `?study=earlier`.
Focused browser checks cover forms, centering, start values, batch edits, parent-dependent SD,
StudentT, removal back to a marginal specification, and narrow/mobile layouts. Typecheck/build pass.
Still a presentation prototype. Shared/per-observation quantities and naming (`scope`, `namespace`,
or another term) remain an open design question; no parameter-node system added here.

**Inline formula study — 2026-11-15.** `/fit-designer.html` now compares flowing tokens,
expandable argument slots and a compact term grid; the earlier study remains at `?study=earlier`.
All three edit the same draft shape: parents in any distribution argument, explicit exp wrappers,
linear/quadratic/interaction/indicator contributions, and shared parameters with inline distributions.
Fixtures cover a marginal thermometer, parent-dependent mean/SD, and 26-input IHDP. Search and batch
edits live inside long argument lists; parameter details unfold beside their contribution. These are
isolated prototypes, not workbench features or estimators. Typecheck/build and focused browser checks
cover all layouts, parameter distributions, interactions, marginal round trips, batch edits, StudentT,
340/420px cards and mobile overflow. Review before integrating a layout.

**Fit designer study — 2026-11-14.** `/fit-designer.html` compares an expandable formula,
formula inspector and model worksheet. Each has independent editable specifications for a marginal
reading, a latent measurement and 26-input IHDP; terms, parameter choices, nested latent laws and
batch edits are interactive. Fit previews a request only. Review the candidates before integrating
one into the workbench. Checked add/remove inputs, forms, centering, batch changes, nested parameters,
340/420px cards and mobile overflow; typecheck and isolated build pass. No inference behavior changed.

**Selection-driven model editing — 2026-11-14.**

- Follow-up dogfood: **Use marginal model** fits a connected observation without deleting its
  arrows or saved parent terms; **Use parents** restores them. Parameter settings remain explicit.
  Canvas equations, labels, densities and generator sampling respect the current conditioning.
  The missing-distribution shortcut now says **Add to selection** and retains existing selections.
  Published as `dad8787`; 32 focused unit checks and four browser workflows pass, including
  conditional → marginal → conditional, joint replacement, undo/reload and generation. Typecheck,
  ownership and production build pass. Public bundle and marginal/family/selection operations
  verified; A's marginal mean is 19.775 and MLE SD 1.9392. Full suite not rerun.
- Canvas selection determines fit/edit scope, including explicitly selected latents. Observed
  parents remain inputs; missing latent parameters require selection. No implicit select-all.
- One compact editor for nodes, edges and multiselect; direct Fit, collapsed settings, compact
  results. The special measurement-assumption replacement wizard is removed. Supplied examples
  may still contain authored calibration choices.
- Overlapping refits retire whole affected runs, preserving model specifications and independent
  fits. Shared estimated parameters require selecting their owners. Undo restores active results.
- Selected generator outputs are recorded in a new table, with required ancestors simulated as
  intermediates. Generator edits, analyst edits and recorded observations remain independent.
- Independent MLE fits use each factor's own complete rows. Joint models still require explicit
  pairing in one table. The [thermometer walkthrough](docs/two-thermometers-workshop.md) documents
  marginal, conditional, latent, replacement, undo and generation transitions.
- Previous fitting methods are retained for refitting; a selection containing different prior
  methods requires an explicit method choice. Numeric parameter edits commit on blur or Enter.
- Validation: typecheck, ownership checks, 35 focused unit checks and all four thermometer browser
  workflows pass. The calibrated latent fit matches the reference estimates and produces 160
  inferred temperatures. Production build passes; the full suite was not rerun (known failures below).
- Published through `f3066cd` on 2026-11-14. Public bundle verified against the local build; the live
  supplied-model fit automatically revealed four estimates and 160 inferred temperatures, with no
  browser exceptions. The generator workflow also passed against the deployed build.

**Plot consolidation — 2026-11-11.**

- [x] Shared XY, band, histogram, interval, axis, legend and facet primitives; distinct exploratory,
  causal, joint, predictive, distribution and specialized views retain their own adapters.
- [x] All finite supplied rows and interval endpoints; no display stride, percentile crop or
  automatic pooled regression. Explicit categorical support matrix and distribution units.
- [x] One observation explorer per workspace; independent axes survive model setup and fitting.
  Validated with typecheck, ownership checks, 38 focused unit checks, the gallery at normal panel
  sizes, and the thermometer setup/fit browser check. Tiny below-floor gallery fixtures still
  report label overlap. Published on 2026-11-12 with the incomplete measurement-setup fix
  (`b846747`); fresh and partly specified thermometer models both produced 160 inferred
  temperatures in browser checks against the public site.
- [ ] Add general grouping/facet controls to the exploratory XY view after dogfooding the common
  plot behavior. Do not add a control tailored only to severity.
- [ ] Replace the categorical severity teaching dataset with the agreed human-readable continuous
  example in a separate pass; preserve the existing count-based example until then.

**Example review reset — 2026-11-10.** All existing workspace examples are WIP under the
current observations / analyst / generator workflow. The verified list is empty; review and
restore examples one at a time. Dataset imports remain available independently. The older
[audit ledger](docs/example-audit-ledger.md) is historical evidence, not current approval.

- [x] Establish a small data-only severity / treatment / recovery starting point: 200 fictional
  rows, also available as CSV, with exact count-based targets in the
  [severity walkthrough](docs/severity-confounding-workshop.md).
- [x] Dogfooded the data-only severity graph, crude contrast, adjustment and explicit
  model fitting in the four-example audit. The separate `simpson-severity` workspace
  still has no recorded data and remains WIP.
- [ ] For each subsequent example, dogfood its starting state, intended user operations and
  numerical teaching claim before returning it to the verified list. Choose the next one together.

**Dead UI cleanup — 2026-11-10.** Removed unreachable primary editor branches and the retired
Demo/Pro UI switch, its duplicate result calculations, orphan components and unused direct
dependencies. Preserved equation/scenario controls, posterior uncertainty, gallery plots and shared
styles. The common model editor remains the primary editor.

**Thermometer workflows — implemented 2026-11-10.**
The three starting points now share the same primary editor: imported A/B columns, the latent
measurement scaffold, and the supplied generator/analyst example. See the updated
[walkthrough](docs/two-thermometers-workshop.md).

- [x] Adaptive observation XY plot with independent axes, actual aligned rows, paired counts,
  Pearson correlation and mean Y − X. It reuses the continuous/discrete plot and leaves causal
  roles and adjustment unchanged. No simulation fallback.
- [x] Shared compact model editor without requiring a reference DGP. Observations have their own
  attachment/table display; the old per-node data-versus-model source selector is absent.
  Existing equation-only SEMs and specialized scenario/constraint controls remain available;
  unsupported likelihood conversions refuse explicitly.
- [x] Independent generator/analyst variable and arrow membership, including latent variables.
  Grey marks recorded observations, blue analyst membership and amber generator membership.
  Adding V does not create data, a law, inferred values, or a member of the other specification.
  Removing membership preserves attached rows and the other specification.
- [x] Fits use recorded data only. The target table and included/excluded rows are named in the
  model editor; no-data Fit is disabled. Imported and generated tables use the same compiler and
  attachment selection. Conditional fitting needs observed parent inputs, not fitted parent marginals.
- [x] Explicit generation saves a new table with seed, row count and an immutable generator snapshot.
  Earlier tables remain selectable, and model edits never regenerate rows. Switching the fitting
  table clears affected active fits. Save/reload retains model membership and table provenance.
- [x] A manually supplied generator is allowed without claiming it produced imported data.
  Known-generator benchmarks follow the recorded table's generator snapshot, even after generator
  edits. Existing copula and empirical replay controls remain available in the DGP module;
  comparison generation still refuses those unsupported mechanisms.
- [x] Dogfood fresh-import association/agreement and B given A, explicit measurement assumptions,
  the calibrated joint latent fit, and adding an analyst-only V beside a supplied generator.

Remaining extensions: arbitrary latent-input prediction comparisons, posterior-draw prediction
comparisons, categorical-outcome XY views beyond the existing binary adaptation, and retiring the
remaining specialized equation controls once the common likelihood editor implements those forms.
No additional mode, implicit population fitting, or automatic generator assertion is planned.

**Release validation follow-up — 2026-11-12:** the routine suite passed 551 tests but failed both
`results/longitudinal-estimators.test.ts` cases with `stratified estimate is null`. Both failures
were reproduced from the previously deployed commit `ea260dd` in an isolated temporary checkout.
Reconcile these legacy teaching fixtures with the explicit support/data policy; do not restore
implicit simulation or smoothing just to recover their old numeric targets. Typecheck, production
build, and the public thermometer setup/fit checks passed.

**Cleanup validation follow-up:** `examples/dependenceExamples.test.ts` has two existing scientific
failures, reproduced against pre-cleanup commit `21b747f`: “TAIL & OVERLAP” expects a numeric IPW
estimate but gets unavailable, and “TWO LADDERS” expects a >0.5 difference but gets 0. Reconcile these
teaching claims with the explicit estimator/support policy; do not restore hidden fallbacks to make
the old targets pass. All 115 current examples and frozen historical inputs matched the pre-removal
capture (current examples compared apart from creation/update timestamps).

**Compatibility cleanup (2026-11-10):** shared the three named-dataset resolver implementations,
removed the export-only `compatibility/fitDgp.ts` facade while retaining its public exports, and
consolidated versioned document shape checks and hydration sequencing. The saved-file/session-data
policy distinction is explicit. See [compatibility boundaries](docs/architecture.md#compatibility-boundaries).
The larger follow-up removed the canvas's `editingLegacy` projection and moved live source/data
queries to canonical attachments and blocks. Copula eligibility is shared by the canvas and joint editor.
The 110 stored examples are now current documents loaded by cloning; runtime migration/refitting and
the v3 fixture generator are gone. All 110 documents and complete seeded simulation results were
compared exactly before/after conversion. The obsolete example configurators have now been removed;
115 frozen old documents retain the original numerical/compatibility test inputs without rebuilding
or refitting them. The estimator/output projection is still needed by existing SEM and simulation features.

**Friedman comparison workshop:** [steps and numerical targets](docs/friedman-workshop.md).
The dual specification editor, topology, joint contributions, curves, point fitting,
sample regeneration and persistence are implemented. The next explicit extensions are
general causal intervention comparisons, latent-input predictive integration and posterior-draw
comparisons. Baseline binary-treatment comparisons are now implemented in the
[Doubly robust workshop](docs/doubly-robust-workshop.md). Copula/replay sources are not supported by comparison sample generation;
the existing single-model workflows remain available. Do not silently substitute the
legacy equation simulator for the supplied probability-factor generator.

**Active dogfood: [IHDP](docs/ihdp-workshop.md), agreed 2026-11-06.** Start from
**New → Import data → IHDP**. The practitioner will test the capability claims,
find the actual controls and compare results. The workshop records the full audit,
first walk and findings; “available” claims are source-inspection claims awaiting
that exercise. Prioritize reported confusion and inconsistency over adding methods.

Keep `mu0` and `mu1` as ordinary, selectable columns/nodes. Explain their benchmark
meaning in descriptive copy; do not hide, disable or automatically exclude them.
The workshop contains a suggested blurb. Further node/edge editor consistency work
is parked while we dogfood other examples.

First finding fixed: the generic observed comparison now uses original paired rows
(IHDP +4.0211210 with restored source precision, n=747); empirical generation samples rows uniformly. Continue
checking these in the interface; details and limits are in the workshop findings.

**Continue the IHDP implementation audit before choosing changes.** Record findings
without treating them as instructions to immediately redesign or repair the app.

- **Statistical design principle:** preserve the practitioner's specified analysis.
  Smoothing, regularization, probability/weight clipping, trimming, dropping unsupported
  groups and estimator substitution must be explicit; no automatic repairs that change
  the analysis. Ordinary numerical stabilization that preserves the objective is distinct.
- [x] Make propensity-table smoothing explicit and default off. The pair-level added
  count is persisted, used by the comparison and overlap diagnostics, and defaults to 0
  for new and previously implicit settings. An explicit 0.5 reproduces the prior smoothing.
  Undefined g-estimation reports unavailable rather than returning zero; method details
  expose the actual diagnostics and a selected unavailable method is not silently replaced.
- [x] Audit and correct causal-estimator floors, caps, hidden GLM penalties,
  unsupported-stratum dropping, matching targets, invented arm means and fallbacks.
  See [implemented findings and limits](docs/estimator-audit.md). Canvas treatment/outcome
  models now supply the baseline binary estimators and overlap diagnostics. Unsupported
  continuous/longitudinal approximations report unavailable.
- [x] Expose distribution-source mixture ridge (default off) and remove old positive-SEM
  Gamma moment bounds; see the 2026-11-16 fitting-constraints checkpoint above.
- [x] Remove the implicit `ridge: 1e-6` from Gaussian outcome regression when the
  requested model is ordinary OLS; singular designs now return an explicit refusal.
  Full-precision IHDP crude, OLS and standardized arm means match the independent
  reference within 1e-11. Other response families and legacy fitting paths remain
  part of the hidden-corrections audit above.
- [x] Collect IHDP numerical targets from the existing workshop sources. Berkeley's
  course CSV matches CEVAE replication 1 after row alignment; its unpenalized HT-IPW
  reference is 3.6956988430. Independent Python calculations reproduce DoWhy's
  published crude/OLS/IPW/matching/stratification results within 1e-9; retain CausalML
  split-specific targets separately. See the [target table and reproduction](docs/ihdp-workshop.md#numerical-targets-collected-and-independently-checked-2026-11-06).
- [x] Restore full-precision IHDP from the pinned, checksummed CEVAE source; preserve
  all numeric digits through built-in CSV import. Display precision remains optional
  and off by default. Existing saved observations are preserved; reimport IHDP for
  the corrected source values.
- [ ] Continue matching the app against the external-reference set: the unpenalized
  logistic/HT-IPW canvas audit is complete (including the Berkeley solver-tolerance
  difference); next are the explicitly chosen DoWhy specifications. See the
  [implementation order](docs/ihdp-workshop.md#what-to-replicate-in-the-app-first).
  Expand to the exact IHDP
  tutorial methods and selected book examples already represented in the app. Pin data
  precision/checksum, dependency versions, model, estimand and all statistical options.
  Verify coefficients/propensities, retained rows, weights and arm means as well as the
  effect. Keep expected results independent of our implementation. See the
  [IHDP reference audit](docs/ihdp-workshop.md#external-reference-replication): DoWhy does
  not add our pseudocounts, but does use regularized logistic propensities, probability
  clipping for weighting and explicit small-stratum exclusions. Those are reference
  specifications to reproduce explicitly, not new app defaults.
- [ ] Fix the terminology in the **Output sidebar / causal-analysis results** after
  the audit: distinguish causal assumptions and graphical identification from
  adjustment-variable selection, the fitted estimating model, and estimator reliability.
  Explain why adding covariate → treatment arrows can change the causal interpretation
  without changing numerical estimates. Defer copy/layout changes for now.
- [x] Fix the **`Data_rows` causal-graph bug** (explicitly requested after the audit).
  Empirical row-selector links no longer enter causal analysis, including assertions
  retained in saved imports; new imports do not assert these links as causal. IHDP
  with covariates pointing to treatment and outcome has zero open paths after adjusting
  for x1–x25 and 25 without adjustment. Focused checks preserve genuine latent confounding,
  the 747 observed rows, crude +4.02112 and outcome regression +3.92867.
- [ ] Finish the **unavailable oracle output** audit across panels. The shared
  binary-results table and arm plots now suppress replay means (3.04 / 3.04 for
  IHDP) when the oracle is unavailable; its row expands to explain why. Other
  specialized outputs remain to be checked.
- [x] Check shared propensity support with all 25 IHDP controls. Unsmoothed joint
  bins have boundary propensities on 723/747 rows; full-population IPW/AIPW/matching
  now refuse instead of clipping. Stratification refuses rather than silently retaining
  only 24 rows. Crude and OLS independent targets are preserved. Smoothing remains
  a deliberate choice, and switching to canvas models is explicit.
- [ ] Dogfood converting custom saved legacy specifications to canvas models; do not
  silently translate categorical/spline/two-part models into a simpler family. Fresh
  IHDP import and explicit Normal/logistic canvas fitting are now verified above.

[Two thermometers](docs/two-thermometers-workshop.md) remains the smaller marginal
and calibrated latent-fitting fixture. [Synthetic cars](docs/synthetic-cars-workshop.md)
remains deferred, including its joint parent law, unrestricted loadings and
multi-outcome workflow. General latent marginalization and identification checks
also remain deferred.

Other retained work:

1. Enforce the agreed joint-source arrow rule: reject new generative arrows into active source members,
   including between members; continue allowing outgoing arrows into downstream SEM variables.
   Current code labels incoming edges inactive. Implement this as an explicit behavior change.
2. Design causal-estimator integration for arbitrary fitted sources. The current source results honestly
   report generated samples, without presenting equation-only causal estimators as supported.
3. Investigate bundle splitting separately: the existing 13.2 MB main bundle warning remains.

Keep broader factor/inference expansion parked during the IHDP walk. Existing
[distribution sources](docs/distribution-sources.md) remain supported.

## Deferred ideas retained from historical notes

- Audit unsupported public value kinds (`vector`, `time_series`) and surface graph-search truncation limits.
- Variable-bound conditioning remains rejection-only; preserve its semantics and diagnostics.
- Longitudinal ICE/positivity teaching, pooled-logistic nuisance models, causal survival and stochastic
  strategies need separate statistical design. Research is under `docs/research/`.
- Reproducible analysis exports, alternate-DAG comparison and assumption-ledger UI.
- Dedicated glossary examples and mediated moderation; retain the standalone terminology map.
- Benchmark work: per-row potential-outcome grading (PEHE/CATE), alternate CPS controls and external-truth labeling.
- Extend chart geometry checks to padding, whitespace and minimum legibility, separately from statistical correctness.

## Checkout, preview and recovery

- Sole checkout: `/home/joe/skunks/nudagitty`, branch `main`; owns Git and installed dependencies.
- The integration worktree was merged and retired on 2026-09-28. Its `code-cleanup` branch remains
  available as a recovery ref.
- Local built preview: `http://localhost:4173/workbench`; service `nudagitty-local-preview.service`.
  Build in the sole checkout. [CLAUDE.md](CLAUDE.md) documents service recreation.
- Single-checkout recovery: `/home/joe/.local/state/nudagitty/recovery/2026-09-28-single-checkout/`.
  Includes a verified full-history bundle and an archive of integration-local ignored files.
  Pre-merge tags: `checkpoint/pre-single-checkout-main-2026-09-28` and
  `checkpoint/pre-single-checkout-integration-2026-09-28`.
- Feature checkpoint: `checkpoint/pre-cleanup-2026-09-27` → `58fc8f1`.
- Retired canary snapshot: `archive/canary-worktree-2026-09-27` → `4f945e2`.
- Parked documentation-only project: [Aladynoulli stretch plan](docs/plan-aladynoulli-stretch.md),
  preserved from `aladynoulli-stretch` → `8fe7df0`; implementation remains deferred.
- Verified full-history bundle/instructions: `/home/joe/.local/state/nudagitty/recovery/2026-09-27-worktrees/`.
  The retired checkout's 262 non-build ignored assets were verified against the primary checkout before removal.
- Production restored on 2026-10-02: `https://nudag.joeha.kim/workbench`, port 8502, persistent user
  service `joesite-nudagitty.service`; lingering enabled. It serves `apps/web/dist` directly, so builds
  to that directory publish immediately. Use a separate output directory for unpublished work.
- Public deployment definitions: `/home/joe/skunks/joeha.kim/ops/joesite-status/`.
  The old canary definition remains retired. Deployment remains a separate action from pushing Git.

## Cleanup record

Completed: obsolete wrappers/docs/probes removed; test suites separated; data/document ownership and
import cycles fixed; numerical kernels consolidated with explicit policies; source activation and
execution organized; web commands/persistence/workers extracted; repeated output computation removed;
current references and browser acceptance consolidated. A subsequent ownership pass moved core tests
beside their implementations and organized web code into `app`, `workbench`, `pages` and `shared`.
Mixed type/constant collections were split among their owners; feature calculations, hooks, components
and styles now live together. Old serialized formats remain supported.
The full pre-cleanup plan/history is preserved at the checkpoint and preparation commit `db46ca8`.

| Measure | Before | After |
| --- | ---: | ---: |
| Unit/reference test cases | 765 | 564 |
| Full-suite runtime, two workers | 133.34s | 108.46s |
| Unit-test source lines | 10,870 | 10,784 |
| Unit-test files | 104 | 105 |
| Golden fixtures / lines | 110 / 6,925 | 15 / 789 |
| Browser specs / lines | 14 / 2,706 | 13 / 1,656 |
| Docs files / lines | 30 / 5,659 | 18 / 2,543 |
| Core root production modules | 34 | 1 |
| App.tsx lines | 2,378 | 1,421 |

The ownership pass reduced core source-root files from 30 to 1 (the public API), web source-root files
from 10 to 1 (the browser entry), and web source-root directories from 27 to 4. All 852 public core
exports are preserved. Stylesheet contents and aggregate import order are unchanged. The latest
full-suite timing above includes a concurrent production build; it is not a performance benchmark.

The reduction is in repeated cases and expensive computation, not an artificial test-file target.
All retained golden entries are byte-identical; numerical tolerances were not widened. The historical
60-second scientific-test timeout remains. Routine, scientific and compatibility suites are disjoint;
`npm run test:all` runs their union. The broad app-state harness that swallowed driver errors was retired.

Validation:

- **564 tests pass**, no failures or skips. Typecheck and production build pass.
- `check:boundaries` passes: **175 core production modules, zero runtime import cycles**. It also
  enforces the source-root entrypoints and prevents shared web modules from importing features or app state.
- **43 browser checks pass in 1.6m** against the built preview, including three authoring and four
  simulation oracles. They check actual numbers, ownership/undo/redo, source activation/replacement/
  restoration, imported SEMs, advanced inference, worker fallback, project/share formats and routing.
- All seven standalone HTML pages load their headings and styles with no browser errors or failed local
  requests. Test membership remains 90 routine, 11 scientific and 4 compatibility files, without overlap.
- Mobile touch/overflow checks pass. The responsive tool runs at phone, laptop, 1080p and 4K sizes
  with no browser errors. Visual review found the toolbar issue listed above; this is not a claim
  that all layouts are finished.
- Source plots inspected at desktop, tablet and phone sizes: observed density bars and dashed
  unconditional marginal curves remain distinct from generated joint samples.
- A direct collider-intervention probe reported no browser errors, accepted all 5,000 proposed rows
  and restored both root means to zero; the explicit sample filter remains recorded.
- Current local Markdown links resolve. Local preview service is active and returns HTTP 200.

Logs and reports: `/home/joe/.local/state/nudagitty/cleanup/2026-09-27/`;
the source-ownership pass is in its `structure/` subdirectory.
