# Probabilistic modeling and inference

Status: first end-to-end vertical slice implemented on `canary`, 2026-08-14. The current browser backend is
intended for teaching, model characterization, and small models. Its capability refusals are part of the
contract; it is not presented as a replacement for a mature HMC/NUTS system.

## The three meanings of “Bayesian” stay separate

1. A **Bayesian network** factorizes a joint probability distribution along directed statistical
   dependencies.
2. **Bayesian parameter inference** combines a likelihood and parameter priors to produce a posterior.
3. A **causal model** additionally asserts that some mechanisms remain stable under intervention.

None implies the next. In particular, an arrow in a probabilistic factor map is not automatically enabled for
`do(·)`. `ProbabilisticModel.causalAssertions` is a separate, optional layer and does not change the numerical
joint density.

## Implemented boundary

```text
numeric data tables
       │
       ▼
ProbabilisticModel ── compile ──> parameter layout + factor graph + log density
       │                                      │
       │                                      ├── MLE
       │                                      ├── MAP
       │                                      ├── posterior sampling
       │                                      └── forward / posterior-predictive simulation
       │
InferencePlan ──────────────────> immutable InferenceRun + predictive artifact
```

The durable objects are in `packages/core/src/probabilistic/types.ts`:

- `ProbabilisticModel`: parameters, random variables, observation bindings, and optional causal assertions;
- `ParameterSpec`: scalar or vector value, constrained domain, initialization/fixing, and prior;
- `RandomVariableSpec`: conditioned input, modeled observation, generated variable, or explicitly unsupported
  latent state;
- `InferencePlan`: method and reproducible numerical settings;
- `InferenceRun`: input fingerprints, constrained estimates/draws, uncertainty, and diagnostics;
- `PredictiveResult`: observations and complete replicated datasets, explicitly labeled as plug-in or
  posterior-predictive.

Inference never writes its estimate into the model. A fitted value can later be deliberately materialized into
a simulation DGP, but that is a separate authoring command, not a side effect of fitting.

## Factors, row plates, and multiple outcomes

An attached `input` variable is conditioned on and adds no probability factor. An attached `observed` variable
adds one likelihood factor for every complete row. Therefore:

- fitting one Normal is an ordinary one-factor model;
- a regression is one observed factor conditioned on one or more inputs;
- multiple modeled outcomes are multiple factors over the same rows;
- a joint SEM is a topologically ordered collection of factors;
- a group-specific parameter is a vector indexed by a row variable;
- a hierarchical prior is an iid vector prior whose distribution refers to inferred hyperparameters.

Cross-table dependencies are refused until the user supplies an explicit join/group-plate representation.
Missing targets or predictors use factor-local complete cases and report a warning and the actual factor count.
A factor with no complete rows is an error.

## Expressions and probability families

Distribution arguments are expression trees over constants, parameters, row variables, arithmetic, powers,
and common link functions. Parameters can be real, positive, unit-interval, bounded, ordered, or simplex-valued.
The compiler maps them into unconstrained coordinates. Sampling densities include the transform Jacobian;
MLE and constrained-space MAP objectives do not, because a parameter-space mode is not invariant to
reparameterization.

The built-in probability runtime supplies both `sample` and `logProbability` for Normal, Student-t, Laplace,
Uniform, Lognormal, Gamma, Exponential, Beta, Bernoulli, Poisson, Categorical, and finite mixture factors.
Mixtures are numerically marginalized with log-sum-exp. A generic declared latent node is rejected rather than
silently omitted.

## Inference methods

All built-in methods consume the same compiled density:

- **MLE:** multi-start Nelder–Mead over transformed parameters, likelihood only;
- **MAP:** the same optimizer over likelihood plus priors;
- **Posterior:** adaptive random-walk Metropolis with independent reproducible chains, warmup, thinning,
  transform Jacobians, acceptance-rate warnings, R-hat, and an autocorrelation ESS estimate;
- **Uncertainty for MLE/MAP:** a numerical Hessian and delta-method transformation where the Hessian is
  invertible and the free dimension is small enough;
- **Model criticism:** complete replicated row plates with observed/replicated histogram overlays and mean
  comparisons. MLE/MAP runs are labeled plug-in predictive; posterior runs propagate sampled parameters and
  are labeled posterior-predictive.

Random-walk Metropolis is deliberately named in the UI. It is a small-model reference backend, not “MCMC” as
an undifferentiated quality claim.

## Browser workflow

Open `/modeling.html`, or use **Models & inference** in the main workbench toolbar.

1. Choose an acceptance model: Beta–Bernoulli, a single Old Faithful Normal, an Old Faithful joint model, or
   the eight-schools hierarchical model.
2. Inspect the factor map, parameter domains/priors, and the independent causal-assertion card.
3. Optionally replace the active row plate with a numeric CSV whose referenced columns match the model.
4. Use the complete JSON editor for the supported model contract.
5. Select MLE, MAP, or Posterior and execute it off the main thread.
6. Read constrained estimates, intervals/SEs, ESS/R-hat and warnings, then inspect posterior-predictive plots.
7. Reopen or export immutable runs. The active model, data, plan, posterior draws, and predictive artifacts are
   persisted in IndexedDB; an explicit `?example=` URL selects a clean acceptance model instead of restoring a
   different local draft.

The canonical Old Faithful table is the 272-row R `datasets::faithful` data. Its embedded descriptor records
the source URLs, citation, row/column expectations, and SHA-256.

## Coexistence with the simulation DGP

The existing `GraphDocumentV3 → resolveDgp → ResolvedDgp → prepareDgp` pipeline remains the execution path for
causal simulations and current curated examples. The probabilistic compiler is additive because replacing that
path before feature parity would conflate two migrations.

The safe migration sequence is:

1. use the new runtime for standalone marginals, regressions, and small joint models;
2. add an explicit adapter from selected schema-v3 equation `FitSpec`s to `ProbabilisticModel`;
3. compare new MLE materializations against the existing OLS/IRLS kernels;
4. add an explicit “materialize this run” command with parameter-reference ownership checks;
5. only then retire duplicated fit kernels.

Data attachments, source fingerprints, typed parameter references, resolution diagnostics, prepared execution,
and causal metadata remain good boundaries and should be reused rather than reimplemented.

## Explicit next backend boundaries

The following are not silently approximated by the current backend:

- generic local/global latent states, missing-data imputation, and discrete-state enumeration;
- automatic differentiation and HMC/NUTS;
- variational inference, SMC, and exact conjugate backends;
- Dirichlet/correlation-matrix priors and covariance parameterizations;
- named nested/ragged/time plates, joins, and state-space transition syntax;
- a visual expression/prior/plate author instead of the complete JSON escape hatch;
- materializing an inference run back into a schema-v3 DGP.

Each belongs behind the compiled-model and immutable-run boundaries above. Adding one must extend capability
reporting and acceptance tests; it must not make an unsupported model appear to run.

## Acceptance checks

Automated characterization locks:

- the one-Normal MLE uses population `σ` (division by `n`), not an OLS residual standard error;
- Beta–Bernoulli MLE, MAP, and posterior means are different run products;
- both Old Faithful factors contribute over all 272 rows;
- ordered mixture means remain ordered;
- indexed eight-schools parameters can use inferred hyperpriors;
- causal assertions change model identity but not log density;
- generic latent nodes fail explicitly;
- posterior-predictive generation leaves observed data unchanged.

Manual dogfood should compare observed and replicated shapes, intentionally break a JSON reference to inspect
the compiler error, reload to verify workspace/run persistence, open an explicit example URL to verify it wins
over the cached draft, and exercise the three methods on the coin model before trusting a larger posterior.
