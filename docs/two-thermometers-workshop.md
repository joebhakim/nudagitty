# Two thermometers: observations, analyst model, and generator

Updated 2026-11-11. All three starting points use the same primary node/edge editor.
The larger [cars example](synthetic-cars-workshop.md) remains deferred.

## Start with the imported columns

1. **New → Import data → Two thermometers — paired readings.** There are 160 fictional
   simultaneous A/B measurements in °C, with no probability laws or causal question assigned.
2. In **Explore observations** on the right, choose X = A and Y = B. The adaptive plot uses
   all finite pairs from that recorded table. Pearson r is about 0.76; mean B − A is about
   −0.01 °C. Swap the axes without changing any causal roles or adjustment settings.
   Correlation describes association; a small mean difference alone does not establish agreement.
3. Select A. Its grey Observations block identifies the table, column and row count.
   **Specify model…** opens a visible Normal starting specification. Change its family and
   parameters as needed; free parameters display `?` until fitted, with optimizer starts inside
   the parameter rows. Fixed values are labeled separately.
4. **Fit thermometer A… → Fit** estimates its marginal from the named recorded table.
   The completed fit is applied immediately. Rows and B's model remain unchanged.
5. Alternatively, start again and draw **A → B**. Select B or the arrow, **Specify model…**,
   then **Fit thermometer B…**. The scope says B given observed A. No fitted A marginal is
   required. The same compact editor shows the response distribution, intercept, parent
   contributions, and residual scale. All free coefficients are fitted together.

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
2. Select a reading and **Specify and fit measurement model…**. Review the explicit calibration:
   both sensitivities fixed at 1, both offsets at 0, Normal temperature and independent Normal errors.
   **Use these assumptions** specifies the laws but does not fit them. If some nodes already have
   laws, the dialog names the missing distributions and offers **Replace with these assumptions**:
   an explicit replacement of the existing measurement laws/calibration, retiring affected fits.
   To keep your existing choices, specify the missing distributions in their node editors instead.
3. **Fit** estimates four parameters jointly from both recorded readings, integrating out temperature.
   Inspect the fitted parameters and inferred temperatures in the results panel. Temperature's
   observations remain empty. Unsupported unrestricted latent models report their limitations.
4. Refit reuses the same rows. Undo restores the preceding model state and its fits.

## Supply or edit a generator

Open **Two thermometers — generator vs analyst** for the calibrated analyst model plus the
known generator, or use **Supply a generator → Add generator** to author a separate specification.
Adding a generator to imported data does not claim that it produced those observations.
New generator parameters start unspecified. Enter their values explicitly; optimizer starting
values do not supply a generator. Incomplete laws show no density curve and cannot generate observations.

- Blue denotes analyst membership, amber generator membership, and grey recorded observations.
  Memberships coexist. **Variable → Belongs to** edits membership independently.
- Add an analyst-only V: the supplied generator does not acquire it or require its distribution.
  Editing or removing one specification does not erase the other or the recorded columns.
- **Generate recorded observations** takes an explicit row count and seed. It creates and selects
  a new table, stores the generating specification with it, and clears affected active fits.
  Earlier tables remain available under **Observation table**. The exploration table selector
  changes only the plot; the node's observation table chooses the fitting attachments.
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
