# Two thermometers: observations, analyst model, and generator

Updated 2026-11-15. All three starting points use the same primary node/edge editor.
The larger [cars example](synthetic-cars-workshop.md) remains deferred.

## Start with the imported columns

1. **New → Import data → Two thermometers — paired readings.** There are 160 fictional
   simultaneous A/B measurements in °C, with no probability laws or causal question assigned.
2. In **Explore observations** on the right, choose X = A and Y = B. The adaptive plot uses
   all finite pairs from that recorded table. Pearson r is about 0.76; mean B − A is about
   −0.01 °C. Swap the axes without changing any causal roles or adjustment settings.
   Correlation describes association; a small mean difference alone does not establish agreement.
3. Select A. **Data** identifies the table, column and row count. Choose **Normal** in the
   Distribution control. The complete equation stays visible; unknown parameters display `?`.
   Numerical guesses live under **Settings → Optimizer initial values**. Fixed calibration and
   priors remain under **Settings → Parameter constraints and priors**.
4. **Fit thermometer A** estimates its marginal and applies the fit immediately. There is no
   intermediate modal or activation step. Rows and B's model remain unchanged.
5. Alternatively, draw **A → B**, or select B and click **Add parent → thermometer A +**.
   The arrow specifies a visible Normal conditional model for these continuous readings, with an
   unfitted linear contribution. Select B or the arrow to edit that same equation, then
   **Fit thermometer B**. Observed A is an input; no fitted A marginal is required.

Each argument has compact contribution rows. **μ · Mean** edits the mean; **σ · SD** edits the
SD. Click **×** beside **α** to remove the additive intercept from the equation and fit;
**+ α** restores it with its previous parameter settings. This explicitly assumes no offset;
switching to a marginal model keeps that choice. To model varying noise, select SD, add a parent and explicitly choose **exp(Sum)** to keep
the SD positive. A parent can contribute to both arguments through one arrow. Removing its SD
contribution preserves its mean contribution. The **⋯** control reveals optional input centering.
With B's editor open, **Connect → A → σ · SD** also adds A directly to SD.
**Choose variables…** adds several parents at once; declared categorical inputs use indicators,
with their first level as reference. Long models show six rows initially and offer **Show all**;
the complete equation always includes every active contribution.

Selection is the operation's scope. Multiselect shows the same cards for each variable;
selecting several independent models fits each using its own available rows. Selection alone
never deletes a dependency or adds another variable to the fit.

Node plots retain observed histograms and supported model densities/probabilities. They do not
turn posterior predictions or inferred latent values into recorded observations. Imported rows
remain paired by table identity and row order, never by coincidentally equal table lengths.

## Add the latent explanation

```text
             V / room temperature (analyst, unobserved)
                         /      \
                   A              B
                    grey paired observations
```

1. From the imported data, add V, mark **Variable → Latent variable**, and connect V to A and B.
   V starts unassigned: no assumed Normal law, generated column, or inferred temperature.
   Or open **Examples → Two thermometers — latent model workshop** for this same checkpoint.
2. Choose **Normal** for each of T, A, and B through their ordinary editors. Configure this
   candidate explicitly in **Settings → Parameter constraints and priors**: A and B intercepts
   **Fixed = 0**; their T contributions **Fixed = 1**.
   Leave T's mean and SD, and A/B residual SDs, at **Estimate**. These calibration choices and
   independent Normal residuals are substantive assumptions, not consequences of the arrows.
3. Select **T, A, and B** on the canvas. **Fit room temperature, thermometer A, thermometer B** jointly estimates the four free
   parameters from the paired readings, integrating out T. Results appear on the right;
   **Inferred values** contains the per-occasion estimates. T's observations remain empty.
4. Select only A without changing anything: the joint model and fit remain intact. A's Fit is
   unavailable while it requires unselected latent parameters. Choose **Use marginal model**
   to fit A alone without removing the arrow. The equation now shows a mean and SD; parent
   contributions are retained but omitted from the equation and labelled **not used**
   on the canvas. In parameter constraints, change the mean from **Fixed = 0** to
   **Estimate** if it was fixed for calibration. Fit A. The old joint fit is retired together;
   B and T retain their specifications. **Use parents** restores the conditional form and its
   saved contributions. Neither operation changes observations or the generator.
5. Undo restores the preceding model and bindings. An unchanged-model refit replaces estimates
   only after success; a failed or obsolete result cannot overwrite the current state.

No measurement wizard replaces existing choices. Missing distributions are named in the editor.
**Add to selection** includes a required latent without dropping the variables already selected.
Unsupported latent models report the fitting limitation; they are not silently calibrated.
Disabled model controls explain their blocker on hover. Specifying Normal families alone leaves
instrument offsets and sensitivities free: this latent fitter needs those calibration parameters
fixed explicitly. Selecting A or B alone instead offers adding the required latent to the selection,
or switching to a marginal model. Selecting only T has no observed likelihood; include its measurements.

## Supply or edit a generator

Open **Two thermometers — generator vs analyst** for the calibrated analyst model plus the
known generator, or use **Generator → Add generator** to author a separate specification.
Adding a generator to imported data does not claim that it produced those observations.
New generator parameters start unspecified. Enter their values explicitly; optimizer starting
values do not supply a generator. Incomplete laws show no density curve and cannot generate observations.

- Blue denotes analyst membership, amber generator membership, and grey recorded observations.
  Memberships coexist. **Variable** edits membership independently.
- Add an analyst-only V: the supplied generator does not acquire it or require its distribution.
  Editing or removing one specification does not erase the other or the recorded columns.
- Select the observed outputs and open **Generate** in the Generator editor. **Record** lists
  the selected outputs; **Also simulate** lists required ancestors. Supply row count and seed,
  then **Generate new table**. It stores the generator snapshot and clears affected fits.
  Earlier tables remain under **Data**. Generating only B does not replace A's attachment;
  fitting their joint model then requires choosing a common table, not silently pairing rows.
  The observation explorer's table selector changes only that plot.
- Editing a generator leaves every recorded table intact. A table sampled from an earlier version
  says so. Known-generator benchmarks use its saved generator, not subsequent edits.
- With no recorded data, Fit is unavailable. Generation never runs implicitly inside Fit.
  Saved projects retain the tables, their provenance, and independent memberships.

Existing equation SEMs, empirical replay and copula controls remain available. The common
probability-factor generator currently refuses unsupported copulas, replay, interventions and
selection rather than substituting another simulation method.

## Numerical contract and limits

For latent SD `s`, instrument sensitivities `λ`, and independent error variances
`D`, the observed covariance is `D + s² λλᵀ`. The backend evaluates this Normal
marginal likelihood directly. Row inference is the analytic Normal conditional.
It never supplies random latent values as observed predictors.

The bounded optimizer supports one Normal latent root and at least two Normal
measurements with fixed, nonzero affine sensitivities and fixed offsets, all on
one complete row plate. It refuses free loadings, arbitrary nonlinear expressions,
other families, and additional latent structure. This is not a general latent SEM
identification checker. Posterior sampling remains available under advanced method
options; it does not cure nonidentification merely by running successfully.

Fixing both sensitivities is this fitter's supported calibration contract, not a universal
requirement for latent models. Rescaling `T` to `cT` and both sensitivities to `β/c` leaves the
observed distribution unchanged. Fixing one loading or the latent variance can anchor the scale
([lavaan's parameter examples](https://lavaan.ugent.be/tutorial/syntax2.html)); that alone does not
guarantee identification of a two-indicator model with unknown measurement errors. Omitting both
offsets constrains the means but does not remove the scale ambiguity. The needed restrictions
depend on which means, loadings and variances remain free; identified configurations outside the
fixed-calibration subset still require further fitter implementation.

For the fixed 160-row fixture, an independent SciPy bivariate-Normal likelihood
and BFGS calculation gives:

| Quantity | MLE |
| --- | ---: |
| Temperature mean | 19.77429535 |
| Temperature SD | 1.81145218 |
| Thermometer A error SD | 0.69219925 |
| Thermometer B error SD | 1.31930013 |
| Joint log likelihood | -621.58286741 |

The generator uses `T ~ Normal(20, 2)`, `A = T + Normal(0, 0.8)` and
`B = T + Normal(0, 1.2)` with independent errors (arguments are mean and SD).
Finite-sample estimates differ from population values. True temperatures are kept
separate in [the generator](../packages/core/src/data/two-thermometers.ts); they
never enter the example's attachments or the likelihood.
