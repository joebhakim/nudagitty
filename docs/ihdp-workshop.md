# IHDP: dogfood the existing analysis workflow

Active dogfood starting point, agreed 2026-11-06. Start with **New → Import data →
IHDP**, or the IHDP entry under **Examples → Datasets**. Keep the existing behavior
as the baseline while the practitioner tries the steps and reports confusing
controls or inconsistent results.

The capability audit below is based on source inspection at `71178a1`. It is a
list of claims to test, **not a record of completed end-to-end verification**.
The [active backlog](../ROLLING_TODOS.md) owns implementation priorities; this
document holds the exercise, capability claims and dogfood findings.

## Data and agreed scope

The bundled dataset is IHDP `npci-1` via CEVAE: 747 rows, 25 baseline covariates
(`x1`–`x25`), `treatment`, `y_factual`, `mu0` and `mu1`. It combines real covariates
with simulated outcomes. The original IHDP was randomized; the commonly used
benchmark introduces selection bias and generates new outcomes.

`mu0` and `mu1` are the simulator's conditional expected outcomes without and
with treatment. Their difference gives the benchmark conditional mean treatment
effect for each row; its sample average is approximately 4.0161 in this replication.
They are not two observed outcomes for the same child. The raw observed group
difference is also about 4.02 here, so recovering the average alone is a weak test
of whether a model describes effect heterogeneity well.

**Product decision:** keep `mu0` and `mu1` as ordinary, selectable columns/nodes.
Do not remove, hide, disable, or automatically exclude them from predictors or
adjustment choices. Practitioners choose how to use the columns. Descriptive copy
can explain their meaning; no special restriction or approval flow is wanted.

Suggested dataset-description blurb:

> Real baseline covariates with simulated outcomes. `treatment` records assignment
> and `y_factual` is the outcome under that assignment. `mu0` and `mu1` are the
> simulator's expected outcomes without and with treatment, provided for comparing
> estimates with the benchmark answer.

For the teaching exercise, use `treatment` as exposure, `y_factual` as outcome,
and the baseline covariates as candidate controls. Use `mu0`/`mu1` for reference
when evaluating estimates. This is the exercise's analysis choice, not an app rule.

## Capability claims to try

**Available** means a calculation and interface were found in the existing code.
It does not establish that the route is discoverable or that results agree across
panels. **Partial** means useful pieces exist but the full exercise does not.
Size estimates for additions are provisional; this table is not an instruction to
implement every item or to match every feature of the other tools.

| ID | What the learner does | Source-inspection claim | What to verify / possible next step |
| --- | --- | --- | --- |
| D1 | Import IHDP; distinguish treatment, outcome, covariates and benchmark columns | **Available:** built-in import. All columns remain ordinary variables. | Can the practitioner understand the columns and set the question without hidden setup? Add descriptive copy if needed; no restrictions on `mu0`/`mu1`. |
| D2 | Draw assumptions and identify an adjustment set | **Available:** causal arrows, biasing paths, adjustment-set analysis and bad-control warnings. | Does the proposed graph produce intelligible identification feedback? Does selecting many controls require excessive work? Bulk selection may be a small improvement. |
| D3 | Compare treated and untreated outcomes | **Verified numerically:** the generic observed comparison uses original paired rows, with explicit sample counts. | IHDP: 608 controls, 139 treated; difference 4.0211198. Recheck discoverability and agreement in the live interface. |
| D4 | Adjust using outcome regression | **Available in causal analysis:** fit the outcome, predict under both treatment settings and average. | Find the controls, record the estimating model, and compare with the canvas model. Those currently have separate specifications. |
| D5 | Try nonlinear predictors and treatment interactions | **Available in the analysis outcome editor:** linear/quadratic/spline terms and effect modifiers. The node editor offers a different subset. | Do changes affect the expected result? Can the practitioner tell which model changed? Consistent specification/editor reuse is consolidation work. |
| D6 | Estimate propensity scores and apply IPW | **Implemented, inconsistent paths:** logistic propensities in one path; joint covariate bins in the main methods comparison. | Identify the propensity model and clipping policy behind each number. Sharing one explicit fit across estimators and diagnostics is small-to-medium integration work. |
| D7 | Inspect overlap and extreme weights | **Available:** propensity histograms, effective sample size, maximum weight and common-support summary. | Do they describe the selected estimator? The overlap panel uses binned propensities and control odds weights, which need not match the chosen ATE weights. |
| D8 | Check covariate balance before/after weighting | **Partial:** means and standardized-difference calculations exist; the audit found no generic display consuming them. | A compact balance plot/table is a small addition once it uses the selected estimator's actual weights. |
| D9 | Compare matching and stratification | **Implemented with limits:** joint covariate stratification and simple nearest-neighbour propensity matching. | Joint covariate strata are not propensity-score strata. Matching currently averages ATT and ATC equally: review the target estimand before treating it as a general ATE estimate. |
| D10 | Compare doubly robust estimation | **AIPW exists:** an outcome fit plus the binned propensity calculation. | Check consistency of samples and nuisance models with D4/D6. Cross-fitting and stronger inference are larger additions. |
| D11 | Ask who benefits | **Partial:** treatment interactions represent varying effects, but output mainly summarizes arm means. | Can the practitioner inspect variation rather than only an average? Paired per-row predictions and a modifier plot are a small-to-medium addition. |
| D12 | Score estimates against known IHDP effects | **Partial:** reference columns exist; no complete ATE-error/PEHE view. | Average-effect error is a small addition. Per-row effect error needs stable row identities and paired predictions. Preserve practitioner freedom to use reference columns. |
| D13 | Run placebo, random-covariate and subsample checks | **No general workflow found.** | A seeded treatment-permutation/subsample runner is a modest addition after estimation can run on an explicit sample without mutating the working document. These checks do not prove identification. |
| D14 | Compare held-out performance and uncertainty | **Partial:** parameter SEs/posterior machinery exist; no unified held-out causal evaluation or effect-interval workflow. | Train/test handling and estimator-specific uncertainty are medium work. Arm-plot intervals are not automatically confidence intervals for the estimated treatment effect. |
| D15 | Compare causal forests, X/R-learners and DragonNet across replications | **No general workflow implemented.** | Substantial work; reasonable to leave outside scope. Regression, interactions, weighting and AIPW already support the central teaching questions. |

## First walk

These are intended operations, not guaranteed click-by-click instructions. Record
the actual path, including controls that cannot be found or actions that are blocked.

1. **Import (D1).** Inspect the table and variable plots. Identify the columns and
   select `treatment → y_factual` as the analysis question. Record the displayed
   sample size and the default graph/model state.
2. **Crude comparison (D3).** Find the group means and their difference. Record
   whether the result uses original observations, replayed rows or generated values.
3. **Assumptions and adjustment (D2).** Propose the adjustment graph: baseline
   covariates influence treatment and outcome; treatment influences outcome.
   `X` below denotes the covariates collectively, not a new latent variable.

   ```text
          X
         / \
        v   v
        T → Y
   ```

   Select the controls and inspect identification feedback. Omitting controls
   for a simpler first pass changes the working assumptions; record that choice.
4. **Outcome model (D4–D5).** Find outcome regression, fit/inspect the adjusted
   comparison, then change one predictor shape or add one effect modifier.
   Compare what is editable on the canvas with the analysis outcome-model editor.
   Do not assume a node fit automatically becomes the causal estimator's fit.
5. **Weighting and diagnostics (D6–D10).** Try IPW, overlap, matching,
   stratification and AIPW. Use the same controls and target quantity. Record
   missing diagnostics, dropped strata, clipping and differences in samples/models.
   Different estimators need not agree; unexplained differences in what they use
   are the issue to investigate.
6. **Heterogeneity and evaluation (D11–D12).** Try to inspect per-row or subgroup
   effects and compare them with `mu1 - mu0`. Record where the existing interface
   stops. A correct-looking average does not establish correct varying effects.
7. **Return paths.** Undo one model edit, switch node/edge selection, refit, change
   the simulation seed and reload a saved checkpoint. Check whether identical
   intended analysis states recover the same results and retain attached data.

Start with the claimed available operations. D13–D15 are scope markers rather
than prerequisites for beginning the dogfood.

## Integration questions exposed by the audit

- **Which rows?** The likelihood fitter reads attached observations. The generic
  results panel now also uses original rows when the selected exposure/outcome have
  attachments in the same table: crude summaries, estimator comparison and overlap
  share that sample. Data-free and mixed generated questions retain simulation.
  Separate tables are not paired by row position; selections require observed columns.
  Estimator specifications and inference limitations below still need dogfooding.
- **Which model?** Canvas probability factors and the causal panel's outcome
  specification are separate. Their fitting, predictions and reported results
  must be distinguishable before deciding how to connect them.
- **Which weights?** Logistic and binned propensity paths coexist. Diagnostics,
  balance and estimates need to identify and consistently use the intended fit,
  target population and clipping policy.

Provisional priorities after practitioner feedback: continue verifying observed-row
analysis; consistent propensity/weighting/diagnostics; then paired effect evaluation. These
are hypotheses about useful next work, not pre-approved fixes to implement before
the walk. Further node/edge editor consistency work is parked for now.

## External-reference replication

Agreed direction, 2026-11-06: use a small set of independently reproduced tutorial
and book results to detect hidden analysis choices. Matching a method name or a
rounded final effect is insufficient. For each reference, record the dataset hash,
full precision and row order; software versions; outcome and treatment models;
target population; coding/scaling; penalties, pseudocounts, clipping and exclusions;
matching/tie rules; and weight normalization. Compare intermediate fitted values,
retained rows, weights and arm means as well as the final effect. Expected values
must come from an independent reference run, not our own output snapshots.

The [published IHDP notebook](https://www.pywhy.org/dowhy/v0.9.1/example_notebooks/dowhy_ihdp_data_example.html)
and DoWhy's **v0.9.1 source** give the following specification audit. This is source
inspection, not a claim that the stored notebook outputs have been rerun under a
pinned environment; the notebook does not state its full dependency versions.

| Component | What the reference implementation does |
| --- | --- |
| Outcome regression | Calls statsmodels `OLS(...).fit()`; no propensity pseudocounts or outcome penalty. [Source](https://raw.githubusercontent.com/py-why/dowhy/v0.9.1/dowhy/causal_estimators/linear_regression_estimator.py) |
| Propensity fitting | Calls scikit-learn `LogisticRegression()` on covariates, not a joint-cell frequency table. No added pseudocounts; it inherits L2 regularization with `C=1`. [DoWhy source](https://raw.githubusercontent.com/py-why/dowhy/v0.9.1/dowhy/causal_estimators/propensity_score_estimator.py), [historical sklearn defaults](https://scikit-learn.org/1.1/modules/generated/sklearn.linear_model.LogisticRegression.html) |
| Weighting | Clips propensities to [0.05, 0.95] by default. The inspected code subtracts arm means normalized by each arm's sum of weights. [Source](https://raw.githubusercontent.com/py-why/dowhy/v0.9.1/dowhy/causal_estimators/propensity_score_weighting_estimator.py) |
| Stratification | The notebook explicitly requests 50 propensity-score strata and `clipping_threshold=5`. The inspected implementation retains a stratum only when **both arm counts exceed 5**, then averages over retained rows. These are propensity-score strata, not bins of all 25 covariates. [Source](https://raw.githubusercontent.com/py-why/dowhy/v0.9.1/dowhy/causal_estimators/propensity_score_stratification_estimator.py) |
| Matching | One nearest neighbour in propensity score, with reuse of matches; ATE weights ATT and ATC by the actual treated/control sample sizes, not 50/50. [Source](https://raw.githubusercontent.com/py-why/dowhy/v0.9.1/dowhy/causal_estimators/propensity_score_matching_estimator.py) |

Reproduce these choices explicitly when testing this reference. They do not change
the app's agreed unsmoothed/unpenalized defaults. Audit other tutorial/book examples
individually rather than assuming they share either set of defaults. The bundled
IHDP values are rounded to four decimals, which must be distinguished from the
original full-precision input when choosing numerical tolerances.

## Findings

Append practitioner observations and distinguish focused numerical checks from
live-interface verification.

| Date / build | Step | Actual action and controls | Result / sample / model | Confusion or inconsistency | Follow-up |
| --- | --- | --- | --- | --- | --- |
| 2026-11-06 / baseline `71178a1` | D3 | Import IHDP; treatment versus y_factual; no authored arrows | Crude +2.03; simulated do benchmark +0.00 | Crude used 320 replays selecting only eight distinct rows because the imported row selector retained a Normal response. Outcome replay made do() identically zero. | Fixed: original-row analysis gives +4.0211198 (608/139); replay benchmark is unavailable; empirical generation uses uniform row selection. Existing untouched imported row selectors are repaired on load. Focused numerical and saved-document checks pass; practitioner should verify the updated interface. |
| 2026-11-06 / baseline `ad2f9ec` | D2 | Multi-select imported IHDP variables | Modifier-click worked; Shift-drag panned; Ctrl-drag selected then immediately cleared | Release click reached the pane-clear handler; box hit-testing used node-plus-histogram centers. | Fixed Shift/Ctrl/Cmd-drag, suppressed the release click, and hit-tested visible node bodies. Focused browser regression verifies selection, reverse drag, modifier toggling, wiring both selected nodes to a target, and ordinary panning. |
| 2026-11-06 / baseline `bcb910d` | D2–D4 | Connect x1–x25 to treatment and outcome; treatment to outcome; adjust for x1–x25 | Reported one open path despite adjustment; crude +4.02112 and regression +3.92867 | The internal row-selector links produced `treatment ← Data_rows → y_factual`, a false latent confounder. | Fixed: causal projection excludes empirical row-selector links, including stale assertions in saved imports. New imports no longer assert them. Focused regression verifies 0 adjusted / 25 unadjusted paths, unchanged observations and estimates, and continued detection of an actual latent common cause. Terminology and estimator/support changes remain deferred in the active backlog. |

## References and implementation anchors

- [Berkeley Data 102 exercise](https://data102.org/sp23/assets/homework/hw4.pdf):
  logistic propensity fitting, IPW and comparison with crude means.
- [DoWhy IHDP notebook](https://www.pywhy.org/dowhy/v0.9.1/example_notebooks/dowhy_ihdp_data_example.html):
  model, identify, estimate using multiple methods, then run robustness checks.
- [CausalML walkthrough](https://causalml.readthedocs.io/en/stable/tutorial.html):
  overlap, heterogeneous-effect estimation, truth-based evaluation and validation.
- [Jennifer Hill's introduction](https://cduhr.org/wp-content/uploads/2024/03/Hill-Intro-Causal-Inference-March-2024.pdf):
  potential outcomes, randomization, balance and regression adjustment.
- [Bundled data](../packages/core/src/data/ihdp.ts) and
  [dataset construction](../packages/core/src/data/build_datasets.py).
- [Causal method comparison](../packages/core/src/longitudinal/estimation/index.ts),
  [cohort construction](../packages/core/src/longitudinal/extract.ts),
  [binned propensity implementation](../packages/core/src/longitudinal/internal.ts)
  and [logistic propensity implementation](../packages/core/src/fit/propensity.ts).
- [Analysis outcome editor](../apps/web/src/workbench/results/question/OutcomeModelEditor.tsx),
  [overlap display](../apps/web/src/workbench/results/diagnostics/OverlapInspector.tsx)
  and [balance calculations](../apps/web/src/workbench/results/adjustment/ipw.ts).
