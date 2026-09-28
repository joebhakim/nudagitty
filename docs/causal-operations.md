# Causal operations: intervene, select, condition, adjust

Nudagitty distinguishes scenario transformations from analysis views. Intervention and sample
selection change the simulated world or observed population. Stratification and adjustment change
how a particular causal question is read. They are not mutually exclusive per-node "roles."

## The two domains

- **Scenario.** `do(V=v)` enters `ScenarioSpec.overrides`; sample inclusion enters
  `ScenarioSpec.selections`. These transformations apply to the generated or observed population
  independently of which exposure–outcome question is in focus.

- **Analysis.** A question declares treatment node(s) and one outcome. Its view is crude,
  stratified, adjusted, or instrumental. Stratification and adjustment carry an explicit set of
  observed, non-endpoint covariates. The plan is scoped to that question rather than stored on the
  covariate nodes.

| Operation | Estimand (formal) | Strata of V used | Re-marginalize over V? | Population | Intent |
|---|---|---|---|---|---|
| **Intervene** `do(V=v)` | `P(Y \| do(V=v))` | — | — | counterfactual | manipulate the system |
| **Select** on `V=v` | `P(Y \| X, V=v)` | one (`v`); complement **unobservable** | No | the selected sub-population | sampling / a bias to expose |
| **Stratify** on `V` | `{ P(Y \| X, V=v) }` for each `v`, shown **separately** | all, kept apart | No | each stratum | a diagnostic |
| **Adjust** for `V` | `Σ_v P(Y \| X, v) · P(v)` | all, **combined** | **Yes** | the whole population | backdoor identification |

### Precise relationships

- **Conditioning** is the graphical primitive: hold/stratify `V`. Selection and adjustment are
  specific uses of conditioning, but they live in different application domains.
- **Selection** is conditioning on **one** level as a *sample-inclusion* criterion. You keep
  only `V=v`; the complement is not merely ignored, it is **unobserved** (it never entered
  the data). You stay inside the sub-population — no re-marginalization.
- **Adjustment** is conditioning on **all** levels **and then standardizing** — re-weighting
  the strata by `P(V)` back to the population. This is the only operation that re-marginalizes,
  and the only one whose intent is to *identify a causal effect* (the backdoor adjustment
  formula).
- Adjustment requires you to **observe every stratum**. Selection means you cannot — so for a
  selection-biased dataset you literally cannot adjust your way out; only the unconditioned
  ("crude") view or an external population is unbiased.

## Why the distinction matters: confounder vs collider

The same operation has *opposite* value depending on the variable's graphical role.

- **Confounder** (e.g. Simpson's `Severity`, a common cause of `X` and `Y`): the crude
  estimate is **biased**; **adjusting** for it **removes** the bias. Selecting/conditioning on
  one stratum gives the within-stratum truth but not the population effect.
- **Collider** (e.g. the cats `Brought_to_vet`, a common effect of `Survival` and `Injury`):
  the crude/unconditioned estimate is **unbiased**; **any** conditioning operation
  (select, condition, *or* adjust) **introduces** bias by opening the collider path —
  adjustment included. "Adjust for everything" is wrong; the DAG says which variables to leave
  alone.

So the app refuses to treat "adjust" as universally good. Each conditioning operation on a
variable is classified against the target estimand as one of:

- **backdoor** — a valid adjuster (blocks a backdoor path, opens none),
- **neutral** — conditioning neither helps nor hurts identification,
- **collider** — conditioning opens a biasing path (a *bad control*); the operation's estimand
  is biased and the banner names the specific path it opens.

## How this maps onto the data model

- `AnalysisIntent.questionSpace` owns the exposure- and outcome-candidate pools. A node may be in
  both pools, but self-questions are excluded.
- `AnalysisIntent.plans` stores one normalized plan for every atomic exposure–outcome question.
  Older or partial documents receive a complete crude default when they are hydrated.
- An adjusted or stratified plan owns its covariate set and any covariate encoding such as bins.
- Each plan owns its pair-scoped outcome-model specification. Its active adjustment terms are reconciled
  to that plan's covariates; estimator settings never live on `VariableModel` or in a separate sidecar.
- `ScenarioSpec.overrides` owns interventions.
- `ScenarioSpec.selections` owns sample-inclusion conditions.
- Current authoring graphs persist no exposure/outcome/adjusted/selected/instrument decoration. The v2
  compatibility projection derives those flags for legacy computation modules at one boundary.
- `VariableModel` describes the variable itself; it has no `analysisOperation`.

## Reading the output

Every result frame states its estimand **formally and in plain language**, e.g.:

- Select: `P(Survival | Fall, Brought_to_vet = 1)` — "association among recorded cats only;
  the unrecorded cats are not in the data."
- Condition: `{ P(Survival | Fall, Brought_to_vet = s) }` — "the relationship within each
  stratum, shown side by side; not combined."
- Adjust: `Σ_s P(Survival | Fall, s) · P(s)` — "standardized over Brought_to_vet; valid only
  if it blocks all backdoor paths and opens none."

When the chosen variable is a collider for `X → Y`, the frame shows a **bad-control** warning
naming the opened path and pointing to the unbiased alternative (the unconditioned estimate).
