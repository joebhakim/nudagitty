# Old Faithful: manual EM

Open **Examples → Old Faithful · manual EM**. Both nodes are selected, and the canvas
shows the component tables, observed histogram, and model PDFs. No fit has been
silently run: the supplied starting point is weights 0.5/0.5, means 2/4.5 minutes,
and SDs 1/1. The node cards separate **Model specification** from **Starting values**.
The **Fit · EM** card names the recorded fitting data. **Values supplied by: Data / DGP**
remains a separate choice above each node; the DGP uses the current parameter values.

1. Click **E: infer memberships** in **Fit · EM**. The latent component node shows probabilities for each
   recorded eruption, not sampled or hard-assigned labels. Hover a point for its
   row and both probabilities. Effective memberships are 109.049259834 and
   162.950740166.
2. Click **M: fit parameters**. The tables now read **Estimates · iteration 1**.
   The working model updates to weight 0.400916396448,
   means 2.328197586045/4.263796382800, and SDs
   0.749067520854/0.537579301152. Log likelihood rises from
   −434.648969154826 to −345.021712474338. The probabilities remain labelled E0:
   they are the last E-step, not a silently refreshed posterior.
3. Repeat. Iteration counts completed E/M pairs. At iteration 29, means are
   2.018607898368/4.273343498440 and log likelihood is −276.360040495755.
4. Edit values in either the canvas table or node editor to try another start.
   This starts a new sequence and discards pending E results. **↺** resets to
   that sequence's initial values. Undo restores individual steps; reload retains
   the current step and parameters.

The [iteration table](faithful-em-iterations.csv) contains full-precision parameter
targets. The [independent script](../scripts/audit-faithful-em.py) reproduces that
table and the [per-row E-step fixture](../packages/core/src/data/faithful-em-reference.json)
without importing application math. The fixture records the input hash and Python
version. Reference calculations were also checked with NumPy 2.5.5.

## What is being fitted

There are 272 original eruption durations, with no exclusions, scaling,
pseudocounts, covariance ridge, or random initialization. For component k:

    r[i,k] = π[k] Normal(x[i]; μ[k], σ[k]) / sum_j π[j] Normal(x[i]; μ[j], σ[j])
    N[k] = sum_i r[i,k]
    π[k] = N[k] / 272
    μ[k] = sum_i r[i,k] x[i] / N[k]
    σ²[k] = sum_i r[i,k] (x[i] - μ[k])² / N[k]

The variance uses the newly updated mean and the MLE divisor N[k]. Fixed
parameters stay fixed; a fixed mean is used in the variance update. Component
identities never reorder during EM. The local convergence indicator uses an
absolute change in total observed-data log likelihood below 1e-10; it does not
claim a global maximum. Gaussian-mixture likelihoods can collapse, and an invalid
update is reported without replacing the preceding point.

## Data and DGP

Each node has a grey Data/orange DGP toggle. Solid supplies forward values;
dashed remains available. Switching does not overwrite observations or fit
parameters, draw a new table, or refit. Fitting uses the attached observations
even when DGP is selected for forward simulation. Replacing observations marks
affected fits stale; previous parameters remain a usable working specification.

Eruptions stays Data-active throughout EM. Z has no observed column and uses its
categorical DGP for forward simulation. Its E-step display is inference about
membership conditional on the recorded eruptions, not observed Z values or prior
draws. The model's marginal PDF sums over Z, regardless of the source toggle.

An authored or fitted law is the same working specification. A deliberately
separate model, such as Friedman's nonlinear specification, appears as a blue
**Reference** under **Compare**. It does not establish the origin of a dataset.

To use EM on another dataset, specify a two-component Normal mixture and choose
**Show component variable · step EM**. Select its component and observation nodes
together. Other latent structures continue to use their supported fitting methods;
this feature is not a general EM compiler for arbitrary graphs.

Validation covered all 29 E/M pairs, every row's responsibility, missing-row alignment,
fixed-mean variance updates, stale data, and saved step state. A browser walkthrough checked
source switching, reload between E and M, Undo/reset, node dragging and a separately imported
eight-row mixture. Canvas controls and annotations were inspected at 1600×1100 and 1440×900.
