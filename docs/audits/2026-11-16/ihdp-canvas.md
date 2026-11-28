# IHDP through the canvas models

Browser dogfood on 2026-11-16: estimator behavior at `7f2d712`, with the display
fixes committed as `b23df1c`. Used an isolated production preview and ordinary UI
controls. No estimator code changed. Independent NumPy/SciPy calculations match all
23 numerical comparisons, maximum absolute discrepancy **3.56e-13**. No browser
page exceptions occurred.

## Actual path

1. Import **IHDP**, mark treatment as exposure and y_factual as outcome. Canvas models
   is selected by default. Crude contrast appears; model-based estimators are unavailable.
2. Select y_factual, choose Normal, open **Choose variables…**, select x1–x25 and
   treatment, then **Add selected parents**. This adds the arrows and contributions.
3. Select treatment, choose Bernoulli/logit, batch-add x1–x25. Defaults use linear
   inputs for x1–x6/x14 and indicators for the remaining binary covariates. All 54
   parameters across both factors are estimated, including outcome residual SD.
4. Click **Edit analysis models → Fit treatment, y factual**. Two independent fits
   use the same 747 complete observed rows (139 treated, 608 controls).
5. Select the 25 covariates on the canvas and click **Adjust for all**. The fitted
   models already included those inputs, so this does not change OR/IPW/AIPW. The
   adjustment selection also controls empirical stratification and graph assessment.
6. Change **IPW normalization** from Hájek to Horvitz–Thompson. Only IPW's estimate
   changes; the same fitted propensities are used throughout.
7. Change x1 in treatment to Quadratic. IPW, matching and AIPW become unavailable;
   outcome regression retains its result. Undo restores the fitted treatment model
   and exact previous numbers. Reload preserves both active fits and HT normalization.

mu0 and mu1 remain available; this exercise deliberately excludes them from predictors
and adjustment. This checks statistical calculations and model ownership, not the
validity of causal assumptions about the underlying study.

## Independent numbers

| Quantity | Reference | App |
|---|---:|---:|
| Crude | 4.021121012430829 | 4.021121012430832 |
| Outcome regression | 3.928671750872711 | 3.928671750872710 |
| IPW, Hájek | 4.025611180487038 | 4.025611180487040 |
| IPW, Horvitz–Thompson | 3.695843800382679 | 3.695843800382695 |
| AIPW | 3.962489422049495 | 3.962489422049473 |

Reference: Python 3.15.2, NumPy 2.5.4 OLS and SciPy 1.18.1 root-solving of the
unpenalized logistic score. Both models include intercepts. Input coding is retained,
including x14's 1/2 values. No penalties, pseudocounts, probability clipping, trimming,
sample weights, excluded rows, cross-fitting or train/test split. Gaussian SD uses
SSE/n. HT divides by 747; Hájek divides by each arm's total weight. AIPW augmentation
divides by 747. Individual predictions and fitted coefficients are checked, not only
the final effects. Matching and additive g-estimation are visible but not audited here.

The selected table's canonical SHA-256 is
`d05264821145d51a8228f34d033e62855116636050732d73f8e1071a870f8e23`.

### Why this differs slightly from the earlier Berkeley target

The earlier independently executed Berkeley recipe gave **3.695698843023224**,
using sklearn 1.1.3 L-BFGS with `tol=1e-4`. Re-evaluating its saved coefficients on
these same observations reproduces that number within 2e-15. The app and the tighter
independent logistic solution instead agree at **3.69584380038268**.

| Maximum absolute mean score component | Value |
|---|---:|
| App | 2.38e-16 |
| Independent root solution | 3.78e-15 |
| Earlier Berkeley-recipe coefficients | 2.69e-6 |

The tighter solution improves the unpenalized log likelihood by 3.10e-6. The IPW
gap, 0.00014495736, is explained by solver stopping accuracy, not different data,
regularization, clipping or normalization. Do not change the app's statistical
analysis or loosen its solver merely to reproduce this approximate optimizer output.
The original recipe-specific reference remains valid and is retained separately.

## Support and UI findings

- Empirical standardization refuses: **705 of 715 joint strata lack both arms**.
  Its explanation explicitly says no strata were dropped or renormalized. This is
  not the propensity-score stratification procedure from the DoWhy tutorial.
- Propensities range from .0085205 to .5979782. Treated/control weight sums are
  709.0914 / 747.5484; ESS is **83.4780 / 587.8246**; maximum weights are
  **29.8177 / 2.3526**. The overlap panel correctly identifies the canvas treatment
  model and shows the rounded control ESS 588, minimum propensity .009 and maximum
  control weight 2.4. It still emphasizes only control diagnostics; showing both
  arms is a useful follow-up.
- Full-precision causal numbers stay on one line inside their cells at 1280×800.
  Friedman comparison metrics now show full precision too. The normal rounded
  display remains the default. Severity's saved categorical fit now shows
  `severity · P(mild)` and `severity · P(severe)` without changing its estimates.
- Fresh import, bulk model specification, fitting, adjustment multiselection,
  model invalidation, Undo and reload work. This does not establish automatic
  conversion of arbitrary saved legacy spline/two-part specifications.

## Reproduce

The [export archive](ihdp-browser-export.tar.xz) contains the actual downloaded
workbench and browser captures. [Numerical results](ihdp-numerical-results.json)
include all coefficients, per-row comparison errors, weights and solver diagnostics.

```sh
ihdp_inputs=$(mktemp -d)
tar -xJf docs/audits/2026-11-16/ihdp-browser-export.tar.xz -C "$ihdp_inputs"
uv run --with numpy==2.5.4 --with scipy==1.18.1 python scripts/check-ihdp-canvas-reference.py \
  "$ihdp_inputs/ihdp-canvas.json" --captures "$ihdp_inputs/browser-captures.json"
```

The script imports no nudagitty estimator code. It also accepts a fresh matching
export; `--captures` checks recorded display values, not a new browser run. A failure
exits nonzero. The earlier Berkeley coefficients come from the independently generated
`docs/ihdp-reference.json`, so the numerical stopping comparison remains reproducible.
