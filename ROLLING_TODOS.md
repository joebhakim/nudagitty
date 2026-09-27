# Active cleanup plan

Status: cleanup in progress on `code-cleanup`, based on `58fc8f1` (2026-09-27).
This file is the single active backlog. The previous 608-line history is preserved at
`checkpoint/pre-cleanup-2026-09-27:ROLLING_TODOS.md`. Superseded TODO/memory files were removed after triage.

## Scope and checkpoints

Preserve SEM editing, causal analysis, examples, copulas, empirical data, advanced inference,
saved projects/share formats, and fitted distribution sources. Reduce duplicate implementations,
repeated test work, and misleading documentation. Keep scientific provenance and distinct
statistical assumptions explicit. Each stage ends with a working commit and removes the path it replaces.

- Active checkout: `/home/joe/skunks/nudagitty-model-integration`, branch `code-cleanup`.
- Primary checkout: `/home/joe/skunks/nudagitty`, branch `main`; shared Git and dependencies.
- Feature checkpoint: `checkpoint/pre-cleanup-2026-09-27` -> `58fc8f1`.
- Retired canary snapshot: `archive/canary-worktree-2026-09-27` -> `4f945e2`.
- Parked documentation-only project: `aladynoulli-stretch` -> `8fe7df0`.
- Recovery bundle/instructions: `/home/joe/.local/state/nudagitty/recovery/2026-09-27-worktrees/`.
- Local built preview: `http://localhost:4173/workbench`; user service `nudagitty-local-preview.service`.
- Public deployment definitions are in `/home/joe/skunks/joeha.kim/ops/joesite-status/`.
  Publishing and production promotion are separate from cleanup.

## Baseline and acceptance

Pre-cleanup inventory: 104 unit-test files / 10,870 source lines; 6,925 golden-snapshot lines;
14 browser specs / 2,706 lines; 30 docs / 5,659 lines; 34 production modules at the core root.
App.tsx is 2,378 lines; generic document construction imports the generated example catalogue;
data registry/access/resolution form a five-module import cycle.

Preparation baseline: all 765 tests in 104 files passed in 133.34 seconds; the slowest file,
outcomeLearners.test.ts, took 81.39 seconds. Typecheck and production build passed (the existing
large-chunk warning remains). Five source/inference browser checks passed against the built preview
in 15.4 seconds. Preview returned HTTP 200. Deployment registry paths/branches and systemd unit
definitions were validated. Logs and the JSON test report are in the recovery directory.

Use the existing complete-suite command
`npx vitest run --testTimeout=60000 --maxWorkers=2` until stage 1 establishes suite boundaries.
The larger timeout is already needed by historical outcome-learner experiments; it is not a new
assertion tolerance. Keep test failures visible. Measure before/after runtime with matching settings.

Use existing tests/fixtures first, and add coverage only for a meaningful missing contract.
Do not freeze another whole application snapshot before refactoring.

| Workflow | Evidence to retain |
| --- | --- |
| SEM authoring | Coefficient edits change generated values; undo/redo restores them; node movement does not rerun simulation |
| Data and observations | CSV/built-ins bind correct columns; observed rows survive source changes; stale/missing bindings are diagnosed |
| Old Faithful sources | Fit/preview/activate/refit/replace/deactivate; independent numerical reference; generated joint dependence and downstream SEM |
| Interventions and conditioning | Existing precedence, companion invariance, conditioning behavior, reproducible seeded execution |
| Advanced inference | MLE/run replacement, activation, fitted parameter display, missing-artifact refusal |
| Causal outputs | Representative graph identification, adjustment, literature and longitudinal results preserve their assumptions |
| Persistence | Autosave/reload, old-document migration, project export/import in a fresh context, supported share formats |
| Presentation | Observed density histograms and dashed fitted marginal curves agree with source parameters; responsive UI and no browser errors |

## 0. Preparation

- [x] Commit an exact snapshot of retired canary and verify all source work is preserved.
- [x] Preserve the Aladynoulli branch and a verified full-history Git bundle.
- [x] Verify the retired checkout's 262 non-build ignored assets are duplicated in the primary checkout.
- [x] Remove both redundant worktree directories with Git; restore the primary checkout to main.
- [x] Create code-cleanup from the feature checkpoint; retain distribution-sources unchanged.
- [x] Correct checkout/branch references in the canary registry and service definition.
- [x] Record baseline test/typecheck/build results and confirm local preview health.
- [x] Commit cleanup preparation and deployment-definition changes separately.

## 1. Retire debris and establish verification boundaries

- [x] Delete __probe_glyph.test.ts and other proven temporary artifacts; inspect callers before deleting exports/packages.
- [x] Remove empty worker-package indirection after migrating its remaining imports.
- [x] Make uilab-shot.spec.ts optional and use configured browser/base URL settings.
- [x] Separate routine contracts, scientific references, compatibility checks, and browser workflows with explicit commands.
- [x] Compute repeated outcome-learner results once; remove duplicate assertions and incidental catalogue-order checks.
- [x] Review historical memory/TODO files; keep real unresolved tasks here, then remove redundant files.
- [x] Delete superseded inventories; retain only useful historical reasoning and scientific provenance.

Stage 1 validation: 559 tests across 103 files passed in 109.2s; typecheck/build and five browser checks passed. All 15 retained golden entries are byte-identical.

Exit: a smaller, clearly defined routine suite; no diagnostic-only tests or competing active plans.
Move-only changes do not count as test reduction. Keep enough existing coverage for later refactors.

## 2. Data and document ownership

- [x] Separate dataset registry/assets/fingerprints from graph bindings, picker copy, and CSV presentation; break the data import cycle.
- [x] Move generic document construction out of example loading.
- [x] Establish one current document API; isolate versioned decoding and legacy projections at compatibility boundaries.
- [x] Convert live callers before removing older lifecycle paths; preserve serialized versions and project semantics.
- [x] Make public exports intentional; internal modules import their owner directly, not the all-purpose core barrel.
- [x] Resolve graph clone/default/normalize/manipulate cycles by assigning lower-level ownership.

Exit: ordinary data lookup and document construction do not depend on fitting, example content,
or legacy adapters. Current application callers have one document lifecycle.

Stage 2 validation: all 559 tests, typecheck, production build and five browser workflows pass.
Core has zero runtime import cycles; `npm run check:boundaries` protects low-level data and constructor ownership.
Legacy projections remain explicit read adapters for existing estimators and old formats.

## 3. Numerical routines and fitting

- [x] Define missing/invalid/empty-weight contracts and consolidate the six weightedMean variants.
- [x] Consolidate sigmoid, linear solving, and genuinely shared quantile/covariance routines.
- [x] Preserve intentional distinctions such as positive-definite versus semidefinite Cholesky requirements.
- [x] Move actual statistical fitting out of web compute/ipw.ts; preserve distinct cross-sectional and longitudinal estimators.
- [x] Separate distributionSource and copula code into data-free mathematics, document operations, and execution adapters.
- [x] Keep numerical reference checks near their owning algorithms; use task-specific wrappers only for real policy differences.

Exit: shared calculations have one implementation and explicit failure semantics; UI code does not estimate models.

## 4. Source and execution integration

- [x] Document and implement one clear document -> resolution -> preparation -> execution path, including scenario providers.
- [x] Centralize source activation, replacement, restoration, eligibility, and diagnostics consumed by UI and execution.
- [x] Preserve empirical, copula, fitted-joint, equation, and advanced-factor semantics; source clouds do not invent causal assertions.
- [x] Consolidate provider/override precedence and condition translation; retire superseded orchestration after converting callers.
- [x] Verify scalar/compiled parity, seeded joint behavior, unavailable sources, and stale data using a compact mechanism matrix.

Exit: the canvas and execution agree about which mechanism supplies every variable.

Stages 3–4 validation: 562 tests, typecheck, production build and five source/inference browser workflows pass.
Numerical baselines are unchanged. Rank versus interpolated quantiles retain their distinct contracts.
Shared weighted means expose missing-data/denominator policies; covariance factorization distinguishes PD from PSD.
Source providers remain explicit scenario execution inputs; current execution semantics are documented.

## 5. Web workflow ownership

- [ ] Reduce App.tsx to workspace composition; give editing commands, selection, persistence, workers, and output selection narrow interfaces.
- [ ] Split shared/appState.ts into persistence/serialization, routes, and initialization.
- [ ] Share worker lifecycle handling while preserving cancellation, stale-result rejection, fallback and position-only edit behavior.
- [ ] Separate estimator results, example interpretation, and output rendering; remove duplicate computation paths as callers migrate.
- [ ] Define chart input contracts for counts/densities, observed/generated rows, and marginal/conditional curves; share only equivalent behavior.
- [ ] Preserve SEM, advanced access, keyboard/selection behavior, and responsive layouts during extraction.

Exit: each workflow has one state/command owner; hooks are cohesive interfaces rather than relocated App fragments.

## 6. Consolidate coverage and current reference docs

- [ ] Keep one catalogue smoke pass plus selected mechanism/reference fixtures; remove repeated full-example sweeps.
- [ ] Replace broad golden coverage where smaller semantic/numerical assertions cover the same contract; explain every changed numerical baseline.
- [ ] Remove tests defending deleted paths and redundant wording; preserve migration, scientific, joint-dependence, and substantive UI checks.
- [ ] Keep README, a current architecture reference, essential semantic contracts, scientific provenance, and this active backlog.
- [ ] Update links and obsolete schema/entrypoint claims; archive completed plans only when their reasoning is still useful.

Exit: fewer repeated cases and expensive runs, current documentation, and an explainable acceptance matrix.

## 7. End-to-end closeout

- [ ] Run retained routine, scientific, compatibility, and browser checks; typecheck and build in the integration checkout.
- [ ] Exercise the acceptance workflows against the built local app; inspect actual numbers and plots, persistence, console errors, and responsive layouts.
- [ ] Compare test cost, duplicate implementations, dependency cycles, and documentation inventory against baseline.
- [ ] Commit the closeout with remaining product limitations explicit; keep publication/promotion a separate decision.

## Separate product work

- Agreed incoming-arrow rule: ordinary canvas rejects generative arrows into active joint-source members,
  including between members; downstream outgoing arrows remain allowed. Current code only labels incoming
  edges inactive. Implement as a distinct behavior commit, not hidden in mechanical refactoring.
- Causal-estimator integration with arbitrary fitted sources remains incomplete; source-mode results must
  retain the current honest capability boundary.
- Keep the broader inference/structured-model expansion parked. Details of the retained source workflow
  are in [plan-distribution-sources.md](docs/plan-distribution-sources.md).
- Prior unresolved ideas remain recoverable from the checkpoint backlog and archived Aladynoulli branch;
  stage 1 will triage them instead of importing the whole historical diary into this plan.

## Deferred issues retained from historical notes

- Audit unsupported public value kinds (vector/time_series) and surface graph-search truncation limits.
- Variable-bound conditioning remains rejection-only; preserve its semantics and diagnostics.
- Longitudinal ICE/positivity teaching, pooled-logistic nuisance models, causal survival and stochastic strategies need separate statistical design.
- Reproducible analysis exports, alternate-DAG comparison and assumption-ledger UI are future product work.
