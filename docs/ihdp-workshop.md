# IHDP: dogfood the existing analysis workflow

**Current canvas workflow, verified 2026-11-16:** [walkthrough and independent audit](audits/2026-11-16/ihdp-canvas.md).
Fresh imports now use explicit fitted canvas treatment/outcome models. All 747 rows,
bulk parent specification, adjustment, OR/IPW/AIPW, invalidation, Undo and reload were
dogfooded. OR agrees with the existing reference; tightly converged logistic MLE gives
HT-IPW 3.6958438004. The small difference from the earlier Berkeley-recipe result is
solver stopping accuracy, quantified in the audit. Historical claims below describe
the earlier interfaces and should be read with that update.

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
| D3 | Compare treated and untreated outcomes | **Verified numerically:** the generic observed comparison uses original paired rows, with explicit sample counts. | IHDP: 608 controls, 139 treated; difference 4.021121012430829 with restored source precision. |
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
4. **Outcome model (D4–D5).** Read **Results → Outcome regression · OLS**;
   all method differences are visible together, with no primary-method selector.
   Expand the row for diagnostics, arm means, its plot and **Outcome model**
   settings, then change one predictor shape or add one effect modifier.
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

### Numerical targets collected and independently checked, 2026-11-06

The Berkeley exercise and DoWhy notebook can share our first replication dataset.
The [Berkeley CSV](https://raw.githubusercontent.com/ds-102/sp23/7d20794faab1e0de57fec01b8ee86a557855c89a/homeworks/hw4/ihdp.csv)
is the same 747 observations as [CEVAE replication 1](https://raw.githubusercontent.com/AMLab-Amsterdam/CEVAE/d64c8ed1474dd03524d2a770ccbbd399a3f830bb/datasets/IHDP/csv/ihdp_npci_1.csv),
with rows reordered, columns renamed and counterfactual/truth columns omitted.
We verified all rows against their covariates: maximum numerical difference after
alignment is 1.78e-15. Berkeley's `feature0`–`feature24` correspond to `x1`–`x25`.
Both have **139 treated and 608 controls**, with observed outcome means
**6.432417812422448** and **2.4112967999916193**, respectively.

| Reference / operation | Target effect | Required analysis |
| --- | ---: | --- |
| DoWhy published crude difference; also computed on Berkeley CSV | 4.021121012430829 | All 747 rows; treated minus control mean. The notebook labels this “ATE”, but it is the unadjusted observed contrast. |
| Benchmark truth, independently computed from CEVAE CSV | 4.016066896118338 | Mean of `mu1 - mu0` across all 747 rows; these are conditional potential-outcome means. |
| DoWhy published outcome regression | 3.9286717508727156 | OLS: `y_factual ~ 1 + treatment + x1 + ... + x25`; no interactions or penalty. |
| Berkeley HW4 prescribed IPW, independently computed here | 3.6956988430232256 | Unpenalized logistic propensity; Horvitz–Thompson normalization, dividing by 747. The exercise does not publish an answer. |
| DoWhy published propensity weighting | 4.028748218389751 | L2 logistic propensity, `C=1`; clip to [0.05, 0.95]; separately normalize each arm by its weight sum. |
| DoWhy published propensity matching | 3.97913882321704 | One nearest neighbour with replacement; ATE = `(139 × ATT + 608 × ATC) / 747`. |
| DoWhy published propensity stratification | 3.4550471588628207 | 50 requested rank-based strata; require >5 observations in each arm. **Only five strata / 75 rows survive**; weight by retained stratum size. |

Sources: [Berkeley Data 102 Spring 2023 HW4, question 1](https://data102.org/sp23/assets/homework/hw4.pdf)
and [DoWhy v0.9.1 IHDP notebook](https://www.pywhy.org/dowhy/v0.9.1/example_notebooks/dowhy_ihdp_data_example.html).
The [independent calculation script](../scripts/generate-ihdp-reference.py) imports
NumPy, statsmodels and scikit-learn, **not nudagitty or DoWhy**. It follows the
inspected reference algorithms and reproduces all five published DoWhy numbers
above (including crude) within 1e-9; this run's largest difference was below 3e-13.
This is stronger evidence than simply copying the notebook's printed output, but
does not establish that our app implements those same procedures.

Run `uv run --python 3.11 scripts/generate-ihdp-reference.py` to regenerate
[the numerical record](ihdp-reference.json). It pins source revisions, verifies
both CSV SHA-256 hashes and records dependency versions, OLS coefficients and SE,
propensity coefficients and diagnostics, weight sums, arm estimates, ATT/ATC and
retained stratum counts. No app build or estimator changes are involved.

Berkeley explicitly requests `LogisticRegression(penalty='none', max_iter=200,
random_state=0)`. The pinned reproduction uses sklearn 1.1.3's `lbfgs`, intercept
and `tol=1e-4`, retaining input numeric coding and scaling. No pseudocounts,
clipping or exclusions are applied. Its estimator is
`mean(A*Y/p - (1-A)*Y/(1-p))`. Changing only the normalization to separate arm
weight sums gives **4.025608041157683**, not 3.6956988430232256. Both values are
computed references, not an official answer key; that distinction also catches
an accidental estimator substitution.

### Other workshop sources: separate targets

The [CausalML walkthrough](https://causalml.readthedocs.io/en/stable/tutorial.html)
publishes these targets for its `fetch_ihdp(replication=0)` **672-row training /
75-row test split**, with seed 42. Training has 123 treated, test has 16;
training truth is **4.012**, not the full-sample 4.0160668961.

| Learner | Published training ATE | Published test PEHE | Published test `ate_error` |
| --- | ---: | ---: | ---: |
| X-learner, XGBoost | 4.16 | 0.883 | +0.164 |
| R-learner, XGBoost | 4.14 | 2.132 | +0.395 |
| Causal random forest | 3.99 | 0.797 | +0.064 |
| DragonNet, JAX | 3.87 | 0.455 | +0.034 |

These are **collected, not reproduced**. They require learners beyond our current
simple estimator path. Pin the data files/split, library versions and learner
settings before treating their displayed precision as a pass criterion. The
tutorial explicitly widens its elastic-net propensity CV grid. Do not compare
these train/test results, or averages over many IHDP replications, with a fit on
all 747 bundled rows.

[Hill's introduction, PDF page 113](https://cduhr.org/wp-content/uploads/2024/03/Hill-Intro-Causal-Inference-March-2024.pdf#page=113)
reports an adjusted IHDP impact of **+6.4, SE 1.2** in its randomized-experiment
discussion. Its earlier example also uses a small hypothetical table. Neither is
a numerical target for the 747-row semi-synthetic `npci_1` data. Keep it as a
teaching reference, not a failed numerical comparison against +4.

### What to replicate in the app first

1. **Done:** preserve/import **full-precision** `npci_1` values.
   **Settings and diagnostics → Number display → Full precision in results**
   shows stored result digits (off by default, remembered in this browser).
   This preference changes presentation only; it cannot restore rounded inputs.
   The previous bundled TypeScript data rounded to four decimals: prior app checks gave
   crude **4.021119794822036** and OLS **3.92867192683196**, differing from the
   references by about 1.22e-6 and 1.76e-7. The browser audit below found **both
   input rounding and hidden ridge regularization**; the earlier claim that the
   OLS discrepancy was only an input difference was incorrect. Only IHDP was
   regenerated, from the pinned CEVAE source with a checked SHA-256. Built-in CSV
   import now preserves numeric precision. Existing saved observations are not
   rewritten; start a new IHDP import to use the corrected data.
2. **Done:** sample counts, observed arm means, crude, truth and unpenalized OLS
   agree with the independent reference; the regression check also compares both
   standardized arm means, with tolerance stricter than 1e-11. Gaussian outcome
   regression no longer applies an implicit penalty. Singular designs return an
   explicit fit refusal instead of regularized coefficients. This does not certify
   other response families, legacy fitting paths, or the other adjustment methods.
3. Expose logistic propensity plus explicit IPW normalization, and reproduce
   Berkeley's unpenalized/full-sample formula. The current comparison uses joint
   covariate-bin frequencies; selecting the same 25 variables is not equivalent.
4. Reproduce DoWhy's explicitly chosen penalty, clipping, matching target and
   propensity strata, checking the intermediate record. Do not adopt those
   settings as hidden app defaults.

For arithmetic and OLS, aim initially for absolute effect differences <=1e-9 on
identical inputs. For logistic fits, match solver/convergence behavior before
setting a tolerance; small coefficient differences can change a nearest-neighbour
or stratum assignment. CausalML's stochastic learners are a later, separate task.

### Browser walkthrough, build `4193f02`

Ran the production build at localhost in isolated Chromium sessions, through the
normal controls: **New → Import data → IHDP**, select `treatment` as exposure and
`y_factual` as outcome, then **Adjust → x1–x25 → Primary method → Outcome
regression**. No causal arrows were authored: this checks the statistical
calculation, not causal identification. `mu0` and `mu1` remained available and
were not selected as predictors.

| Inputs / operation | Browser result | Independent unpenalized reference | Assessment |
| --- | ---: | ---: | --- |
| Bundled data, crude | 4.021119794822038 | 4.021119794822036 on the same rounded rows | Pass |
| Bundled data, adjusted regression | 3.928671926831960 | 3.928671959626590 on the same rounded rows | Fails 1e-9 OLS tolerance |
| Original full-precision CSV, crude | 4.021121012430832 | 4.021121012430829 | Pass |
| Original full-precision CSV, adjusted regression | 3.928671718078204 | 3.928671750872716 | Fails 1e-9 OLS tolerance |

The second session uploaded the pinned CEVAE CSV through the file picker, keeping
the same 29 columns as the built-in and preserving the source number strings.
Thus restoring input precision alone was sufficient for crude, but not OLS.
In that build, [the Gaussian outcome fitter](../packages/core/src/fit/outcomeModel.ts)
passed `ridge: 1e-6` to [the normal-equation solver](../packages/core/src/stats/linalg.ts),
which added it to every diagonal, including the intercept. This changed the
objective; it is not just a convergence tolerance. The independent script now
reproduces that penalized calculation with the editor's predictor scaling and
matches both browser results to approximately 1e-14. The JSON marks these values
as **defect diagnostics**, not desired OLS targets.

Other observed checks:

- Full-precision display starts off (`+4.02`), reveals stored digits when enabled,
  and persists after reload.
- Changing simulation draws from 320 to 10,000 and resampling leaves the bundled
  crude and adjusted readouts **exactly unchanged**. The data window confirms
  **29 variables × 10,000 generated rows**, while analysis still uses 747 observed
  rows. The draw count also persists after reload. No browser page errors occurred
  in the completed built-in walkthrough.
- I selected the 25 adjustment chips individually; each selection recomputes results.
  Clicks took roughly 0.6–3 seconds in this run. This is a usability finding, not
  a general performance benchmark.
- The unavailable simulated oracle still displays arm means in its graph/table;
  the misleading causal terminology also remains. These are already deferred
  audit items, not fixed by the display preference.

### DoWhy source specification audit

The [published IHDP notebook](https://www.pywhy.org/dowhy/v0.9.1/example_notebooks/dowhy_ihdp_data_example.html)
and DoWhy's **v0.9.1 source** give the following specification audit. This is source
inspection; the independent calculations above reproduce its point estimates,
but the notebook does not state its full dependency versions and we have not
rerun the DoWhy package itself.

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
