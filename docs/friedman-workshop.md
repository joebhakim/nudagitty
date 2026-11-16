# Friedman #1: generator and analyst

The built-in example uses the function in [scikit-learn's make_friedman1 documentation](https://scikit-learn.org/stable/modules/generated/sklearn.datasets.make_friedman1.html), originating in Friedman's 1991 MARS paper:

`Y = 10 sin(π X1 X2) + 20(X3 − 0.5)² + 10 X4 + 5 X5 + ε`.

The six inputs are independent Uniform(0,1); ε is independent Normal(0,1).
X6 is irrelevant. We explicitly interpret this synthetic construction as a structural
model for the workshop; the regression benchmark itself establishes no real-world causal claim.

The sample has 500 paired rows, seed 1991, using the core probabilistic PRNG (Mulberry32
with Box–Muller Normal draws). This is not NumPy's/scikit-learn's random stream. All
values are retained at JavaScript double precision. Editing a specification never
changes the observations. Only **Generate observations** creates and selects a new recorded table; earlier tables remain available.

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

1. Examples → Friedman #1 — generator vs analyst. Select Y and fit the blue analyst model.
2. Add X5 → Y; remove X6 → Y. Refit and compare error.
3. Change X3 to Square and center it at 0.5. Refit.
4. Add the joint sin(π × product) contribution for X1 and X2 at Y's input junction.
   Remove their separate additive contributions, retaining their dependency arrows. Refit.
5. Compare coefficients, conditional means and residual SD with the amber generator.
   The node plots show distributions, not scatterplots or histograms of fitted draws.
6. Edit an amber parameter. The rows and blue fit must remain unchanged; the sample
   provenance should now say it came from an earlier generator specification.
7. To generate another paired sample, select **X1–X6 and Y** in Generator, expand
   **Generate observations**, choose rows and seed, then generate. Return to Analyst,
   select Y and refit. Generating only Y leaves its observed inputs attached to the
   previous table, so the fit correctly refuses to pair unrelated rows. Earlier tables
   remain selectable under **Data and histogram**.

The [2026-11-16 browser and numerical audit](audits/2026-11-16/README.md) records every
stage and an explicit 37-row regeneration, including the table-pairing blocker.

The one-click **Copy generator form** is a teaching shortcut for step 2–4. It copies
topology and functions; coefficients become unknown, not copied truth values.

## Interface and current boundaries

Amber denotes the supplied generator and blue denotes the analyst specification throughout
arrows, compact parameter labels, input junctions, editors, density curves and results.
Neutral histograms always represent the attached observations. Selecting an arrow, node,
or junction opens the same target model editor. The junction separates the sum/joint
contributions, transform of that combined predictor, and response distribution/dispersion.
Only the selected target expands its two model pipelines; other junctions stay small.

Existing models with a probability factor for every variable can enter this view through **Data-generating process →
Compare with a separate generator**. This explicitly copies the specification; it does
not declare an estimated model to be known truth. Native snapshots and autosave retain
both specifications. Undo restores the model, sample, and active fit together.

Comparison sample generation currently supports directed probability factors with supplied
parameters. Copula/replay sources, intervention/selection scenarios and posterior-draw
comparisons are refused explicitly. Conditional-mean comparison requires paired observed
inputs; integrating over latent inputs is not implemented. Causal intervention comparisons
are also not connected to this view yet. Existing single-specification causal workflows
remain available. Uniform roots have editable fixed bounds; bound estimation is not exposed
in the compact editor.

Replacing attached input/output data invalidates the affected joint fit, not unrelated fits.
Editing the generator changes its curve and prediction comparison but preserves the recorded
rows and analyst fit. An earlier-generator label records that distinction. Regeneration is
an explicit action, with its row count and seed shown next to the button.

A dependency arrow without a separate or joint contribution is unspecified. Fitting or
generating such a comparison model is refused until the contribution is specified or the
arrow removed; deleting a contribution does not silently fix its coefficient at zero.
