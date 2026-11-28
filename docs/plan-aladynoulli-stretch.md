# Stretch plan: an Aladynoulli-style longitudinal disease generator

Status: **parked design exploration — documentation only** (2026-07-20)

This is deliberately not on the release critical path. It describes a compelling future example and the
platform work it exposes, but no implementation should begin until the release gate below is met and the
scope is explicitly reactivated.

Primary reference: Surbut et al., [A Bayesian framework for longitudinal EHR and genetic
discovery](https://www.nature.com/articles/s41586-026-10780-5), *Nature* (2026). The authors' reference
implementation and documentation are at
[`surbut/aladynoulli2`](https://github.com/surbut/aladynoulli2) and
[`surbut.github.io/aladynoulli2`](https://surbut.github.io/aladynoulli2/).

## Release gate: when this work is allowed to start

This worktree stays docs-only until all of the following are true:

- the current literature-output/provenance work on `canary` is committed and integrated;
- a small, named Nudagitty release has an agreed acceptance checklist and is either shipped or in a release
  candidate that does not depend on this work;
- current example, simulation, build, and essential browser checks are green enough to cut that release;
- the existing `vector` / `time_series` public-type audit has decided whether those names remain, change, or
  are removed; and
- we explicitly choose to activate this plan.

Starting a node-group platform, full Bayesian fitting system, biobank-data integration, or performance
backend does **not** count as a release fix. If the first slice cannot remain a small synthetic example, stop
and re-scope it.

## What the stretch goal actually is

The useful target is not “put the Nature paper in a DAG.” It is an interactive, synthetic, longitudinal
generator in which users can see:

- a person's genetic and baseline profile changing their mixture of latent disease signatures over age;
- each signature carrying a different age-varying pattern of disease risks;
- many disease outcomes being inspected from the same fitted/generative object;
- observation, eligibility, and censoring changing what appears in an EHR sample; and
- the difference between describing the joint data generator, predicting future disease, and asking a
  causal intervention question.

That last distinction is central. The paper is primarily a longitudinal latent-variable and prediction
model. Nudagitty must not turn every computational dependency in it into a causal claim.

## Compact model sketch

For person `i`, signature `k`, disease `d`, and age/time `t`, the published model can be summarized as:

```text
genetics / baseline profile g_i
             │
             ▼
signature logit trajectory λ_i,k(t)  ~ GP(r_k + g_iᵀ Γ_k, Ω_λ)
             │ softmax over k
             ▼
signature membership θ_i,k(t)
             │
             ├──────────────┐
             │              │
             │       signature–disease trajectory
             │       φ_k,d(t) ~ GP(μ_d + ψ_k,d, Ω_φ)
             │              │ sigmoid
             ▼              ▼
       disease probability π_i,d,t = κ Σ_k θ_i,k(t) sigmoid(φ_k,d(t))
                              │
                              ▼
                    disease occurrence / event
                              │
            eligibility · encounters · censoring · selection
                              │
                              ▼
                         observed EHR
```

The mixture is a **mixture of probabilities**. It is not `sigmoid(Σ θφ)`. That is an easy, consequential
implementation error and deserves a characterization test of its own.

This sketch has two kinds of dependency that must remain visibly distinct:

1. **Population/generative dependence:** the model says which tensors are used to generate or predict
   another tensor.
2. **Causal dependence:** an authored scientific claim about what would change under intervention and what
   adjustment identifies an effect.

A latent signature can summarize shared ancestry in a statistical generator without being a manipulable
causal mediator. Likewise, a PRS association, prediction AUC, or inverse-probability correction for sample
selection is not automatically a causal treatment effect.

## What Nudagitty gains for users

The example is worthwhile only if it gives users capabilities that a static reproduction of a paper figure
does not:

- **Many outcomes, one navigation model.** Pick a disease, age, horizon, patient/profile, or population
  summary without pretending there is one privileged outcome node.
- **Longitudinal intuition.** Scrub age and watch both signature membership and disease risk change, instead
  of reading fifty repeated scalar nodes.
- **Model-versus-causal honesty.** See which connections are generative, which are observation/selection,
  and which (if any) are authored causal assumptions.
- **Selection intuition.** Compare the target population with an observed EHR sample and see what weighting
  is correcting.
- **A bridge from a paper to a question.** Move from “what did the latent model learn?” to “what prediction,
  association, or causal question can this object answer?” without mixing their evidence.

## Architectural conclusion

This should not be represented by expanding every `patient × signature × disease × time` cell into a graph
node. Nor should `time_series` be treated as a magic scalar node type. The missing primitive is a
**group/plate with indexed values and transforms**.

Provisional conceptual types (not a proposed public API yet):

```ts
type Dimension = {
  id: "patient" | "signature" | "disease" | "time" | string;
  size: number;
  labels?: string[];
};

type PlateValue = {
  dimensions: string[];       // e.g. ["patient", "signature", "time"]
  support: "real" | "probability" | "binary";
};

type PlateTransform =
  | { kind: "linear_projection"; contract: "np,pk->nk" }
  | { kind: "gaussian_process"; axis: "time"; kernel: GpKernelSpec }
  | { kind: "softmax"; axis: "signature" }
  | { kind: "sigmoid" }
  | { kind: "weighted_sum"; axis: "signature" }
  | { kind: "bernoulli_draw" };
```

The contraction strings above are illustrative, not a commitment to expose `einsum` syntax to users. A
serialized model needs named dimensions and shape validation; an execution backend may lower the same
operations to tight typed-array loops.

### Purpose belongs to the document/question, not `GraphKind`

`GraphKind` currently describes graph syntax (`dag`, `pag`, `mag`, and so on). Overloading it with
`generative` or `predictive` would confuse two axes. A future document-level intent should instead resemble:

```ts
type ModelPurpose = "causal" | "generative" | "predictive";

type QuestionPurpose =
  | { kind: "causal_effect"; exposure: TargetRef; outcome: TargetRef }
  | { kind: "association"; predictor: TargetRef; outcome: TargetRef }
  | { kind: "prediction"; outcome: TargetRef; landmark: number; horizon: number }
  | { kind: "generator_inspection"; target: TargetRef };
```

A document may support several questions, so this is not a replacement for the multi-target selector. It is
a guard against sending every target pair through a causal-effect renderer.

### Groups are not the existing value types

The current public vocabulary includes `vector` and `time_series`, but core simulation largely assumes one
number per node per row. Grouping and indexing are orthogonal:

- a scalar-valued variable may repeat over time;
- a vector of PRSs may be constant over time;
- a matrix of disease risks may repeat over patients and ages; and
- one group may expose a scalar slice to an existing plot or causal analysis.

Therefore the public-types pass must precede implementation. We should not assign accidental semantics to
the existing labels merely because their names look convenient.

### Observation is a layer, not a fitted causal edge

Eligibility, encounters, right censoring, and dataset inclusion determine which generated events are
observed. They need an explicit observation/risk-set layer. This also gives provenance a clearer job:

```text
structural assumption       authored causal relation, if the example makes one
generator parameter         authored or fitted model quantity
latent realization          simulated, not observed
observed field/event        replayed or emitted through the observation process
derived estimate            calculated from an analysis method
```

“Fitted” must identify both the source dataset and what was fitted. A fitted GP trajectory is not the same
thing as a fitted causal edge; a replayed EHR row is not a generated population draw.

## Recommended interaction design

Keep the app's existing two output modes: `demo` and `normal`. Do not invent a third mode for structured
models.

The default canvas should be a compact, boxless plate diagram rather than hundreds of nodes:

```text
[genetics + baseline] → [K signature trajectories over age]
                              │
                              ▼
                    [D disease trajectories]
                              │
                              ▼
                 [events observed through EHR]
```

Each plate can expand to one meaningful slice:

- one patient/profile across age;
- all signatures at one age;
- one signature across diseases and age; or
- one disease across profiles and age.

The target browser should be shared by graph and outputs:

```text
Disease: [ASCVD ▾]   Landmark age: [55]   Horizon: [10 years ▾]
View:    [person/profile ▾]                Population: [target ▾]
```

Useful output blocks, ordered through the existing semantic output document rather than hard-coded card
positions:

- signature-membership trajectories over age;
- disease-risk trajectories and landmark/horizon predictions;
- a signature × disease matrix at the selected age;
- an event raster or compact incidence view;
- target-population versus observed-EHR selection comparison; and
- method/evidence panels appropriate to the selected question.

Published results should not be forced onto one comparison axis. Model recovery (ARI/NMI), parameter
stability under selection correction, and disease-prediction AUC answer different questions and belong in
separate panels with their design and denominator visible.

## Staged implementation after activation

### Phase 0 — preserve the boundary

- Keep this worktree documentation-only.
- Finish the release and public-type audit.
- Decide whether the first user story is trajectory exploration or parameter recovery. Recommendation:
  **trajectory exploration first**; it is more legible and does not require pretending the browser is a
  Bayesian workstation.

### Phase 1 — a clean-room miniature generator

Build a deterministic, synthetic fixture from the equations in the paper, not from the authors' source
code or restricted data. A useful browser-scale starting configuration is:

```text
N patients    2,000–10,000
K signatures  3–5
D diseases    8–20
T ages        25–50
P PRSs        2–5
```

Start with authored parameters and generate:

1. `λ` trajectories from a small GP sampler;
2. `θ = softmax(λ)`;
3. authored or GP-drawn `φ` disease trajectories;
4. `π = κ Σ θ sigmoid(φ)`; and
5. Bernoulli events plus an explicit observation/risk-set process.

The first deliverable is a core fixture and parity oracle, not a general plate editor. The UI may initially
load the fixture read-only as a WIP example.

### Phase 2 — plate rendering and target navigation

- Add internal dimension/shape metadata and plate validation.
- Render collapsed groups, selected slices, and provenance without materializing cells as graph nodes.
- Reuse the existing multi-exposure/multi-outcome target concept; generalize a target reference so it can
  include dimension selections such as disease and landmark time.
- Add the trajectory, matrix, event, and selection views above.

### Phase 3 — recovery and selection demonstrations

- First infer only a deliberately narrow subset, such as a person's signature logits given known `Γ` and
  `φ`, or compare known parameters with a stored fitted result.
- Then add a small synthetic parameter-recovery benchmark if it provides a clear user lesson.
- Add a deliberately biased observation process and show unweighted versus inverse-probability-weighted
  recovery. Label it as correction for the specified selection model, not a universal causal adjustment.

Full MAP/MCMC reproduction of the paper is not required for this example to be valuable and should be a
separate proposal.

### Phase 4 — measured performance work

The initial implementation should use the simplest backend that satisfies an agreed interaction budget.
Only profile-driven bottlenecks graduate to a faster backend.

Likely low-risk first choices:

- seeded RNG streams partitioned by parameter block and realization purpose;
- contiguous typed arrays with a documented layout, e.g. patient-major `λ[N,K,T]` and `π[N,D,T]`;
- tensor operations lowered once during preparation, with no graph scans inside sample loops;
- a worker that returns display summaries or selected slices rather than cloning every tensor; and
- canonical binary hashes for large-array parity, with first-mismatch diagnostics when hashes differ.

Possible later backends include WASM/Rust, optimized linear algebra, or GPU kernels. None should be selected
before a browser benchmark identifies the slow operation and data-transfer cost.

## Preliminary execution shape

This is a possible internal decomposition, deliberately separate from current scalar `PreparedDgp` until
we know whether a shared lowering is genuinely useful:

```text
StructuredModel
    dimensions + named tensors + provenance
             │
             ▼
prepareStructuredModel()
    shape checks · operation order · kernel factors · typed layouts
             │
             ▼
PreparedStructuredModel
       ├─ generate(seed, requested slices)
       ├─ summarize(target selector)
       └─ inspect(operation / tensor / provenance)
```

Do not bolt tensor-shaped closures into `PreparedDgp` solely to claim unification. The semantic contract can
be shared—explicit sources, preparation, scenarios, deterministic seeds, provenance—even if the scalar DAG
executor and structured tensor executor initially remain separate backends.

## Characterization and acceptance tests

Before fitting anything, the miniature generator needs tests that make its semantics hard to accidentally
change:

- identical seed and prepared model produce identical array hashes and identical next-RNG sentinels;
- `Σ_k θ_i,k,t = 1` within tolerance for every checked cell;
- every disease probability lies in `[0, 1]` and events are binary;
- the implemented mixture equals `κ Σ θ sigmoid(φ)` and demonstrably differs from
  `κ sigmoid(Σ θφ)` on a discriminating fixture;
- GP samples have the requested shape, time ordering, marginal scale, and empirical covariance trend;
- disabling genetics removes the `gᵀΓ` shift without changing unrelated RNG domains;
- censoring and risk-set logic never emits an observed future event after observation ends;
- landmark prediction uses no post-landmark input;
- core and worker executions agree by canonical array hash, then report the first value/index on mismatch;
- a small known-signature fixture recovers labels up to permutation; and
- selection weighting moves a biased synthetic sample toward the known target under a correctly specified
  selection model.

Manual browser checks should accompany those assertions:

- stronger genetic loading visibly shifts the intended signature trajectory;
- signature memberships trade off rather than all rising together;
- choosing a new disease changes the outcome view without replacing the model or resetting the selected
  profile;
- changing landmark age never reveals future observations;
- target and observed populations visibly diverge under selection and converge after valid reweighting; and
- collapsed plates remain understandable at phone and desktop widths.

The paper's published simulation and empirical numbers—such as its reported clustering recovery,
selection-correction stability, and ASCVD prediction results—are literature reference points, not golden
thresholds for our smaller clean-room example.

## Licensing and data boundary

The Nature paper is openly readable, but its participant-level datasets are governed by their respective
data custodians. The linked reference repository carries the
[MGB Source Available License 1.0](https://github.com/surbut/aladynoulli2/blob/main/LICENSE), which permits
specified research use but restricts distribution of modifications. Its README badge is not a substitute
for reading that license.

Accordingly:

- implement from the published mathematical description and our own design, clean-room style;
- do not copy, adapt, vendor, or redistribute the authors' source code, parameters, or repository data;
- use synthetic disease names and parameters unless a clearly redistributable aggregate artifact has been
  reviewed separately;
- cite the paper and distinguish our miniature from a validated reproduction; and
- require an explicit licensing review before incorporating any artifact from the reference repository.

## Decisions to make when we unpark it

1. Confirm the first story: recommended **explore trajectories**, not “fit the paper in your browser.”
2. Choose the smallest disease/signature vocabulary that teaches the mixture without mimicking protected
   data.
3. Decide the internal structured-model boundary after the public-type audit; do not expose the provisional
   types above as API.
4. Define one interaction-time and memory budget on representative phones and laptops.
5. Decide whether phase 1 is read-only forever or earns a minimal plate editor after user testing.

Until those decisions and the release gate are satisfied, the correct next action is to ship Nudagitty—not
to implement this plan.
