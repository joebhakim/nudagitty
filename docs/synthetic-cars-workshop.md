# Synthetic cars: walking the model states

**Deferred:** [IHDP](ihdp-workshop.md) is the active dogfood; retain
[two thermometers](two-thermometers-workshop.md) for smaller latent-model exercises.
This larger fixture stays available, but its general latent fitting and joint-parent
model workflow are TODO. The thermometer marginal MLE path does not fit this graph.

Open **Examples → ML / data science → Synthetic cars — model workshop**, or
`/examples/synthetic-cars`. The existing example explanation contains the starting
state, short walk, and a collapsed synthetic-reference section.

This is a fixture and a manual exploration protocol, not a new fitting workflow.
Record what actually happens, including surprising source changes and unsupported
operations. The baseline below tracks behavior as the workflow improves.

## Fixed world, editable model

Six variables and five arrows:

```text
weight ───────┐
horsepower ───┼──→ mpg
engine ───────┘
  ├──→ test A
  └──→ test B
```

Weight and horsepower are dependent in the synthetic population. The starting
graph leaves their joint law for the user to specify; the two disconnected roots
must not be read as an already complete independent-root probability model.

There are 240 aligned observed rows of `weight`, `horsepower`, `mpg`, `test_A`,
and `test_B`. Weight is in **1,000 lb** and horsepower in **100 hp**, keeping
coefficient scales comfortable for the browser optimizer. No missing values are
introduced in this first fixture. `engine` is latent with no attached column.

The example opens with recorded-row sources for the five observed nodes, the
ordinary working Normal law for the latent node, and no advanced factors or fits.
All five edge coefficients are unset: dotted arrows display `?`. Arrows into
replayed variables initially do not generate their recorded values. Selecting an
edge opens its controls and a shortcut to the target’s probability law.

The observations are generated once per deterministic fixture construction, not
regenerated from the user's edited model. Reopening the example resets the
workspace to the same data. The carried dataset makes snapshots self-contained.

The generator is [synthetic-cars.ts](../packages/core/src/data/synthetic-cars.ts).
`generateSyntheticCars()` returns observations plus a separate reference array
(true engine condition, mixture component and conditional MPG mean), aligned by
row index. Only `observed` is attached to the example. `syntheticCarsHoldout()`
returns 80 independent cases and their reference values; these are not attached
or registered as training data. There is no new holdout-scoring UI in this change.

## Population reference

All Normal arguments below are mean and **standard deviation**.

| Quantity | Population law |
| --- | --- |
| `(weight, horsepower)` | Two joint Gaussian components, probabilities 0.6 / 0.4 |
| Component 1 | Means `(2.4, 0.9)`, SDs `(0.25, 0.12)`, correlation `0.45` |
| Component 2 | Means `(3.7, 1.65)`, SDs `(0.35, 0.20)`, correlation `0.55` |
| `U = engine` | `Normal(0, 1)`, independent of the root pair |
| `test_A` | `U + Normal(0, 0.35)` |
| `test_B` | `0.4 + 0.8 U + Normal(0, 0.5)` |
| `mpg` | `30 - 4(weight - 3) - 3(horsepower - 1.2) + 2U + Normal(0, 1)` |

Measurement and MPG errors are mutually independent. Training seed: `20261002`;
holdout seed: `20261003`. Sample fits will differ from population parameters.
The observed-only MPG regression has population residual SD `sqrt(5)` because
it has not explained engine condition. With uncentered predictors its intercept
is `45.6`; with centers 3 and 1.2 its intercept is 30.

## Walk: loops and branches, not a one-way tutorial

At each stop record: attached data, law/parent specification, parameter source,
current scenario source, available operations, and the meaning of each plot.
Take a snapshot at a useful checkpoint. Follow return paths as well as forward
paths; a failed operation must be examined for partial mutations too.

| Stop / move | What to inspect and the intended question |
| --- | --- |
| **S0: open/reset** | Five observed histograms, no observed engine histogram, no fits. Does the distinction between observed replay and the latent working law read clearly? |
| **S0 → S1: remove `engine → mpg`** | Leave the two test arrows. Define a Normal law on MPG. Are its parents exactly weight and horsepower? Did defining it silently change the scenario? |
| **S1 → S2: fit MPG** | Select MPG → Advanced modeling → Fit / infer selected model → MLE. Check 240 complete rows. Weight/horsepower need no fitted root laws. Record estimates before activating. |
| **S2 → S3: use the fit** | Compare observed/model plots; verify the MPG observations remain identical. Rerun and activate a second fit. Does replacement work? |
| **S3 → S4 → S3: edit / undo / redo** | Change a slope, its fixed/estimated status, its center, or its basis. Remove and redraw horsepower → MPG. Which results remain applicable? Are old fits or initial values silently substituted? |
| **S3 → S5: fit roots separately** | Use Distribution sources, selecting only weight, then only horsepower, with Normal marginals. Compare the generated input relationship with the recorded one. Does C's conditional fit survive? |
| **S5 → S6: group the roots** | Select weight and horsepower together; fit a joint Gaussian, then a two-component mixture. Inspect candidate versus active law and activate. Recorded root histograms and all downstream observations must remain intact. |
| **S6 → blocked/changed → S6** | Try replacing only weight, and drawing a generating arrow into a cloud member. Record the actual refusal or inactive-arrow behavior. Undo any accepted edit. |
| **S6 → S5 or S3: restore** | Restore the previous source, undo, redo, reload. What exactly is restored: original replay, an earlier fitted marginal, or an initial equation? Record it rather than assuming. |
| **S3 → copula branch → S3** | Try the existing copula editor for weight/horsepower. Inspect both marginal and dependence ownership, and whether recorded-row or fitted-source overrides prevent the copula from affecting generation. This branch may expose competing-source behavior. |
| **S3 → S7: restore latent parent** | Draw engine → MPG, add Normal laws for engine and both tests. Inspect the changed MPG law and old fit status. Anchor engine mean at 0 and engine → test A loading at +1; estimate engine SD and the other parameters. |
| **S7 → S8: infer jointly** | Select MPG, test A and test B together. Check that their three likelihoods and the latent engine law are included. Latent MLE/MAP is currently refused; use posterior inference. Inspect diagnostics before treating the result as a fit. |
| **S8 → S7: weaken identification** | Remove measurement arrows or release the scale anchor. Do the available operations explain what information is missing? Undo. Do not interpret a returned posterior as proof of identification or convergence. |
| **S8 → new cases / existing cases** | Distinguish new engine draws from per-row inferred engine summaries. Activating fitted population parameters does not replay inferred engine values for the recorded cars. |
| **Generated model → scenario → restore** | Set an override on weight or engine, condition on a measurement, then clear it. Which downstream model values change? Which variables still replay rows? All attached observations must remain intact. Separate intervention from conditioning and from editing a population parameter. |
| **Any usable stop → snapshot → reopen** | Compare data fingerprints, laws, active fit/source and numeric summaries. Reopen S0 and replay a different path to the same intended model; compare whether the final state depends on edit history. |

For latent inference, use reasonable scale-aware starting values and priors; the
fixture does not install the true parameters as an inferred answer. One practical
start is engine mean fixed 0, engine SD initially 1; test A loading fixed +1;
test B loading initially 1; both test residual SDs initially 0.7; MPG residual
SD initially 2. Root-predictor centers of 3 and 1.2 reduce intercept coupling.
Select all three observed outcomes: selecting MPG alone currently does not add
the sibling measurement likelihoods automatically.

The holdout branch is a future evaluation operation, with the data already
reproducible: fit on training rows, infer holdout U from test A/B without using
holdout MPG, predict MPG, then score against held-out MPG. Never use the answer
being scored as an input to latent inference. The current app does not automate
this branch.

## Baseline behavior to keep visible

Current behavior to inspect during the walk:

- The initial residual-diagnostics panel can report failures before a probability
  law has been fitted, using the current working mechanisms. Its status is not
  an assessment of a fitted model of these cars.
- Adding a probability law to an observed node preserves its recorded-row source.
  Free coefficients stay `?` until a fit is activated or working values are explicitly
  chosen for generation. The parameter editor labels optimizer starting values.
- Editing an active fitted law invalidates the binding and returns observed nodes
  to their recorded rows. Its free coefficients return to `?`; undo restores the fit.
  Nodes without an observed attachment still fall back to their working law.
- Advanced-factor plots can use scenario draws in the reference-input view.
- Cloud members currently accept incoming generating edges but label them inactive.
- Root joint fits, copulas, SEM equations and advanced factors still have different
  activation paths. Joint runs cannot always be partially replaced.
- The browser supports latent posterior inference, not marginal latent MLE/MAP;
  posterior diagnostics and identification remain part of the walk.

This fixture covers the operations under discussion. It is not intended to cover
every specialized Nudagitty feature (longitudinal strategies, survival models,
categorical outcomes, selection designs, or missing-data imputation).

## Baseline checks on 2026-10-02

- The observed-only regression's numerical MLE agreed with an independent
  normal-equations solution: uncentered intercept `44.97832`, weight coefficient
  `-3.67470`, horsepower coefficient `-3.33358`, residual SD `2.27564`. The browser
  displayed the same estimates and retained the 240 observed MPG values.
- The root mixture fit gave component means `(2.42434, 0.91968)` and
  `(3.76781, 1.65351)`, with weights `0.61668` and `0.38332`.
- Browser checks exercised opening from the menu, fitting/activating the root
  mixture, refusal of a partial replacement, restoration, undo/redo, reload and
  reopening a downloaded snapshot in a fresh browser context. The observations
  survived each transition.
- Removing the latent MPG arrow, fitting MPG, redrawing that arrow and adding the
  three other laws produced the expected latent closure in the browser. MLE was
  disabled. A separate short posterior smoke run produced 240 latent summaries;
  its chains did **not** converge. This verifies execution, not parameter recovery.

The remaining branches in the walk are a protocol for continued dogfooding, not
a claim that every operation already works or has been exhaustively verified.
