# Two thermometers: from imported data to a latent model

Open **Examples → ML / data science → Two thermometers — latent model workshop**,
or `/examples/two-thermometers`. This remains the marginal and latent-model fixture;
[IHDP](ihdp-workshop.md) is the active dogfood as of 2026-11-06. The
[larger cars example](synthetic-cars-workshop.md) is deferred. The walkthrough below
records the earlier workflow; some control labels and activation steps have since changed.

```text
          room temperature (latent)
                 /       \
       thermometer A     thermometer B
           observed, paired by occasion
```

The checkpoint represents importing two columns, adding a latent common cause,
and drawing two arrows. It contains 160 fictional paired readings in °C, no
temperature observations, no chosen probability laws, and no fitted parameters.
Both arrows show `?`. The latent has no model values: adding a variable to a
document containing data no longer implicitly generates Normal(0, 1) draws.

## Start with the imported columns

For the earlier checkpoint, use **New → Import data → Two thermometers**. Select
thermometer A. The sidebar starts with **160 observations**, a distribution chooser,
and **Fit to data**. Nothing is assumed until you choose a family.

Choose **Normal → Fit to data**. Maximum likelihood estimates its marginal mean
and SD from A's observed column. The result becomes A's model immediately; its
canvas plot shows observations and model together. B and all recorded rows stay
unchanged. This is a marginal fit because A has no model parents.

The reference overlay evaluates the fitted model's density, not a histogram of
generated draws. Normal linear models integrate modeled Normal parents, including
shared-ancestor covariance. Other supported conditional laws average their densities
over aligned observed parent rows, as identified in the plot description. Discrete
laws show model probabilities. These reference plots are independent of simulation
seeds and interventions; **Current scenario** remains the view of simulated values.

The model is displayed as an equation with clickable parameters. A free parameter
shows `?` until fitted; fixed and fitted values are labeled. Click a parameter to
set its starting value or hold it fixed. If every parameter is fixed, **Apply
parameters** creates a specified model without an estimation run. The large
histogram, causal roles and scenario controls remain collapsed.
One model-law chooser includes the SEM forms and the two-component Normal mixture.
Forms without a fitting implementation say **Fitting not implemented** and allow
manual parameter entry. Choosing a law also chooses its variable kind.

Choosing a replacement distribution creates **Unfitted changes**. The previous
model stays active until the replacement succeeds. **Discard changes** abandons the
draft; one **Undo** restores the previous fitted model after an accepted replacement.
Selecting another variable or closing its editor cancels an unfinished fit. Saved
fits survive reload. **Scenario → Generate from** switches between observed rows
and the accepted model without altering the attached data. Manual-only replacements
also remain drafts until **Apply parameters**; applying one replaces the old law
and fit together, and Undo restores them. Conditional
factor equations also show their incoming coefficients; clicking a parent opens
its arrow, and **Fit this model** opens the existing joint fitting workflow.

Conditional and latent fitting still use the existing **Fit model** workflow below.
A variable with model parents, shared parameters, or a joint fit cannot be silently
replaced with an independent marginal through this sidebar.

Selecting a modeled arrow shows the target equation with that arrow's term highlighted.
**Term form** and each coefficient are compact expandable rows; coefficients show `?`,
fixed values, or active fitted values. **Fit [target]'s model** opens the target's
conditional likelihood (or the paired measurement fit when a shared latent requires it).
Linear and quadratic terms are editable; saturating and threshold terms are explicitly
unavailable for probability-law factors. Older equation models retain their manual
controls without appearing as a second fallback editor beside the probability law.

## Walk the states

1. **Fit model** opens the joint workflow, even if only one node or arrow was
   selected. Both readings are needed for this measurement model.
2. **Use these assumptions** explicitly accepts calibrated instruments: each
   reading equals temperature plus independent zero-mean Normal error. Both
   slopes are fixed at 1 and both offsets at 0. Temperature is Normal across
   independent occasions. These are substantive assumptions, not fitted facts.
   Four quantities are free: temperature mean and SD, and two error SDs.
   The optimizer gets starts computed from the observed sample, not hidden truth.
3. **Run MLE** integrates out each occasion's temperature and maximizes the joint
   likelihood of the paired readings. The fixed sensitivities remain labeled
   **fixed β**. Neither a fit nor accepting assumptions activates model output.
4. Inspect estimates and predictive checks. **Inferred latent values** lists each
   included row's temperature mean and 90% interval conditional on fitted
   parameters. These intervals exclude parameter uncertainty. They are not new
   observations and are not new population draws.
5. **Use for simulation** activates fresh population draws from the fitted model.
   Nodes show observed histograms alongside model distributions when available;
   temperature has a model distribution and no observed histogram. Recorded
   readings remain attached and unchanged.
6. Rerun and activate to replace the current fit. Close/reopen or reload to recover
   the active result and its latent summaries from inference storage.
7. **Edit assumptions** changes the same node laws and arrow parameters used by
   the canvas editors. Changing one retires the active fit, restores observed
   row sources, clears latent model output, and marks the old result stale.
   Undo restores the fit; otherwise refit before activating new output.

The setup recognizes the graph structure and paired attachments, not an example
ID. It also recognizes the legacy row-source plumbing in imported tables. It does
not overwrite existing laws with the calibration preset. Existing laws remain
editable; broader fitting still uses the generic inference controls.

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
