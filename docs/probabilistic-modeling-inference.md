# Probabilistic modeling and inference

The advanced graph-factor workflow is retained alongside the simpler distribution-source panel.
The browser backend supports teaching and small models; its capability refusals are part of the contract.

## The three meanings of “Bayesian” stay separate

1. A **Bayesian network** factorizes a joint probability distribution along directed statistical
   dependencies.
2. **Bayesian parameter inference** combines a likelihood and parameter priors to produce a posterior.
3. A **causal model** additionally asserts that some mechanisms remain stable under intervention.

None implies the next. In particular, an arrow in a probabilistic factor map is not automatically enabled for
`do(·)`. `ProbabilisticModel.causalAssertions` is a separate, optional layer and does not change the numerical
joint density.

## Implemented graph-native boundary

```text
one ModelDocument
 ├── graph relations ─────────────── shared visual vocabulary
 ├── data attachments / row plates ─ what is observed
 ├── statistical factors + priors ── how the joint density factorizes
 ├── causal assertions ───────────── which arrows enter identification / do(·)
 └── scenario value sources ──────── what generates each variable in this run
                 │
        select graph factors
                 ▼
 parameter layout + log density ─── MLE / MAP / posterior
                 │
                 ▼
 immutable, content-addressed run artifact
                 │ explicit “Use for simulation”
                 ▼
 fitted factor draws ────────────── downstream authored equations / factors
```

The canonical factor/plate/scenario objects are in `model/types.ts`; backend-neutral compiler and run
objects are in `probabilistic/types.ts`:

- `StatisticalModelIntent`: graph-node factors, parameter/prior blocks, and row plates;
- `ProbabilisticModel`: the compiled/backend adapter view with explicit input/observed/generated/latent roles;
- `ParameterSpec`: scalar or vector value, constrained domain, initialization/fixing, and prior;
- `RandomVariableSpec`: conditioned input, modeled observation, generated variable, or explicitly unsupported
  latent state;
- `InferencePlan`: method and reproducible numerical settings;
- `InferenceRun`: input fingerprints, constrained estimates/draws, uncertainty, and diagnostics;
- `PredictiveResult`: observations and complete replicated datasets, explicitly labeled as plug-in or
  posterior-predictive.

Inference never writes its estimate into the authored factor definitions. Explicit scenario bindings point at
immutable run artifacts and choose point, one-draw-per-dataset, or one-draw-per-row parameter realization.
The same factor can therefore be fit from an observed column, criticized against that column, and then used to
generate new upstream values without creating a peer model or overwriting the original data.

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
The graph-selection compiler currently uses one common complete-row mask across the selected likelihood and
reports included/excluded rows. A factor with no complete rows is an error; missing-data imputation is not
silently introduced.

## Expressions and probability families

Distribution arguments are expression trees over constants, parameters, row variables, arithmetic, powers,
and common link functions. Parameters can be real, positive, unit-interval, bounded, ordered, or simplex-valued.
The compiler maps them into unconstrained coordinates. Sampling densities include the transform Jacobian;
MLE and constrained-space MAP objectives do not, because a parameter-space mode is not invariant to
reparameterization.

The built-in probability runtime supplies both `sample` and `logProbability` for Normal, Student-t, Laplace,
Uniform, Lognormal, Gamma, Exponential, Beta, Bernoulli, Poisson, Categorical, and finite mixture factors.
Mixtures are numerically marginalized with log-sum-exp. Row-local latent variables use blocked posterior
updates (exact finite-state updates where possible and single-site Metropolis otherwise). Latent summaries are
retained by default; full trajectories require an explicit retention request.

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

Model assumptions are authored on the main graph. **Advanced inference** only executes and inspects a
model that the graph already defines.

Drawing an arrow immediately creates a generating equation and a causal assertion, in one undo step.
The edge editor opens on its function and coefficient. **Advanced → Arrow meaning** can change an
ordinary directed arrow to generation only or causal diagram only. Diagram only removes the numerical
term; undo restores it, while re-enabling generation creates a default term. Source-managed relations
remain controlled by their source, and imposed effects must be cleared before removing generation.

1. Attach/import data. Select a variable and use **Add probability law** in **How it’s generated**. Observation
   remains a separate attachment; adding a law makes that factor the variable's explicit scenario source.
2. Choose the response family/link and mark each node-owned parameter as **estimate** or **fixed**. Ordinary
   editable families are Normal, Student-t, Laplace, Lognormal, Bernoulli-logit, Poisson-log, Gamma-log-mean,
   Exponential-log-mean, Beta-logit-mean, and a two-Normal marginal mixture.
3. Select a statistical arrow to edit its predictor term independently: linear or linear-plus-quadratic basis,
   centering, coefficients, and fixed/estimated authority. Its causal assertion is under **Advanced**.
4. Select one or more modeled variables on the graph (Shift-click or marquee), then open **Fit / infer selected
   model**. Inspect the selected factor closure and common complete-row count. The advanced JSON escape hatch exposes every
   supported expression, distribution, parameter domain, vector, fixed value, and prior.
5. Run MLE, MAP, or the reference posterior sampler off the main thread. MLE/MAP are disabled for an
   unmarginalized row-latent closure because joint-state maximization is not marginal likelihood inference.
6. Inspect constrained estimates, uncertainty/diagnostics, latent summaries, and observed-versus-replicated
   graphs. The graph and its scenario still have not changed.
7. Choose **Use for simulation** and an uncertainty policy. Only this explicit action activates the fitted
   artifact as a scenario source; **Generate with authored working values** is a separate explicit path.
8. Download a project snapshot to carry the graph, attached carried data, active run bindings, and required
   content-addressed inference artifacts. IndexedDB stores immutable runs locally between sessions.

The canonical Old Faithful table is the 272-row R `datasets::faithful` data. Its embedded descriptor records
the source URLs, citation, row/column expectations, and SHA-256.

## Coexistence with the simulation DGP

There is one document and one simulation entry point. A scenario provider can supply values from authored or
fitted probability factors, preserved observed rows, or jointly resampled row blocks. The prepared equation
engine then consumes those values and generates downstream variables. Overrides still have highest precedence.
This supports the hybrid workflow: fit a deliberately simplified parametric model to a messy upstream table,
hide the raw rows from downstream mechanisms, then generate onward from that model.

Common legacy SEM equations and imported schema-v1 factors migrate into the same node-form/edge-term schema.
Their expression distributions are retained only as compiled compatibility output. Arbitrary expressions that
cannot be decomposed conservatively stay intact and are labeled advanced rather than being guessed into graph
controls. MLE parity against the specialized equation fitters is still required before retiring OLS/IRLS kernels.

## Explicit next backend boundaries

The following are not silently approximated by the current backend:

- marginal MLE/MAP for row-latent models and general missing-data imputation;
- automatic differentiation and HMC/NUTS;
- variational inference, SMC, and exact conjugate backends;
- Dirichlet/correlation-matrix priors and covariance parameterizations;
- named nested/ragged/time plates, joins, grouped effects, and state-space transition syntax;
- a visual expression/prior/plate author instead of the complete JSON escape hatch;
- equivalence-checked replacement of the specialized equation fit kernels.

Each belongs behind the compiled-model and immutable-run boundaries above. Adding one must extend capability
reporting and acceptance tests; it must not make an unsupported model appear to run.

## Acceptance checks

Automated characterization locks:

- the one-Normal MLE uses population `σ` (division by `n`), not an OLS residual standard error;
- Beta–Bernoulli MLE, MAP, and posterior means are different run products;
- both Old Faithful factors contribute over all 272 rows;
- ordered mixture means remain ordered;
- vector parameters without priors remain valid for MLE; IID application is required only when a vector prior exists;
- indexed eight-schools parameters can use inferred hyperpriors;
- causal assertions change model identity but not log density;
- generic latent nodes fail explicitly;
- posterior-predictive generation leaves observed data unchanged.

Manual dogfood should compare observed and replicated shapes, intentionally break a JSON reference to inspect
the compiler error, reload to verify workspace/run persistence, open an explicit example URL to verify it wins
over the cached draft, and exercise the three methods on the coin model before trusting a larger posterior.
