# Plan: one coherent outcome-model system

Status: **implemented 2026-07-17**. The former binary ladder, global confounder basis, continuous
linear/quadratic prototype, and chart-local regression have been replaced in the active application by
the compositional pair-scoped model described here. Legacy core inputs remain read-only adapters while
older snapshots and callers migrate.

## Goal

Replace three drifting systems—`OutcomeLearnerId`, the global `CovariateBasis`, and
`ContinuousOutcomeModelId`—with one pair-scoped outcome-model specification that works for binary,
categorical, continuous, count, positive, and semicontinuous outcomes and exposures.

The organizing grammar mirrors the DGP without reusing the DGP's answer:

- the **outcome node** owns response support, family, and link;
- each **predictor → outcome term** owns that predictor's functional shape;
- a **node acting on a predictor → outcome term** owns effect modification.

This is one grammar with two separately sourced instances:

1. the authored/fitted DGP says how the simulation generates data;
2. the analysis model says how an estimator approximates `E[Y | X, L]` from observed data.

The analysis model must never silently copy the DGP's edge functions. Doing that in a simulation
example would turn correct specification into an answer sheet. A deliberate “compare with authored
form” diagnostic may exist later, but it must be labelled as oracle knowledge rather than model
selection.

## The mathematical decomposition

For exposure `X`, outcome `Y`, confounders `C1` and `C2`, and modifier `M`:

```text
g(E[Y | X,C1,C2,M])
  = intercept
  + fX(X)                 exposure/dose term
  + f1(C1)                C1 adjustment term
  + f2(C2)                C2 adjustment term
  + h(X, M)               effect modification, when requested
```

This makes the ownership concrete:

```text
Y node                 response family + link g
X  → Y model term      fX: indicator / linear / quadratic / spline
C1 → Y model term      f1: independently linear / quadratic / spline
C2 → Y model term      f2: independently linear / quadratic / spline
M  → (X → Y)           h: M modifies the X response
```

`f1(C1)` being quadratic is not the same claim as `M` changing `fX(X)`. The first is nuisance
outcome-surface shape; the second is causal heterogeneity. A variable can participate in both, but
the two terms remain explicit.

## Ownership and storage

### Remains on the graph/DGP

- Node variable: declared support, units, categories, measurement semantics.
- DGP node mechanism: generated response family/noise/combiner.
- DGP edge mechanism: the actual transfer function used in forward simulation.
- DGP node-on-edge relation: the actual generated effect modification.

### Belongs to analysis state

- Selected response model and link for a particular outcome.
- One resolved term specification per exposure and adjustment variable.
- Explicit modifier terms.
- Fitting engine and inference requirements.

Analysis state is embedded in the persisted `AnalysisPlan` for each exposure/outcome pair, so ordinary
workspace, snapshot, and share serialization carry it without a second storage path. It remains out of
`GraphModel` and DGP provenance. The UI may visually align a model term with a real
DAG edge when one exists, but it does not mutate or overload that edge. An adjustment term may also
exist when there is no direct causal `C → Y` edge.

## Canonical types

The exact TypeScript names can change during implementation; the semantic boundaries should not.

```ts
type ModelVariableRef =
  | { kind: "node"; id: string }
  // Reserved for the later longitudinal/group estimand work.
  | { kind: "group"; id: string };

type BasisSpec =
  | { kind: "categorical" }
  | { kind: "linear" }
  | { kind: "quadratic" }
  | {
      kind: "restricted_cubic_spline";
      degreesOfFreedom: number;
      knots: { kind: "quantiles"; probabilities: number[] };
    };

type ResponseSpec =
  | { family: "gaussian"; link: "identity" }
  | { family: "bernoulli"; link: "logit" }
  | { family: "poisson"; link: "log" }
  | { family: "gamma"; link: "log" }
  | { family: "two_part"; gateLink: "logit"; amountLink: "identity" | "log" };

type OutcomeTermSpec = {
  predictor: ModelVariableRef;
  target: ModelVariableRef;
  role: "exposure" | "adjustment";
  basis: BasisSpec;
};

type ModifierTermSpec = {
  modifier: ModelVariableRef;
  modifies: { predictor: ModelVariableRef; target: ModelVariableRef };
  basis: BasisSpec;
};

type OutcomeModelSpec = {
  version: 1;
  exposure: ModelVariableRef;
  outcome: ModelVariableRef;
  response: ResponseSpec;
  terms: OutcomeTermSpec[];
  modifiers: ModifierTermSpec[];
  engine: "parametric" | "gam" | "forest";
};
```

V1 implements node references and the parametric engine. The group reference and nonparametric
engines are reserved in the design so later longitudinal/group questions do not force another
model-state rewrite.

The persisted form stores every resolved term. “Make all continuous adjustment terms linear” is a
UI convenience, not a hidden default that prevents reproducing the model later.

## Basis semantics

V1 basis choices:

- binary and unordered categorical variables: indicators, fixed by support;
- ordered numeric exposure: linear, quadratic, or restricted cubic spline;
- ordered numeric adjustment variable: independently linear, quadratic, or restricted cubic spline;
- modifier: linear or quadratic in V1; spline-varying coefficients can follow once the basic
  interaction contract is characterized.

Restricted cubic splines should use an explicit, deterministic quantile-knot policy. Start with four
degrees of freedom and store the probabilities in the specification. Resolved knot values belong in
fit artifacts/diagnostics so replay is inspectable.

Polynomial and spline choices are not rungs toward truth. They are alternative assumptions and later
belong in a sensitivity comparison. Hierarchy is enforced: a quadratic includes its linear term, and
an interaction includes the corresponding main effects.

## Response-family compatibility

Declared variable support determines which response specifications are admissible; it does not reveal
the DGP's true coefficients or effect shape.

Initial compatibility:

| Declared outcome | Compatible fitted response models |
|---|---|
| binary | Bernoulli/logit |
| continuous, real-valued | Gaussian/identity |
| count | Poisson/log (PPML semantics) |
| strictly positive | Gamma/log; Gaussian/identity as an explicit sensitivity model |
| proportion | Bernoulli/quasi-binomial-style mean model once implemented; Gaussian/identity only as an explicit sensitivity model |
| semicontinuous | two-part with identity or log amount; unconstrained Gaussian only as an explicit baseline sensitivity model |
| ordinal | dedicated ordinal model is required; do not silently call ordered integers Gaussian in the final system |

Open product decision: whether positive/semicontinuous examples initialize to the smallest
support-respecting family or preserve unconstrained OLS as a deliberately loud baseline. Either way,
the resolved choice must be visible and saved; examples must not silently pin the family that generated
their data.

## One UI component

Normal mode gets one compact **Outcome model** summary. Demo mode does not expose estimator controls.

```text
Outcome model for Recovery in Dose → Recovery
Response     Gaussian mean · identity
Dose         quadratic
Severity     linear
Effect       constant across Severity
                                      [Change model]
```

`Change model` opens one editor with three coordinated sections, not three unrelated controls:

1. **Outcome response** — compatible family/link choices, requirements, and refusal reasons.
2. **Predictor shapes** — one row for the exposure and one row per adjustment variable. Each row
   independently chooses its basis. Bulk actions such as “all adjustment terms linear” resolve into
   explicit rows.
3. **Effect heterogeneity** — constant effect or explicit named modifiers. A modifier row states both
   which exposure→outcome term it modifies and its own basis.

The terms may reuse the existing edge-function labels and small function glyphs. They should not open
the DGP edge editor or look like edits to causal structure. Selecting a graph node/edge may focus its
corresponding row in the outcome-model editor, with a clear “Analysis model for X → Y” heading.

Do not build a second mini graph in V1. The term list is enough.

## Estimator and engine boundaries

Keep five layers separate:

1. causal question/estimand;
2. outcome-model specification;
3. outcome-model fitting engine;
4. treatment/GPS model;
5. causal estimator (g-computation, AIPW, IPW, etc.).

Today `OutcomeLearnerId` mixes response family, interactions, and engine size (`two_part`,
`ols_interactions`, `gam`, `forest`). Replace it with:

- a compositional `OutcomeModelSpec` describing the statistical assumption;
- a fitter registry describing engine capabilities;
- estimators depending only on the prediction contract.

The fitted result should expose more than a bare closure:

```ts
type FittedOutcomeModel = {
  spec: OutcomeModelSpec;
  predict(row, assignment): number; // always on the natural outcome-mean scale
  diagnostics: ModelDiagnostic[];
  resolvedTerms: ResolvedTerm[];    // columns, knots, reference levels
};
```

G-computation and AIPW consume the same `predict`. The dose-response chart consumes the exact same
standardized predictions; it must not independently refit a second regression. GPS-IPW remains driven
by a separate treatment model, and the oracle remains a DGP re-simulation. Changing the outcome model
must not change either of those rows.

## Migration from the current systems

Introduce adapters before deleting anything:

| Current setting | Normalized specification |
|---|---|
| `ols` | compatible basic response; canonical exposure term; all numeric adjustment terms linear; no modifiers |
| `ols_interactions` | the above plus the currently implied treatment×covariate modifiers |
| `two_part` | two-part response, log amount; shapes carried separately |
| `two_part_identity` | two-part response, identity amount; shapes carried separately |
| `ppml` | Poisson/log response; shapes carried separately |
| `gamma_log` | Gamma/log response; shapes carried separately |
| `two_part_identity_interactions` | two-part identity plus explicit modifier terms |
| `CovariateBasis` | expand its one global value into one explicit basis per numeric adjustment term |
| continuous `linear`/`quadratic` | exposure→outcome term basis |
| planned `gam`/`forest` | fitting engine/capability, not response-family rungs |

Existing state remains readable during migration. New writes use only the normalized spec. Delete the
legacy IDs and controls only after binary-treatment, continuous-dose, and what-if paths all consume the
new contract.

## Implementation sequence

The new UI should remain on the working branch until response, per-predictor shape, and explicit
heterogeneity are all represented. Do not ship another partial selector.

### Phase 0 — lock characterization

- Preserve the existing parity/golden tests for the binary and continuous linear paths.
- Add small DGP fixtures isolating: nonlinear dose only; C1 quadratic with C2 linear; quadratic
  modifier on X→Y; response-family support; and a term without a matching direct DAG edge.
- Record the current prototype behavior as migration coverage, not as the desired type design.

### Phase 1 — types, normalization, persistence

- Add `OutcomeModelSpec`, basis/response/term types, validation, and canonical ordering.
- Add document+pair-scoped analysis-model state and include it in workspace/share serialization.
- Normalize categorical terms and explicit per-variable numeric terms.
- Add compatibility/refusal results; never silently fall back to another family or basis.
- Implement legacy-setting → normalized-spec adapters.

### Phase 2 — one parametric design-matrix builder

- Build one reusable term compiler for indicator, linear, quadratic, and restricted-cubic-spline bases.
- Compile main effects and explicit modifier terms with hierarchy enforced.
- Fit the existing Gaussian, Bernoulli, PPML, Gamma, and two-part response models through that compiler.
- Return `FittedOutcomeModel` with resolved columns/knots and prediction on the natural mean scale.
- Remove family-specific duplicated formula construction as each fitter migrates.

### Phase 3 — estimator consolidation

- Route binary outcome regression/g-computation and AIPW through `FittedOutcomeModel.predict`.
- Route `analyzeContinuousEffect` through the same contract.
- Make the continuous chart use the comparison's standardized prediction curve rather than fitting in
  `doseResponse.ts` again.
- Confirm that outcome-model changes leave GPS-IPW, treatment diagnostics, and oracle simulations fixed.

### Phase 4 — unified editor

- Replace the continuous two-card prototype with the compact summary + coordinated editor.
- Replace the global confounder-basis picker with per-adjustment-term rows and a bulk convenience.
- Replace the binary ladder with the same component; planned engines may be shown separately from
  response and shape rather than as disabled family rungs.
- Connect graph selection to the corresponding model term without modifying graph/DGP objects.
- Keep exactly Demo and Normal modes.

### Phase 5 — sensitivity and diagnostics

- Add compare-forms output that holds response/other terms fixed while varying one declared dimension.
- Show curves/contrasts together; do not choose a winner from the DGP oracle.
- Surface support violations, impossible predictions, residual structure, and cross-fitting requirements
  as diagnostics that explain model limitations without claiming a more flexible form is truer.
- Add GAM/forest only after their inference contract is valid; a plug-in forest must not masquerade as
  valid AIPW/DML inference.

### Phase 6 — cleanup

- Remove `OutcomeLearnerId`, `ContinuousOutcomeModelId`, and global `CovariateBasis` from active state.
- Remove the old ladder and selector CSS/components.
- Remove parallel outcome regression code and any chart-local model state.
- Update architecture docs, public types, examples, and share migrations.

## Verification gates

Automated:

- exact parity for normalized legacy linear models;
- family × exposure-basis × per-covariate-basis × modifier matrix tests;
- C1 quadratic/C2 linear recovery without changing C2's compiled columns;
- modifier tests distinguish `g(C)` from `h(X,C)`;
- chart g-computation curve equals the estimator's curve (no duplicate fit);
- GPS-IPW and oracle invariant under outcome-model changes;
- pair/document isolation with multiple outcomes;
- serialization round trips and legacy migrations;
- support-incompatible models refuse with a typed reason;
- full typecheck, test suite, and production build.

Manual dogfood:

1. Linear confounded dose example: linear and quadratic/spline sensitivity should be nearly identical.
2. Curved dose example: linear misses; quadratic/spline follows the adjusted curve.
3. Two confounders: set C1 quadratic and C2 linear; switching C1 must not silently change C2.
4. Effect modification: adding quadratic C on `X→Y` changes subgroup curves while the main C→Y term
   remains separately visible.
5. Multiple outcomes: Y1 and Y2 retain independent response/term specifications.
6. Positive, count, binary, and semicontinuous outcomes: only compatible families are normally offered,
   and predictions/contrasts are reported on the natural outcome scale.
7. Missing support: richer outcome shape does not remove or soften the positivity warning.

## Explicit non-goals

- No automatic selection of the model that best matches the authored DGP.
- No third app mode beyond Demo and Normal.
- No universal “more flexible is better” ladder.
- No storing fitted-analysis assumptions inside causal graph or DGP provenance.
- No coupling the outcome model to the GPS/treatment model.
- No second outcome-model graph in V1.
- No nonparametric learner until cross-fitting/inference is implemented coherently.

## Decisions now fixed

- One compositional system replaces the binary ladder, global covariate basis, and continuous prototype.
- The system mirrors node / edge / node-on-edge DGP grammar but keeps analysis state separate.
- Predictor shape is per term: C1 may be quadratic while C2 remains linear.
- Dose shape, confounder shape, and modifier shape are designed together.
- Response family/link is coordinated in the same editor.
- One fitted prediction contract feeds the curve, g-computation, and AIPW.
- Pair-scoped persistence is required for multiple outcomes.

## Implemented decisions

1. Positive and semicontinuous outcomes initialize to a support-respecting response; unconstrained
   Gaussian remains an explicit sensitivity option where compatible.
2. V1 permits multiple simultaneous named modifiers.
3. Restricted cubic splines ship in the first editor and use stored deterministic quantile probabilities.
4. Ordinal and unordered categorical outcomes explicitly refuse model-based estimation until a dedicated
   response model exists; they are never silently treated as Gaussian integers.
