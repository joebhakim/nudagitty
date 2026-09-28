# Fitted distribution sources

The main workflow is observed data → candidate fit → inspect → activate → generate through the SEM.
The source panel offers univariate Normal, multivariate Gaussian and a two-component Gaussian mixture,
with 1–12 continuous numeric columns. Old Faithful's two variables are fitted jointly, with a separate
mean vector and full covariance matrix for each component.

## Fitting and activation

One Gaussian uses the MLE mean/covariance convention. The mixture uses deterministic multistart EM,
standardized columns and a covariance ridge of 0.000001 in standardized units. The result explicitly
reports this regularization, convergence, included/excluded rows, likelihood and warnings. Constant
columns, insufficient complete rows, singular covariance and collapsed mixtures are refused.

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

- Canvas source nodes: empirical observed **density** bars and a dashed fitted **unconditional marginal
  density** on the same vertical scale. Scenario filters and interventions do not alter this comparison.
- Fit preview: observed rows versus a fresh draw from the candidate, with fitted component contours for
  a two-dimensional view. Higher dimensions use a selected pair.
- Active results: observed rows versus the current generated simulation, including scenario changes.
- Missing observed data: retained fitted curves can be shown, with observations marked unavailable;
  refitting/activation requires the matching data.

Core owners are `fit/distributions.ts`, `stats/multivariate.ts`, `model/sources/distribution.ts` and
`simulation/distributionSources.ts`. Web owners are `sources/DistributionSourcePanel.tsx` and its
plot/result components. Old Faithful is checked against an independent reference fixture, including
likelihood, weights, means, covariance, scale changes, generated dependence and downstream equations.

General factor inference remains under [Advanced](probabilistic-modeling-inference.md). Causal
estimation for arbitrary fitted sources is not yet integrated; the source result panel preserves that
capability boundary.
