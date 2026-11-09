# Friedman #1: generator and analyst

The built-in example uses the function in [scikit-learn's make_friedman1 documentation](https://scikit-learn.org/stable/modules/generated/sklearn.datasets.make_friedman1.html), originating in Friedman's 1991 MARS paper:

`Y = 10 sin(π X1 X2) + 20(X3 − 0.5)² + 10 X4 + 5 X5 + ε`.

The six inputs are independent Uniform(0,1); ε is independent Normal(0,1).
X6 is irrelevant. We explicitly interpret this synthetic construction as a structural
model for the workshop; the regression benchmark itself establishes no real-world causal claim.

The sample has 500 paired rows, seed 1991, using the core probabilistic PRNG (Mulberry32
with Box–Muller Normal draws). This is not NumPy's/scikit-learn's random stream. All
values are retained at JavaScript double precision. Editing a specification never
changes the observations. Only **Generate observations** replaces this sample.

## Numerical references

Independently computed using NumPy 2.5.4 `numpy.linalg.lstsq(..., rcond=None)` on the
exported full-precision rows. Intercept included, no weights, regularization, smoothing,
clipping, exclusions or train/test split. RMSE is in-sample; Gaussian MLE SD uses SSE/n,
not the unbiased residual estimate SSE/(n−p).

| Model | Intercept | Other coefficients, in order | RMSE | R² |
|---|---:|---|---:|---:|
| Initial: X1, X2, X3, X4, X6 | 3.9924767584218706 | 5.782512790010054, 6.259991427515028, −0.9893371676339546, 9.717831609149481, −0.2999310520053555 | 3.108547996884021 | 0.5737731441021652 |
| Correct functions: sin(π X1 X2), (X3−0.5)², X4, X5 | −0.16940357020464544 | 10.010874357571698, 20.136686625420225, 10.182931730021455, 5.0672829371641175 | 0.9806603642088217 | 0.9575807582818912 |

The functions are nonlinear in the inputs but linear in the coefficients. Gaussian
MLE can therefore use exact unpenalized least squares. Rank deficiency is a refusal,
not a reason to add a ridge penalty. Other likelihoods retain the existing MLE/MAP/sampling paths.

## State and ownership

`ModelDocument.referenceDgp` optionally retains an explicitly supplied generator using
the existing graph, DgpIntent, scenario and materialization types. The main document
is the analyst's working model. Variables and attached observations are shared; arrows,
response models, contributions and parameters are independent. Without a supplied
generator the app does not invent truth for imported observational data.

The canvas shows the union of the specifications. A shared arrow means shared topology,
not equal mechanisms or coefficients. Joint contributions belong to the target and
can use several parents without duplicating their numerical contribution on each arrow.
Removing a dependency arrow removes joint contributions requiring that parent.

## Dogfood

1. New → Examples → Friedman #1. Select Y and fit the blue analyst model.
2. Add X5 → Y; remove X6 → Y. Refit and compare error.
3. Change X3 to Square and center it at 0.5. Refit.
4. Add the joint sin(π × product) contribution for X1 and X2 at Y's input junction.
   Remove their separate additive contributions, retaining their dependency arrows. Refit.
5. Compare coefficients, conditional means and residual SD with the amber generator.
   The node plots show distributions, not scatterplots or histograms of fitted draws.
6. Edit an amber parameter. The rows and blue fit must remain unchanged; the sample
   provenance should now say it came from an earlier generator specification.
7. Undo/redo; save/reload; generate another explicit sample and refit.

The one-click **Copy generator form** is a teaching shortcut for step 2–4. It copies
topology and functions; coefficients become unknown, not copied truth values.
