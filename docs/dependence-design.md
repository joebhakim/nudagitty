# The dependence layer — a redesign

**Status: BUILT (Phases 0–4, 2026-07).** Commits `8374108`→`47ae249`, 483 tests, golden intact. Written
after the copula layer's third silent-wrongness bug in a week; every number is measured, not asserted.

| phase | commit | what shipped |
|---|---|---|
| 0 | `8374108` | golden net sees the JOINT (jointFingerprint + mutation test) |
| 1 | `3f67216` | one marginal substrate (marginalQuantile) — exact atoms, no degenerate constants |
| 2 | `48ccd1b` | 3 correctness bugs (analytic-joint guard, loud inert block, moderator floor) |
| 3 | `c7e1b18` | **the copula's latent is a real node** — identification sees it; the 235% bias dies |
| 3b | `ed4808c` | one-factor engine retired → Gaussian-vine preset; `λ²+sd²=1` trap gone |
| 4 | `12ec7d9`, `47ae249` | fit-from-data + provenance + the dependence ladder + /dependence.html |

The one thing NOT done: exact Markov structure (§6.1) — the single-latent approximation was accepted
deliberately (conservative, never anti-conservative). Everything below is the original design writeup.

---

## 1. Why this needs a redesign and not three patches

The app has **three** dependence mechanisms, presented behind **one** cloud glyph labelled *"shared hidden
causes"*. They have different capabilities, different bugs, and — the part that matters — **different
meanings**:

| | (A) **Vine / `CopulaBlock`** | (B) **One-factor loading** | (C) **Plasmode replay** |
|---|---|---|---|
| spec lives in | `simulation.copulaBlocks` | node `combiner: "copula_marginal"` + edge coefficient λ | `table_lookup` edge |
| is there a latent? | **no** — it is a joint over roots | **yes** — a real DAG node | **yes** — the row index, and it is the real one |
| families | independence / gaussian / frank / clayton / gumbel, + rotations, + mixtures, + moderated τ | **Gaussian only, rank-1** | n/a — nonparametric, exact |
| works in which sim paths | **empirical only** | all | all |
| marginal map | `buildDistributionQuantile` (12 kinds) | `inverseMarginalCdf` (**7 of 12**; 5 silently degenerate) | none — the cell *is* the value |
| authored / fitted | authored only | authored only | it *is* the data |
| examples using it | 6 | 3 | 7 |

Three mechanisms, sixteen examples, one glyph. That is the whole problem in one line.

---

## 2. What is actually broken (measured)

### 2.1 THE BIG ONE — a copula creates confounding the DAG cannot see

**A copula coupling is a latent common cause.** `U → X1`, `U → X2`. So it opens backdoor paths. But
**nothing in `analysis.ts` or `adjustment.ts` ever reads `copulaBlocks`** — the identification layer does not
know the coupling exists.

Measured on `X1 → T`, `X2 → Y`, `T → Y` with a Gaussian coupling on (X1, X2). Neither X1 nor X2 is
individually a confounder, so the DAG correctly reports *no backdoor path* — and is **wrong**, because the
true graph is `T ← X1 ← U → X2 → Y`:

| | τ = 0 | **τ = 0.8** |
|---|---|---|
| DAG's minimal adjustment set | `[]` | **`[]` — unchanged** |
| truth (`do`-oracle) | +1.000 | **+1.000** |
| naive / crude | 0.956 | **+3.352** |
| **AIPW**, using the DAG's set | 0.956 ✓ | **+3.352** ✗ |
| adjust `[X1]` instead | — | **+1.027** ✓ |
| adjust `[X2]` instead | — | **+1.001** ✓ |

**A 235% bias, every estimator inheriting it, and the structural diagnosis saying "no confounding".** The fix
is one line of adjustment away and nothing tells you. Fully reachable: X1 and X2 are both root covariates, so
the Couple tool coupling them is a supported action.

**And it is broken in the other direction too.** A hand-drawn bidirected edge (`↔`) is read by `analysis.ts`
for d-separation but **dropped by the simulator** (`core.ts`: *"Simulation ignores non-directed edges"*). So
`↔` warns you about a bias the DGP does not have, and a copula gives you a bias the DAG does not warn about.
They are exact mirror images.

There are **three unreconciled representations of "these two share a hidden cause"**:

| representation | engine sees it | identification sees it |
|---|---|---|
| a `bidirected` GraphEdge (`↔`) | ❌ | ✅ |
| a copula-block Tree-1 edge | ✅ | ❌ |
| a real latent DAG node (one-factor source, plasmode row index) | ✅ | ✅ |

Only the third is coherent. **This is the deepest issue in the layer**, and §4 resolves it.

### 2.2 The marginal substrate is duplicated, inconsistent, and incomplete

Two independent `u → marginal` implementations that disagree:

| marginal | vine — `buildDistributionQuantile` | one-factor — `inverseMarginalCdf` |
|---|---|---|
| normal / lognormal / uniform / exponential / laplace / constant | ✅ | ✅ closed form |
| bernoulli | ✅ (one fractional band, rescued downstream) | ✅ exact |
| **poisson** | ✅ | ❌ **returns λ — a constant** |
| **gamma / beta / student_t** | ✅ | ❌ **returns the mean — a constant** |
| **categorical** | ✅ | ❌ **returns 0** |

A one-factor copula covariate with a Gamma marginal is a **degenerate constant**. Not a capability tradeoff —
a bug.

But the vine has the same disease one level down: `quantileSorted` **interpolates**, so a vine-coupled `count`
node emits **fractional counts** and a `categorical` node emits **fractional level indices**.
`coerceVariableValue` rescues **binary only**.

And neither path knows `semicontinuous` (the two-part gate) or `ordinal` (cumulative-logit thresholds) exist:
the `copula_marginal` branch is the **first statement** of `finalizeNodeValue` and returns before reaching
them; the vine bypasses `finalizeNodeValue` entirely via the block-draw shortcut.

**`buildDistributionQuantile` is the right foundation** — family-complete, cached, empirical-inverse-CDF. It
needs a step (non-interpolating) mode for atomic marginals and a `valueType`-aware coercion.
`inverseMarginalCdf` should be **deleted**.

### 2.3 The single draw and the histogram disagree about the joint

`runSimulation` contains **zero** references to `copulaBlocks`. Coupling enters only via
`simulateEmpiricalDistributions`. So:

- `result.values[id]` — the scalar on each node chip — is drawn **independently from the marginal**.
- `result.nodeStates[id].empirical` — the histogram right beside it — is **coupled**.
- `result.contributions[edgeId]` is computed from the uncoupled draw.

### 2.4 The analytic path can report a conditioning computed from independent roots

`buildLinearGaussianJoint` is called **unguarded** in `core.ts`. For an all-Gaussian, all-linear model with a
copula block it *succeeds*, producing a joint that treats the coupled roots as **independent**. With a
selection condition active, `primaryConditioningMethod` will then pick `"analytic"` and report a conditioning
that is wrong under the copula. (`empirical.ts` guards its own importance path; `core.ts` does not guard the
display path.)

### 2.5 One arrow silently deletes the whole block

`empirical.ts` filters blocks to those where **every** member is parentless. Give any one member a parent and
the **entire block is dropped** — with no diagnostic — while the canvas keeps drawing the couplings and the
Joint Lab keeps showing the τ sliders.

The *restriction* is right (see §4). The **silence** is the bug, and it is the same disease we just cured for
replay: the UI showing a thing the engine is ignoring.

### 2.6 Dependence is never fitted from data

There is no `fitCopula`, no `fitVine`, no τ estimator on a dataset anywhere in core. `coupleMany` hard-codes
`simpleEdge("gaussian", 0.4)`. The CopulaAuthor's Kendall τ readout is computed from the **generated**
samples — it tells you what you authored, not what the data says. **The cloud looks data-learned and is not.**

(The *plasmode* cloud genuinely is the data's joint — but by replay, not fitting. Same glyph, opposite
epistemics.)

### 2.7 Smaller, still real

- `block.depth` is **dead in the engine** — truncation is `edges.length`. It is a UI-only field.
- `Moderation.by` is a **line position**, and `CopulaAuthor.swap` reorders the line **without remapping it** —
  dragging a variable silently re-points every moderator.
- A moderated Clayton/Gumbel can never be negative or independent (`tauLink` squashes to (0.02, 0.98)).
- Archimedean families take `Math.abs(tau)` — a negative τ is silently converted to its magnitude; you must
  use rotation 90/270.

---

## 3. THE GOLDEN NET CANNOT PROTECT THIS REFACTOR

**Read this before touching a line.** `engine.golden.test.ts` snapshots, per example, only:

```ts
nodes[id] = { mean, sd }           // marginals
doContrasts["do(X↑)−do(↓) on Y"]   // causal effects
```

**No correlation. No τ. No covariance. No joint statistic of any kind.** Which makes it simultaneously:

- **maximally brittle** — the vine consumes exactly *d* uniforms per sample from the *shared* RNG stream, and
  the cache deliberately replays that consumption "so the forward pass stays byte-identical". **Any** change to
  how many uniforms are drawn — even one that leaves the distribution identical — desynchronises the stream and
  moves every number in every copula example. A pure refactor will make the net scream.
- **blind to the property we are changing** — set every τ to **0** and the marginals stay exact (NORTA
  preserves them) and the do-contrasts stay exact (g-computation is invariant to the confounder joint — this is
  literally what `copulaBlock.test.ts` asserts). The snapshot moves only in Monte-Carlo noise, which a reviewer
  would plausibly `-u` away.

> **A net that screams at a no-op and sleeps through a regression is worse than no net**, because it trains you
> to `-u`.

**Phase 0 exists to fix exactly this**, and nothing else may start before it.

---

## 4. The design

### 4.1 The principle

> **The joint of the exogenous variables is not a causal claim. It is a nuisance distribution you have to get
> right — and a coupling in it IS a bidirected edge.**

Two halves, both load-bearing:

**(a) Exogenous-only is correct, not a limitation.** A copula says *how the world's covariates happen to
co-vary*. That needs no structural story. Once a variable acquires a parent it is no longer exogenous and its
dependence should come **through the DAG**. So "roots only" stays — it just has to be said out loud instead of
silently deleting the block.

**(b) The `↔` is the structure; the vine edge is the parameter. They are the same object.** This is exactly
the SEM convention — a bidirected edge is correlated exogenous/disturbance terms, parameterised by a
covariance. The copula is that, generalised beyond Gaussian. Therefore:

- creating a coupling **creates a `↔` GraphEdge**, so `analysis.ts` sees the latent common cause and the
  adjustment set is right;
- the `↔` carries the vine edge as its parameter, so the engine sees the dependence;
- deleting either deletes both. **They cannot drift, because one derives from the other.**

That single change fixes §2.1 in both directions: the copula stops creating invisible confounding, and a
hand-drawn `↔` stops warning about a bias the DGP does not have (drawing one now *asks* you to parameterise
it).

### 4.2 The object

```ts
interface Joint {
  id: string;
  nodes: string[];                          // the exogenous variables it governs
  mode:
    | { kind: "independent" }               // rung 0
    | { kind: "copula"; vine: VineSpec }    // rungs 1–4 — the existing engine, kept
    | { kind: "replay"; dataset: string };  // rung 5 — plasmode
  provenance:
    | { kind: "authored" }                  // τ = 0.4 is a GUESS and the UI must say so
    | { kind: "fitted"; dataset: string };
}
```

**The one-factor path becomes a preset, not an engine.** The ρ slider writes an equicorrelated Gaussian vine
(τ = (2/π)·arcsin ρ). There is no λ any more, so the `λ² + sd² = 1` invariant — an invariant split across two
objects that the edge editor let you break silently — **ceases to exist**.

**Provenance is orthogonal to mode.** A Gaussian vine can be authored or fitted. Today the UI cannot tell you
which, and that is the whole of §2.6.

### 4.3 The dependence ladder

Same philosophy as the outcome-model ladder — *smallest hypothesis class by default; climbing changes the kind
of lie, not whether you lie.*

| rung | model | assumes | unlocked by |
|---|---|---|---|
| 0 | independent | nothing co-varies | the honest default with no data |
| 1 | Gaussian, one ρ | one number for every pair; no tails | the teaching slider |
| 2 | Gaussian vine, per-pair τ | rank dependence, symmetric tails | pairs differ in the data |
| 3 | + Clayton / Gumbel / Frank, rotations | tail dependence, asymmetry | the tails are heavier than Gaussian |
| 4 | + mixtures, + moderated τ | dependence varies by regime | evidence it shifts with a covariate |
| 5 | **replay** (plasmode) | nothing — it *is* the data | you have the rows **and never need to perturb them** |

Replay sits at the top for the same reason `forest` does: nonparametric, cannot lie about shape — **and cannot
extrapolate, cannot be tuned, and cannot answer a counterfactual-joint question.** Naming that ceiling is what
makes the ladder honest rather than a recommendation.

### 4.4 Fitting — the missing usage

This is the point of a DGM sandbox and it does not exist: **fit the dependence from the data, then perturb
it.** You cannot do that with replay (all-or-nothing) and you cannot do it with an authored guess (it is not
the data's joint). It is the dependence analogue of "fit the DGP from data", which already exists for edges.

The three missing primitives (all currently trapped in `CopulaAuthor.tsx`, none in core):

1. `pseudoObservations(column)` — empirical `rank/(n+1)`. **Does not exist anywhere.**
2. `kendallB(x, y)` — tie-corrected τ_b, the right estimator with discrete margins. Exists **UI-only**.
3. Fréchet bounds for atomic pairs. Exists **UI-only**, and **binary×binary only**.

Default fit: **Gaussian D-vine, sequential, τ̂_b per pair.** Smallest honest class, mirroring `ols`. Family
selection per pair (AIC shopping) is a rung you climb, not a default — the same argument as the outcome ladder.

---

## 5. The plan

### Phase 0 — Make the net see the joint *(prerequisite; nothing starts before it)*

- Add to `snapshotExample`: pairwise **Pearson ρ** and **Kendall τ_b** over the simulated samples, for every
  pair of root covariates.
- Lift `kendallB` and `pearsonCorrelation` into core (τ_b currently lives in a `.tsx`).
- Verify the net now **fails** if every τ is set to 0. If it does not, it is still blind and Phase 0 is not done.

**Exit criterion:** a τ→0 mutation is caught. This is a mutation test, and it is the only proof the net works.

### Phase 1 — One marginal substrate

- Delete `inverseMarginalCdf`; route everything through `buildDistributionQuantile`.
- Add a **step (non-interpolating)** mode for atomic marginals (bernoulli / poisson / categorical).
- Apply **`valueType`-aware coercion** to block draws — count, ordinal, categorical, not just binary.
- Decide `semicontinuous` / `ordinal` in a copula: support or **refuse with a reason** (the ladder's own
  philosophy — a model declining to describe your variable is an informative answer).

Fixes §2.2 entirely. Expect golden churn (RNG stream); Phase 0 proves the joint survived.

### Phase 2 — Correctness, no new capability

- **Couple the single draw** — `runSimulation` must apply blocks, or the chip and the histogram keep
  disagreeing (§2.3).
- **Guard `buildLinearGaussianJoint`** when a block is present (§2.4).
- **A dropped block becomes LOUD** (§2.5) — same shape as the replay banner: *"adding this arrow removes `age`
  from the shared joint; its dependence with the others now comes only through the DAG."* Ideally, offer to
  cancel the arrow.
- **Remap `Moderation.by` on reorder** (§2.7).

### Phase 3 — Unify: `↔` is the coupling

- A coupling creates/destroys a `bidirected` GraphEdge; the vine edge is its parameter.
- `analysis.ts` / `adjustment.ts` therefore see the latent common cause **for free** — §2.1 dies.
- A hand-drawn `↔` prompts for its parameter instead of silently generating nothing.
- Retire the one-factor engine → an equicorrelated Gaussian vine preset. **Migration:** 3 examples; ρ_ij =
  λ_iλ_j is exactly representable as a Gaussian vine, so the *distribution* is preserved and only the RNG
  stream moves. Phase 0's joint statistics are what prove that.

**This phase re-baselines golden on ~9 examples.** It is a deliberate, reviewed re-baseline with evidence —
not a `-u`. The evidence is: marginals unchanged, do-contrasts unchanged, **joint statistics unchanged within
MC tolerance**, RNG stream moved.

### Phase 4 — Fit the joint, and the ladder UI

- `pseudoObservations` + `kendallB` + a sequential Gaussian D-vine fit.
- `provenance: fitted(dataset)` — and the cloud finally **says** whether it learned or guessed.
- The dependence ladder as a first-class UI, mirroring `OutcomeModelLadder`, planned rungs greyed with a
  Request link.
- A new example: **"the copula creates confounding your DAG can't see"** — the §2.1 probe, promoted. It is the
  best teaching artefact in this whole document.

---

## 6. Open decisions

1. **Do we allow coupling an *unmeasured* root?** Today couplings are restricted to measured root covariates,
   which is the only reason §2.1 is survivable in the shipped examples. Once `↔` is real (Phase 3), coupling an
   unmeasured root is a genuine latent confounder and identification will correctly report it — possibly as
   *unidentifiable*. That is correct behaviour and probably a feature. Confirm.
2. **`semicontinuous` / `ordinal` marginals in a copula** — support, or refuse with a reason?
3. **Multiple blocks.** The engine already supports an array; every writer hard-codes one. Keep the
   simplification, or expose it?
4. **Does replay belong on the same ladder?** It is a different *kind* of object (nonparametric, un-perturbable).
   Modelling it as rung 5 is clean, but it means "climb the ladder" ends somewhere you cannot tune.

---

## 7. What this buys

- The copula stops creating **invisible confounding** (§2.1 — a measured 235% bias today).
- The `↔` stops being decorative.
- Gamma / beta / poisson / student-t / categorical copula marginals **stop being constants**.
- Counts stop being **fractional**.
- The node chip and its histogram **agree**.
- The cloud **says** whether it learned the joint or guessed it.
- And the thing the sandbox exists for becomes possible: **fit the real joint, then ask what if it were
  different.**
