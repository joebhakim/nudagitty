# Fitted distribution sources

The main workflow is observed data → candidate fit → inspect → activate → generate through the SEM.
The source panel offers univariate Normal, multivariate Gaussian and a two-component Gaussian mixture,
with 1–12 continuous numeric columns. Old Faithful's two variables are fitted jointly, with a separate
mean vector and full covariance matrix for each component.

## Fitting and activation

One Gaussian uses the MLE mean/covariance convention. The mixture uses deterministic multistart EM
on standardized columns. **Covariance ridge defaults to 0 (off)**; a nonzero value is an explicit
choice added to each component's covariance diagonal in standardized units. It is stored with the
source and restored by **Refit this source**. Existing fitted sources retain their recorded settings.
There is no component-mass cutoff. Singular or collapsed starts are reported rather than repaired
automatically; a converged candidate is preferred over an unconverged one. EM supplies a local
solution, not a guaranteed global maximum: the unrestricted mixture likelihood can diverge at a
collapsed component. Nonconverged candidates cannot be activated.

Results report regularization, convergence, included/excluded rows, likelihood and warnings. Constant
columns, insufficient complete rows, singular covariance and entirely collapsed mixtures are refused.
Independent references for ridge 0 and 0.001 are reproduced by
`uv run --python 3.11 scripts/generate-distribution-reference.py`; the original ridge 0.000001
reference remains an explicitly regularized test. Comparisons allow for EM stopping tolerance
(log likelihood within 0.00005, means within 0.0005, covariance entries within 0.005).

A candidate never changes the current simulation. Activation checks dataset fingerprints and column
mapping. Every member of an overlapping joint source must be replaced together. Replacement retains
the original previous policies so deactivation restores them. Active parameters survive autosave,
project export/import and hydration without refitting. Observed rows remain attached independently.

## Meaning on the graph

Each source supplies one coherent vector per simulated row. A mixture component is selected for the
whole vector. Downstream SEM equations consume those values; a hard override on one member wins without
changing its companions' source draws. The cloud represents statistical dependence and adds no causal
assertions or automatic adjustment recommendations.

Current incoming generative edges are displayed as inactive under a source. The agreed rule to reject
new incoming arrows, including member-to-member arrows, is still separate product work. Outgoing
arrows into downstream SEM variables remain supported.

## Plots

- Every canvas node and its editor share an **Observed / Model** plot. Gray bars are finite values
  from the attached column, regardless of the active generation source. Dashed teal is model density
  or binned model draws. Continuous plots share a density scale; discrete plots share probability mass.
- Both layers are always shown when available, with no visibility toggles. **Reference inputs** shows a fitted source's
  unconditional marginal, a root's law, or a response law averaged over aligned recorded parent rows.
  These reference distributions ignore scenario interventions and filters. Where recorded parents are
  unavailable, or a factor/copula source needs joint execution, the plot explicitly uses scenario draws.
- **Current scenario** shows the executed model draws after interventions and filtering, while the
  observed bars remain fixed. Predictions and random draws are two uses of the same Model representation.
- Replayed columns have Observed values but no active model law. Unattached variables have no Observed
  bars; latent variables can still show Model output. Missing/unresolved model output is left empty.
- Fit preview: observed rows versus a fresh draw from the candidate, with fitted component contours for
  a two-dimensional view. Higher dimensions use a selected pair.
- Active results: observed rows versus the current generated simulation, including scenario changes.
- Missing observed data: retained fitted curves can be shown, with observations marked unavailable;
  refitting/activation requires the matching data.

Core owners are `fit/distributions.ts`, `stats/multivariate.ts`, `model/sources/distribution.ts` and
`simulation/distributionSources.ts`. Web owners are `sources/DistributionSourcePanel.tsx` and its
plot/result components. The shared node view is projected by `simulation/nodeDistributions.ts` and
rendered by `workbench/distributions/`. Old Faithful is checked against an independent reference fixture, including
likelihood, weights, means, covariance, scale changes, generated dependence and downstream equations.

General factor inference remains under [Advanced](probabilistic-modeling-inference.md). Causal
estimation for arbitrary fitted sources is not yet integrated; the source result panel preserves that
capability boundary.
