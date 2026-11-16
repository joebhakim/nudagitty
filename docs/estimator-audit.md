# Estimator ownership and numerical audit

The analyst's displayed models must supply the predictions consumed by estimators.
Estimator code must not invent an additional regression, binning scheme, penalty,
probability floor, weight cap, or target population to return a convenient number.

## Explicit strata and honest plots (2026-11-16)

The shared comparison now carries the selected variable representations all the way to
stratification and legacy empirical propensity tables. **Native** means exact values,
including categorical levels; **Bins** uses precisely the stored cutpoints, with boundary
values entering the upper bin. No splits means one stratum. The former adaptive quantile
binning is removed. **Use quartiles** is an explicit action that proposes observed-value
splits; the resulting numbers are visible, editable and saved. Neither changing strata nor
using this action rewrites a canvas outcome/treatment model. Legacy results that depended
on implicit coarsening can now be unavailable until the user explicitly chooses bins.

The numerical regression fixture has 80 equally weighted rows, L = 0…79. Treatment is
1 for L % 4 != 0 below 40, and L % 4 == 0 at or above 40; Y = L + 5A. There is no smoothing,
clipping or exclusion. Native gives 80 unsupported strata. One bin gives arm means
34.5 / 49.5 and contrast −15; cutpoint 40 gives population-standardized means 44 / 39
and contrast +5. These are direct arithmetic targets. In the browser, the quartile action
stores [20, 40, 59], giving 44.25 / 38.91685267857143 and contrast 5.333147321428571,
also independently calculated. Cutpoint edits and reload preserve those results.

Adjusted and oracle arm plots retain their point estimates and per-unit clouds, but no
longer manufacture confidence bars from prediction dispersion, observed-arm SD or Wilson
intervals applied to adjusted means. They state that intervals are not implemented. Ordinary
observed-arm summaries retain their existing descriptive intervals. This is not an implementation
of causal-effect confidence intervals; those need estimator-specific inference.

## Implemented (2026-11-09)

| Path | Finding | Resolution |
|---|---|---|
| Binary AIPW | Fits its own outcome model, builds a joint-bin propensity table, floors probabilities at .02 | Shared model inputs; unclipped augmentation; explicit legacy table source |
| IPW / survival weighting | Denominator floor and weight cap 50 | Raw weights and support checks. Baseline weighted survival only; censoring/sequential curves unavailable pending risk-set weights. No oracle substitution or unvalidated weighted Greenwood bands |
| Cross-sectional IPW | Separate logistic model with .03/.97 clipping | Shared unpenalized GLM, remove clipping |
| Outcome GLMs | Hidden ridge, predictor clamps, last iterate accepted | Unpenalized likelihood with convergence/separation refusal |
| Matching | Equal ATT/ATC average, fabricated comparison arm, arbitrary ties | Population-weighted matched potential-outcome means; replacement and ties explicit |
| Additive g-estimation | Ignores sampling weights; fabricates arm means | Weighted moment equation; report the effect without invented means |
| Stratification | Drops unsupported cells then renormalizes | Refuse the full-population estimate when any positive-weight stratum lacks support |
| Continuous weighting / “AIPW” | Hidden Gaussian propensity, p99 cap, crude/OR fallback, weighted residual regression advertised as DR | Both slots explicitly unavailable until validated density-model weighting / continuous DR implementations exist |
| Multistep AIPW / outcome regression | Pooled final-outcome regression standing in for sequential models | Explicitly unavailable for treatment-confounder feedback rather than claim sequential identification |
| Legacy fitting | Duplicate learners and unused outcome-regression helpers | Consolidate callers on the declared outcome specification and remove unused implementations |

The first shared-model causal path is a single binary treatment, observed baseline
covariates and observed outcome. The analysis references the canvas treatment and
outcome factors. Edits invalidate their affected estimates; fitting or fixing values
supplies them again. Existing saved analyses retain an explicitly labeled legacy
model source until the user switches to canvas models. Unsupported model shapes are
not silently translated into simpler ones.

The [quadratic severity/treatment/outcome example](doubly-robust-workshop.md) exercises all four correct/wrong
nuisance-model combinations, using the same observations and independently reproduced
unpenalized calculations. Clipping and smoothing are off; no result is repaired by
changing its estimand or learner.

## Ownership and limits

`longitudinal/estimation/models.ts` resolves legacy specifications once. `canvasModels.ts`
reads fixed values or compatible active fits from the authored factors, never their
starting values or generator coefficients. Estimators receive those resolved models.
The UI exposes the source, preserves legacy saves, and opens the existing factor
editors for canvas analyses. Independent observed factors get separate bindings in
one fit action, allowing unrelated estimates to survive a model edit. Shared parameters
and latent likelihoods remain joint.

The probability vector is also used for overlap diagnostics; control ESS now uses
ATE inverse probabilities, not ATT odds. Hájek and Horvitz–Thompson normalization are
explicit; stabilization defaults off. Dynamic policies cannot silently acquire a
stabilization numerator that changes their target population. Full-population estimators refuse boundary propensities and unsupported
cells; there is no automatic overlap-population fallback. Matching uses replacement,
all tied donors, sampling weights, and genuine standardized potential means.

Generic and literature logistic fits, outcome GLMs, and legacy equation logistic fits
now share an unpenalized convergent GLM fitter. Paper-specific model specifications
remain separate, declared reference analyses. Their former .01/.99 and .001/.999
probability clamps were also removed. Two-part amount predictions are no longer
silently truncated to zero; the one-class gate refuses a finite logistic MLE.

Continuous GPS/AIPW, multistep OR/AIPW/g-estimation/matching/stratification, and
censoring-adjusted versions of those baseline methods are not implemented. Existing
legacy sequential IPW point estimates remain explicitly based on joint-bin histories;
this audit does not establish a general longitudinal g-formula or survival analysis.
No cross-fitting or AIPW confidence intervals were added.

Distribution-source mixture ridge and positive-SEM Gamma bounds were addressed on
2026-11-16: ridge defaults off and is an explicit persisted setting, and the moment fit
no longer caps shape or floors variance. See [distribution sources](distribution-sources.md).
The overlap badge is a heuristic, not a positivity proof; its follow-up work remains paused.

Validation covers independent NumPy/SciPy coefficients and four OR/IPW/AIPW targets,
IHDP crude/OLS targets, the literature references, support/separation/rank refusals,
matching/g-estimation arithmetic, and browser editing/fitting/persistence. The browser
check also caught and fixed predictive histograms overflowing JavaScript's argument
limit on 250,000 predictive values.
