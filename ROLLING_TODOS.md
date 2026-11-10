# Active backlog

The code cleanup completed on `code-cleanup` (2026-09-27) and was merged into `main` on
2026-09-28. Current ownership and execution
contracts are in [architecture](docs/architecture.md). This file is the only active backlog;
completed plans and the old diary remain recoverable in Git.

## Next product work

**Thermometer workflows — design before further model harmonization (2026-11-10).**
Develop the two existing entry points together: import just the paired thermometer A/B data,
and open the thermometer model with its proposed latent temperature and attached observations.
These are starting documents in the same workspace, not separate user modes. The following
are accumulated work items; the color/editor proposal remains a design decision, not an approved implementation.

- [x] Add **Two thermometers — generator vs analyst** as a separate menu example using the newer
  editor. It preserves the original 160 readings, supplies the known reference generator, and starts
  the calibrated analyst model with four unestimated parameters. Fitting either reading opens the
  joint measurement fit. The data-only import and original latent-model workshop remain available.
  Latent-input prediction comparisons are still explicitly unavailable; parameter estimates, population
  curves and inferred temperatures use the existing measurement-model inference path.
- [ ] **Adaptive XY plot independent of causal roles.** Allow choosing variables that are neither
  exposure nor outcome, without drawing an arrow, fitting a law, or assigning roles. Preserve the
  existing adaptation to continuous/discrete variable types; do not introduce a separate scatterplot.
  Keep exploratory axis selection independent of the causal question and adjustment plan, including
  when a document already has exposure/outcome candidates. Compare actual aligned observations,
  report available paired rows, and do not silently substitute simulated values for missing observations.
  Dogfood A versus B directly after import, and switching exploratory axes in an existing causal analysis.
  Current coupling is in `workbench/results/question/pairs.ts` and the focused-question wiring in `App.tsx`.
- [ ] **Consistent node/model editing across both entry points.** Thermometer A currently exposes
  the older `source: Observed rows · attached column` control. `App.tsx` selects the newer
  `ModelComparisonEditor` only when `referenceDgp` exists. Inventory and reconcile these controls
  without requiring a second specification just to get the newer editor; consider retiring the old
  editor entirely once its capabilities are covered. Keep observed attachments,
  specified/fitted laws, and generation/resampling choices distinguishable; fitting must not erase data.
- [ ] **New unobserved/latent variable walkthrough.** Add V to the imported A/B data, mark it latent,
  connect V to both thermometers, specify its measurement model, and attempt inference. Preserve
  partial specification: no attached column does not supply a probability law, and a chosen law does
  not supply inferred row-level values. Data-backed node creation currently sets its value source to
  `unassigned`. Decide whether visible, editable working defaults would improve this; distinguish a
  default law or optimizer start from fixed assumptions, fitted parameters and inferred values rather
  than forbidding useful defaults. Also check the supplied
  latent-temperature example, so new and imported model fragments use consistent controls and states.
- [ ] **Evaluate grey observations alongside generator and analyst colors, including nodes.** Grey
  would mean recorded values in an attached dataset, whether imported or sampled from a generator;
  provenance distinguishes their origins. Generator/analyst colors indicate membership in those
  specifications. These memberships can coexist on a variable, not three mutually exclusive modes.
  Show an analyst-only latent even when absent from both generator and data, a generator-only latent,
  observed variables shared by both models, and observed columns unused by either. Node identity is
  currently shared and graph edits synchronize nodes across both; shared identity must not force
  membership or require a law in the other specification. Candidate display remains to be designed.
- [ ] **Make the fitting dataset explicit and unify imported/generated observations.** Fit the chosen
  analyst specification to a named dataset/version with a visible row scope. **Agreed rule: fitting
  accepts recorded data only, never a DGP.** With no fitting data, Fit is unavailable; it does not
  redirect to generation. Generate observations is a separate action (explicit row count and seed);
  sampling creates the grey dataset, which can then be selected for Fit.
  Do not sample implicitly inside Fit or add a direct population/DGP fitting path. Refit reuses those
  rows unless regeneration is requested. Multiple datasets require an explicit target and alignment.
  Prediction draws or inferred latent values must not silently become observations used for fitting.
  Known-generator calculations and benchmarks remain possible as evaluations, separate from fitting.
- [ ] **Restrict the known-DGP claim to recorded generation provenance.** Ordinary CSV imports have
  observations and optional analyst specifications; an authored model, fixed parameters or a fit do
  not establish their generating process. Revised proposal: do not offer a known-DGP assignment for
  arbitrary imported rows. Analyst models may still be generative and may be manually specified rather
  than fitted. Sampling from one creates a new dataset with that model version as its known generator;
  it does not retroactively make the model the source of its training data. Reopening a saved generated
  dataset with its generator provenance should preserve the relationship. Model/sample lineage belongs
  to the particular dataset, not an unconditional truth claim about every table in the workspace.
  Generated samples already store dataset ID, generator signature, seed and row count; make this
  relationship legible and retain it when the generator changes without regenerating the rows.
  Table replay/resampling is an empirical generator option, preserving joint rows; it does not supply
  causal intervention mechanisms. Use these relationships to replace the ambiguous per-node source
  choice without losing explicit simulation and resampling controls.
- [ ] **Extend the paired-data dogfood beyond fitting.** Start with inspection/association, then
  agreement via paired B minus A, conditional prediction B given A without a fitted A marginal, and
  finally the latent measurement model. Keep these questions distinct; agreement and association do
  not themselves require an exposure/outcome designation or a causal model.

**Compatibility cleanup (2026-11-10):** shared the three named-dataset resolver implementations,
removed the export-only `compatibility/fitDgp.ts` facade while retaining its public exports, and
consolidated versioned document shape checks and hydration sequencing. The saved-file/session-data
policy distinction is explicit. See [compatibility boundaries](docs/architecture.md#compatibility-boundaries).
The larger follow-up removed the canvas's `editingLegacy` projection and moved live source/data
queries to canonical attachments and blocks. Copula eligibility is shared by the canvas and joint editor.
The 110 stored examples are now current documents loaded by cloning; runtime migration/refitting and
the v3 fixture generator are gone. All 110 documents and complete seeded simulation results were
compared exactly before/after conversion. Compatibility builders remain for old callers; the remaining
estimator/output projection is still needed by existing SEM and simulation features.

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
- [ ] Separately expose the distribution-source mixture EM covariance constraint/penalty
  and audit old positive-SEM gamma moment bounds; these are generation-fitting paths,
  outside the causal-estimator consolidation.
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
- [ ] Continue matching the app against the external-reference set: Berkeley logistic
  propensity + explicit HT-IPW normalization, then the DoWhy specifications. See the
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
- [ ] Dogfood converting an existing IHDP legacy analysis to the canvas treatment and
  outcome specifications; do not silently translate categorical/spline/two-part models
  into a simpler family. The three-variable quadratic example validates the first path.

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
- Parked documentation-only project: `aladynoulli-stretch` → `8fe7df0`.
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
