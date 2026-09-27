# Distribution sources: first usable version

Status: prepared 2026-09-27; implementation has not started.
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

- [ ] Define a small persisted source object: member/column mapping, family, active parameters, fit metadata,
  and identity/version information. Keep candidate fit state separate from the active source.
- [ ] Extend the existing document/commands and scenario-source machinery rather than introduce another
  project store or simulation engine. Inspect `resolution/schemaV3.ts`, `resolution/commandsV3.ts`,
  `probabilistic/graphDocument.ts`, and the existing simulation provider interface first.
- [ ] Implement seeded joint-vector generation through that provider seam, including downstream equations
  and hard-override precedence. Preserve source grouping without asserting causal structure.
- [ ] Define migration/default behavior for old documents, atomic source replacement, and clear handling
  of incompatible members or missing data. Reuse current data attachment and fingerprint machinery.

Deliverable: a source with supplied parameters generates the intended joint distribution and feeds an
ordinary SEM correctly, with no fitting UI required yet.

### 2. Fit the bounded family set

- [ ] Implement Normal/Gaussian mean and covariance estimation using the MLE convention.
- [ ] Implement two-component full-covariance Gaussian-mixture fitting using EM, deterministic automatic
  initialization and multiple starts. Evaluate mixture likelihood stably.
- [ ] Specify covariance conditioning/floors, scaling, collapsed-component handling, sample-size checks,
  constant columns, nonfinite values, and complete-row inclusion. Record interventions by numerical
  safeguards instead of silently treating a degenerate solution as a successful ordinary fit.
- [ ] Return parameters, objective, iterations/convergence, component weights and diagnostic messages.
- [ ] Compare results against independent reference fixtures and test generated moments/covariances and
  component membership behavior. Include differing column scales and intentionally degenerate inputs.

Deliverable: Old Faithful fits without hand-entered starting values; numerical failure is distinguishable
from a valid but poorly fitting distribution.

### 3. Build the single source workflow

- [ ] Connect import/column selection to one source panel, reusing `data/ImportDataModal.tsx` and the data
  attachment infrastructure where useful.
- [ ] Add distribution choice, fit action, included-row summary, diagnostics and candidate plots.
- [ ] Add explicit activation/replacement and a persistent active-source summary when reopening the panel.
- [ ] Replace the main general fit/infer toolbar entry after this flow is usable. Retain legacy access for
  documents using existing factors; do not present the full inference platform in the new simple flow.

Deliverable: import → fit → inspect → activate can be completed without JSON or chat-provided parameters.

### 4. Integrate presentation and portability

- [ ] Extend `outputs/DgpInspector.tsx` to show the actual active source and downstream equations. It must
  not report obsolete coefficients, empirical replay, or an invented imposed causal effect.
- [ ] Give node/canvas/source displays a common active-source interpretation. Reuse source-cloud geometry
  where appropriate without reusing its latent-cause semantics or misleading “REAL ROWS” label.
- [ ] Extend existing autosave/project export/import (`shared/appState.ts`, `share/exportDocument.ts`)
  so active parameters and required carried data survive a fresh browser profile without IndexedDB history.
- [ ] Verify source changes, refitting, switching to observed rows, downstream edits and undo/redo.

Deliverable: every surface agrees, and reopening a portable project reproduces its generation behavior.

### 5. Acceptance and release checkpoint

- [ ] Old Faithful: import 272 rows, fit a two-dimensional two-Gaussian mixture, inspect fitted contours and
  generated samples, activate, add an ordinary downstream SEM variable, save, reopen, and reproduce.
- [ ] Numerical evidence checks the joint model, not only separate marginal histograms or labels.
- [ ] Existing SEM examples still support editing, simulation, causal analysis and interventions. Compare
  representative old examples and saved projects; explain any seeded numerical changes.
- [ ] Verify malformed input/fitting errors, activation feedback, reload, fresh-profile project import,
  and a narrow viewport in the browser. Run focused tests, full suite, typecheck and build.
- [ ] Review in the integration checkout, then make an explicit decision about promotion to canary/main.

## Known baseline and local operation

The checkpoint contains replacement-fit activation, activation feedback, fitted canvas coefficients, and
regression coverage for activation/refitting/reload. The old SEM/DGP inspector still describes obsolete
equation/replay state for statistical factors; correcting that is part of this plan, not completed work.

On 2026-09-27, the production build/typecheck and four modeling browser tests passed. The checkpoint's two
focused core/display test files also passed (10 tests). Earlier full-suite validation had 758 passing tests
and a timeout in an existing numerical test; that file passed all 11 tests on an isolated rerun.

Local preview: `http://localhost:4173/workbench`, user service `nudagitty-local-preview.service`, serving
`apps/web/dist` from `/home/joe/skunks/nudagitty-model-integration`. The service is transient and may need
recreating after reboot. Build in this checkout to update it. Do not build the non-main production-designated
checkout at `/home/joe/skunks/nudagitty` as part of this work.
