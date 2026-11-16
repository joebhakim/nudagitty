# Doubly robust — two displayed models

Open **New → Doubly robust — two models**. The three observed variables are severity
S, treatment A, and outcome Y. Amber is the supplied generator; blue is the analyst's
model. The 5,000 observations (seed 782) are fixed until explicitly regenerated.

Generator:

- S ~ Uniform(0,1).
- A ~ Bernoulli(sigmoid(−2 + 4S²)).
- Y ~ Normal(5 + 8S² − 2A, 1).
- ATE = −2. True treatment probabilities range from approximately .119 to .881.

Select treatment and outcome together on the canvas, then click **Fit treatment,
outcome** in the left editor (MLE). This fits the blue Bernoulli/logit treatment and Normal outcome factors. It does
not fit the generator or change observed rows. There are no private nuisance models
inside OR, IPW, or AIPW. Unfitted terms and invalidated fits give unavailable results.

Start with both severity contributions Linear. Open the treatment model and change
severity's contribution to Quadratic (S + S²). Refit. Change the outcome's severity
contribution to Quadratic and refit. Finally restore the treatment contribution to
Linear and refit. Keep the outcome response family Normal and the treatment response
Bernoulli/logit throughout. No topology change is needed.

Separate observed factors are fitted in one action but stored independently. Editing
the treatment model removes IPW/AIPW until refit while preserving outcome regression;
editing the outcome removes OR/AIPW while preserving IPW. Shared-parameter or latent
likelihoods remain joint. Fixed parameters are also valid inputs, without fitting.

## Independent numerical targets

NumPy 2.5.4 `linalg.lstsq` for OLS; SciPy 1.18.1 `optimize.root` on the unpenalized
logistic score, with its analytic Jacobian. Both models include an intercept;
Quadratic means both S and S². No regularization, clipping, smoothing, trimming,
exclusions, weighting, sample splitting or cross-fitting. IPW uses unstabilized
Horvitz–Thompson arm totals divided by n. AIPW uses the same individual probabilities
and outcome predictions, with augmentation also divided by n. The generator mean
contrast averages its exact conditional means at the same baseline observations.

| Treatment S contribution | Outcome S contribution | OR | IPW (HT) | AIPW |
|---|---|---:|---:|---:|
| Linear | Linear | −1.6453643420344402 | −1.3154602702098221 | −1.752890996754862 |
| Linear | Quadratic | −1.9358606454964629 | −1.3154602702098221 | −1.9836870900244628 |
| Quadratic | Linear | −1.6453643420344402 | −1.9592861064825153 | −1.9537521920213636 |
| Quadratic | Quadratic | −1.9358606454964629 | −1.9592861064825153 | −1.9538102978671463 |

Treatment coefficients (intercept, S, optional S²):

- Linear: (−2.932058324014907, 4.324133038020697).
- Quadratic: (−1.853519705700565, −1.1175457300786276, 5.194282879991087).

Outcome coefficients (intercept, S, optional S², A):

- Linear: (3.697694990976211, 7.732839881412142, −1.6453643420344397); MLE SD 1.1460176888916267.
- Quadratic: (4.979370797780247, .23667436316505475, 7.725731475298812, −1.935860645496463); MLE SD .9990569643829799.

Export the document using Download, then reproduce independently:

```sh
uv run --with numpy==2.5.4 --with scipy==1.18.1 python scripts/check-doubly-robust-reference.py exported-document.json
```

The app agrees within 1e-8. Finite samples need not give exactly −2 even when both
models are correct. Double robustness is a consistency result under its causal,
positivity and regularity assumptions, not a promise of an unbiased finite-sample
answer. These low-dimensional fits do not implement cross-fitting or AIPW confidence
intervals. Changing IPW normalization to Hájek changes that column's numerical target
and is explicitly labeled; it does not change AIPW's standard augmentation formula.

The [2026-11-16 browser and numerical audit](audits/2026-11-16/README.md) reproduces all
four combinations, checks selective fit invalidation, and retains the actual exports.
