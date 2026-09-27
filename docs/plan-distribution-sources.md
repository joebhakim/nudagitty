# Distribution sources: first usable version

Status: implemented on 2026-09-27 in the integration checkout; local validation recorded below.
Branch: `distribution-sources`, based on checkpoint `1178928` on `model-integration`.

## Product decision

Keep the existing SEM editor and causal workflows. Narrow the new modeling feature to:

**Observed data → fit a distribution → inspect a preview → activate a source → generate through the existing SEM.**

A source can supply one variable or several variables jointly. Old Faithful must be representable as a
two-component bivariate Gaussian mixture, with a separate mean vector and full covariance matrix per
component. The existing waiting-time mixture plus shared eruption regression is a different model and is
not the acceptance target.

## Scope

- One source panel: choose numeric columns, distribution, fit, inspect, activate.
- Initial families: univariate Normal, multivariate Gaussian, two-component multivariate Gaussian mixture.
- Maximum-likelihood fitting with automatic initialization; any covariance constraints/regularization must
  be explicit in the fitted result and diagnostics. Do not describe a regularized fit as unconstrained MLE.
- One active configuration per source, with a separate unactivated candidate fit.
- Histograms for one variable; observed/generated scatterplots and fitted contours for two variables.
  For higher-dimensional sources, select a pair of columns for the two-dimensional view.
- Generate all member variables from one joint draw for each simulated row, then evaluate downstream SEM
  equations. A mixture component is chosen once for the whole vector, not separately for each coordinate.
- Save/reopen and project export/import retain the active source and its numerical parameters.

Park general factor selection, shared parameter ownership, priors, MAP, posterior sampling, run comparison,
hierarchical/time models, and new inference backends. Preserve the existing implementation and saved-project
compatibility; remove its general fit/infer entry from the main toolbar only when the replacement flow works.
Older statistical-model projects must remain inspectable through a clearly marked advanced compatibility path.

## Behavioral rules

1. Importing data retains observed rows independently of how a variable is generated.
2. Fitting creates a candidate. It does not change the current simulation source.
3. **Use for simulation** activates the candidate for all members together. Refitting leaves the previous
   source active until an explicit replacement. Failed fits cannot erase an active source.
4. One variable has one active generation source. Overlapping source membership needs an explicit,
   atomic replacement rule; never silently split a joint source or combine independent coordinate draws.
5. Show the active distribution, fitted parameters, data/column identity, included rows, and fit diagnostics.
   Distinguish draft controls, candidate values, and active values without exposing internal run plumbing.
6. Canvas, source panel, node editor, SEM/DGP inspector, and saved project describe the same active source.
   Preserve observed-data provenance while showing that generation now uses a fitted distribution.
7. A shared distribution/source is not automatically a causal assertion or a latent common cause. Do not
   invent causal arrows between Old Faithful columns or let a visual source group change identification.
8. Existing hard interventions retain precedence over source values. Overriding one member does not
   condition or refit its companions; conditioning remains a separate operation. Preserve this distinction
   in both execution and explanatory text.
9. Source edits invalidate a mismatched candidate visibly. Missing or invalid active parameters produce a
   clear diagnostic, never a silent fallback to old equations or empirical rows.
10. Existing SEM examples, authored coefficients, observed rows, and legacy project meaning remain intact.
    Do not silently translate a legacy regression model into a joint Gaussian mixture.

## Implementation sequence

### 1. Define the source contract and execution seam

- [x] Define a small persisted source object: member/column mapping, family, active parameters, fit metadata,
  and identity/version information. Keep candidate fit state separate from the active source.
- [x] Extend the existing document/commands and scenario-source machinery rather than introduce another
  project store or simulation engine. Inspect `resolution/schemaV3.ts`, `resolution/commandsV3.ts`,
  `probabilistic/graphDocument.ts`, and the existing simulation provider interface first.
- [x] Implement seeded joint-vector generation through that provider seam, including downstream equations
  and hard-override precedence. Preserve source grouping without asserting causal structure.
- [x] Define migration/default behavior for old documents, atomic source replacement, and clear handling
  of incompatible members or missing data. Reuse current data attachment and fingerprint machinery.

Deliverable: a source with supplied parameters generates the intended joint distribution and feeds an
ordinary SEM correctly, with no fitting UI required yet.

### 2. Fit the bounded family set

- [x] Implement Normal/Gaussian mean and covariance estimation using the MLE convention.
- [x] Implement two-component full-covariance Gaussian-mixture fitting using EM, deterministic automatic
  initialization and multiple starts. Evaluate mixture likelihood stably.
- [x] Specify covariance conditioning/floors, scaling, collapsed-component handling, sample-size checks,
  constant columns, nonfinite values, and complete-row inclusion. Record interventions by numerical
  safeguards instead of silently treating a degenerate solution as a successful ordinary fit.
- [x] Return parameters, objective, iterations/convergence, component weights and diagnostic messages.
- [x] Compare results against independent reference fixtures and test generated moments/covariances and
  component membership behavior. Include differing column scales and intentionally degenerate inputs.

Deliverable: Old Faithful fits without hand-entered starting values; numerical failure is distinguishable
from a valid but poorly fitting distribution.

### 3. Build the single source workflow

- [x] Connect import/column selection to one source panel, reusing `data/ImportDataModal.tsx` and the data
  attachment infrastructure where useful.
- [x] Add distribution choice, fit action, included-row summary, diagnostics and candidate plots.
- [x] Add explicit activation/replacement and a persistent active-source summary when reopening the panel.
- [x] Replace the main general fit/infer toolbar entry after this flow is usable. Retain legacy access for
  documents using existing factors; do not present the full inference platform in the new simple flow.

Deliverable: import → fit → inspect → activate can be completed without JSON or chat-provided parameters.

### 4. Integrate presentation and portability

- [x] Extend `outputs/DgpInspector.tsx` to show the actual active source and downstream equations. It must
  not report obsolete coefficients, empirical replay, or an invented imposed causal effect.
- [x] Give node/canvas/source displays a common active-source interpretation. Reuse source-cloud geometry
  where appropriate without reusing its latent-cause semantics or misleading “REAL ROWS” label.
- [x] Extend existing autosave/project export/import (`shared/appState.ts`, `share/exportDocument.ts`)
  so active parameters and required carried data survive a fresh browser profile without IndexedDB history.
- [x] Verify source changes, refitting, switching to observed rows, downstream edits and undo/redo.

Deliverable: every surface agrees, and reopening a portable project reproduces its generation behavior.

### 5. Acceptance and release checkpoint

- [x] Old Faithful: import 272 rows, fit a two-dimensional two-Gaussian mixture, inspect fitted contours and
  generated samples, activate, add an ordinary downstream SEM variable, save, reopen, and reproduce.
- [x] Numerical evidence checks the joint model, not only separate marginal histograms or labels.
- [x] Existing SEM examples still support editing, simulation, causal analysis and interventions. Compare
  representative old examples and saved projects; explain any seeded numerical changes.
- [x] Verify malformed input/fitting errors, activation feedback, reload, fresh-profile project import,
  and a narrow viewport in the browser. Run focused tests, full suite, typecheck and build.
- [ ] Review in the integration checkout, then make an explicit decision about promotion to canary/main.

## Known baseline and local operation

The checkpoint contains replacement-fit activation, activation feedback, fitted canvas coefficients, and
regression coverage for activation/refitting/reload. The new distribution-source path now has an explicit source-aware SEM/DGP display. The advanced legacy
factor workflow remains separate; this change does not reinterpret those saved models.

On 2026-09-27, the production build/typecheck and four modeling browser tests passed. The checkpoint's two
focused core/display test files also passed (10 tests). Earlier full-suite validation had 758 passing tests
and a timeout in an existing numerical test; that file passed all 11 tests on an isolated rerun.

Local preview: `http://localhost:4173/workbench`, user service `nudagitty-local-preview.service`, serving
`apps/web/dist` from `/home/joe/skunks/nudagitty-model-integration`. The service is transient and may need
recreating after reboot. Build in this checkout to update it. Do not build the non-main production-designated
checkout at `/home/joe/skunks/nudagitty` as part of this work.

## Implemented behavior and remaining limits

- `distributionSource.ts` owns fitting, validation, activation/restoration and seeded joint sampling.
  Source parameters live inline in the existing scenario; no artifact database is needed to reopen them.
  Old documents omit the optional field and retain their prior behavior.
- Gaussian covariance uses the MLE denominator. Two-component mixtures use full covariance, automatic
  multiple starts, standardized columns and a 1e-6 diagonal covariance ridge in standardized units.
  The UI explicitly calls this regularized EM. Sources support 1–12 continuous numeric columns.
- A candidate leaves the active source untouched. Replacement must cover every member of overlapping
  sources; restoration returns the original generation policies. Deleting a member restores the group.
  Advanced factor activation cannot silently split an active fitted distribution.
- New source results show actual simulated samples and downstream SEM summaries. Equation-only causal
  estimator/oracle results are not shown in this view; integrating those estimators with arbitrary fitted
  sources is follow-up work. Graph identification remains based on explicitly authored causal assertions.
- Core tests compare Old Faithful to an independently generated scikit-learn full-covariance mixture
  fixture (see `scripts/generate-faithful-mixture-reference.py`), and verify joint covariance, scaling,
  missing/degenerate data, source replacement, stale data, downstream equations, interventions and conditioning.
- Browser coverage exercises the new flow, candidate isolation, partial replacement rejection, adding a
  downstream variable, reload, portable export/import in a fresh context, restoration and undo/redo.
  Desktop, tablet and phone screenshots are in `apps/web/screenshots/distribution-*.png` (gitignored).
- Promotion to canary/main is still a separate decision. This checkout serves the built localhost preview.

### Final validation (2026-09-27)

- `npx vitest run --testTimeout=60000 --maxWorkers=2`: 103 files, 763 tests passed.
  The default run passed 762 tests and timed out in the pre-existing slow outcome-learner test;
  the complete rerun used a larger runtime budget and reduced concurrency, with no assertion changes.
- `npx tsc -b`, `npm run build`, and `git diff --check` passed. Vite still reports the existing large-bundle warning.
- Six Playwright checks passed against the production preview: distribution sources, four legacy modeling
  tests, and the reusable responsive screenshot check. The new source test also checks three viewport sizes.
- Preview HTTP 200; `nudagitty-local-preview.service` is active and serves this integration checkout.

### Node fit comparison

Active distribution-source members now show original observed-data histograms with dashed analytic
unconditional marginal densities. Both layers share a density scale. Mixture marginals retain the fitted
component weights and use the selected coordinate mean and diagonal covariance. Node captions identify
both layers; interventions and sample filters affect the generated sidebar samples, not this comparison.

Node-plot validation: 765 tests across 104 files passed (60-second timeout, two workers), five browser
checks passed, and typecheck/build passed. Screenshot: `apps/web/screenshots/fitted-marginal-nodes.png`.

### Agreed next behavior: incoming arrows

The ordinary canvas should reject generative arrows into members of an active joint distribution,
including arrows between its members. Outgoing arrows into downstream SEM variables remain allowed.
Conditioning is an operation on the joint distribution, not an arrow. Separate causal assertions remain
an advanced concern. This rule is agreed but not yet enforced; the current implementation labels incoming
edges inactive. Implement the rule after the requested read-only codebase review.
