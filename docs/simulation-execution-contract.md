# Simulation execution contract and prepared-DGP runway

Status: internal contract for Track A. A2′ now moves current model interpretation into an internal
`prepareDgp` without changing execution semantics. Public names remain unchanged until the later public-types
pass.

Post-Track-A target: the accepted replacement B2 architecture in
`docs/dgp-authoring-resolution-architecture.md` inserts `resolveDgp` before preparation and separates the
persisted graph, data attachments, DGP intent, run scenario, and materialization. The sections below document
the current schema and delivered executor semantics until that migration lands. After cutover,
`prepareDgp` consumes scenario-independent `ResolvedDgp`; it no longer owns fit binding, runtime dataset
registration, provenance, overrides, or selections.

## One semantics, several backends

The engine has one data-generating process. A scalar/debug executor, an optimized JavaScript batch executor,
and a specialized analytic solver may schedule or store work differently, but they must consume the same
prepared semantic plan. A backend may decline a model with a reason. It may not reinterpret replay,
interventions, response families, or edge forms.

The current term "compiled" means a JavaScript plan of numeric indices and closures; it is not generated
code, WASM, or native compilation. The target layers are:

1. authored `GraphModel + SimulationSpec`;
2. backend-neutral, inspectable `PreparedDgp` semantic IR;
3. a run scenario containing seed, selections, realization policy, interventions, and root providers; and
4. scalar, JavaScript-batch, or analytic execution/lowering.

Keeping the semantic IR free of backend-only closures leaves room for a future packed-opcode/WASM lowering,
worker transfer, structural caching, and cheap repeated intervention scenarios.

## Value-source precedence

For every node and row, the first available source wins:

1. **Dynamic intervention** — a row-aware strategy assignment.
2. **Hard `do()` override** — the static value in `SimulationSpec.overrides`.
3. **Joint/root provider** — for example, a coupled copula-block draw.
4. **Authored source** — replayed dataset cell, ordinary root distribution, or structural equation.

Dynamic interventions and joint/root providers are distinct executor inputs. A root provider is not smuggled
through the intervention callback: that convention forces the provider to know how to yield to hard `do()`
and makes precedence backend-dependent.

Values supplied by an intervention, hard override, or root provider are canonicalized through the prepared
variable's support rule before descendants see them. Today that means binary values become 0/1, counts become
nonnegative integers, and ordinal/categorical values become valid level indices. Policies for positive,
proportion, and semicontinuous off-support interventions remain a separate explicit decision; no backend may
invent its own clamp.

## Realization policies

The conceptual `forceDraw` flag has two named policies:

- **Representative** respects the node's expected-value/sample display setting. It produces a plug-in
  structural trajectory for the UI. In a nonlinear DAG it is not generally `E[Y]`.
- **Stochastic** realizes every stochastic response and is used for population Monte Carlo simulation.

Both policies use the same source precedence, predictor construction, replay classification, link, and
response-family definition. They differ only at explicit realization points.

## Replay

A replayed node's value is the selected dataset cell. Replay bypasses the node intercept, other structural
parents, interactions, noise, gate, link, and response-family sampling. The cell may receive only the same
support canonicalization applied to an already-realized value.

The first behavior-neutral A2 preparation must encode current behavior exactly while flagging ambiguous legacy
forms. In particular, the current engine treats lookup-plus-interaction as structural rather than replay,
allows absorbing contributions to affect binary replay, chooses the last encountered lookup when several are
present, and handles parallel edges through `directedParents` plus first-edge lookup. Those are migration traps,
not semantics to change accidentally while replacing graph scans with adjacency arrays. Each needs a separate
characterization/decision before canonical execution adopts the target replay rule.

## Conditioning

Conditioning changes which forward rows represent the target population; it does not create a second DGP.

- Rejection sampling matches conditions after a canonical stochastic row is drawn.
- Guided root/noise proposals may replace a particular random draw and return a log weight.
- Response-family realization still occurs in the canonical evaluator after a proposed root/noise value.
- Analytic conditioning is an explicit specialized backend and must report why it declines.

## Seed domains and ordering

The existing seed partitions are compatibility behavior:

- representative trajectory: `seed || 1`;
- ordinary empirical population: `(seed || 1) ^ 0x9E3779B9`;
- intervened/dynamic population: `(seed || 1) ^ 0x45D9F3B`.

Joint-root draws consume the applicable stream in their current order. A2-A5 preserve exact draw counts and
row-major ordering, guarded by the raw-sample and RNG-tail parity tests.

Higher-throughput node-major, chunk-parallel, SIMD, GPU, or WASM execution will eventually conflict with an
order-dependent PRNG stream. A counter-based random source addressed by `(seed, scenario, sample, node, draw)`
is the likely escape hatch, but adopting it is a separately versioned compatibility change with explicit golden
movement—not part of preparation.

## Result-field meaning until the public-types pass

- `nodeStates[id].empirical.mean` is the weighted population estimate from empirical draws.
- `nodeStates[id].value` and `.observed` are the scalar chosen for display: the representative trajectory in
  an ordinary run, or the empirical mean for a population-only dynamic/intervened run.
- `SimulationResult.values` should mirror those display scalars by node.

There is one known legacy divergence: `runIntervenedEmpiricalSimulation` currently places the last simulated
row in `SimulationResult.values` while its node-state scalar is the empirical mean. A2 records this; A3 should
correct it deliberately with a contract test. A2's first behavior-neutral preparation commit must not change it
incidentally.

## Prepared-DGP boundary

`prepareDgp(graph, spec)` owns static interpretation:

- runtime dataset registration and resolved lookup handles;
- active directed-edge filtering, diagnostics, topological order, and cycle failure;
- normalized graph nodes, variable models, node mechanisms, edge mechanisms, and selections;
- stable node/edge indices and incoming regular, absorbing, lookup, and copula-source edges;
- authored root/replay/structural classification and override support canonicalizer;
- prepared copula status, membership, marginals, and inert-block reasons; and
- backend capability results with reasons rather than unexplained `null` fallbacks.

Prepared structure must be reusable when only overrides, selections, seed, sample count, realization policy,
or a dynamic strategy changes. This matters for dose-response/oracle grids, which currently rerun complete
normalization, compilation, representative simulation, analytic probing, and result assembly for every dose.
The first API may still accept the whole spec, but its types and cache/signature boundaries must separate
structural facts from scenario facts.

Preparation does not own RNG instances, sampled values, contribution traces, accepted/rejected rows, weights,
dynamic callbacks, root-provider draws, or `SimulationResult` assembly.

## A2′ consolidation delivered

A2′ is the behavior-neutral organizational subset of the original sequence:

1. Internal `PreparedDgp`, `PreparedNode`, and `PreparedEdge` record normalized current facts.
2. One preparation path owns datasets, active graph/diagnostics/order, indices, selections, sample count, and
   copula status/preparation.
3. Representative, interpreted, conditioned empirical, optimized-plan, and analytic paths consume the same
   prepared node and incoming-edge facts.
4. A shadow test independently recomputes the legacy derivations, including the known replay and parallel-edge
   traps; raw-row/RNG parity and the full golden suite guard execution.

This pass intentionally contained no caching, batching, worker/RNG redesign, packed lowering, benchmarking,
or other performance work. A4′/A5 have since added capability/decline results; scenario separation remains
later work. A3 delivered the explicit root-provider seam and canonical scalar evaluator.

## A3 canonical evaluator delivered

`evaluatePreparedNode` is now the one scalar definition of:

1. `dynamic intervention > hard override > root provider > authored source` precedence and support coercion;
2. root, replay, and structural-node execution;
3. regular/absorbing edge contributions, interactions, noise, gate, link, and response realization; and
4. optional per-edge contribution tracing.

Representative, conditioned empirical, replay, and dynamic/interpreted execution all call it. Rejection
sampling matches after a canonical row; importance sampling supplies root/noise proposal adapters carrying
their log weights instead of evaluating another structural equation.

Copula draws now enter through a distinct root provider in both scalar and optimized execution. A hard `do()`
therefore wins by construction rather than because a callback knows when to return `null`. This also corrects
source-backed copulas under conditioned scalar execution: their members have structural joint-source arrows,
but still receive their coupled values from the provider.

The optimized runner at the A3 boundary remained a numeric lowering with its own response-family switch.
A4′ removed that duplicate switch while retaining the lowered typed-array execution loop.

## A4′ optimized backend boundary delivered

Preparation now records a backend-neutral response operator for every node. Both the scalar evaluator and
the optimized lowering call the same response-family realization function, including links, count draws,
ordinal thresholds, categorical softmax, absorbing-event composition, replay, and support coercion. The
optimized backend continues to own storage, parent indices, sampler closures, and typed-array access; those
are lowering choices, not competing semantics.

Compiled edge closures now delegate to the canonical edge contribution function instead of reimplementing
selected edge formulas. The old public `compileModel(...): CompiledModel | null` contract remains, while the
internal capability-bearing entry point returns either a compiled model or concrete decline reasons. Full
raw-array hashes and RNG-tail parity remain the compatibility gate. No benchmark, packed layout, batching,
cache, worker, RNG, or WASM work belongs to A4′.

## A5 conditioning/backend boundary delivered

`PreparedDgp.capabilities` records separate decisions for optimized forward execution, linear-Gaussian joint
construction, analytic conditioning, and linear-Gaussian importance sampling. Declines identify the node or
condition and the unsupported feature; numerical singularities return a distinct runtime decline after
static capability succeeds. Existing public `T | null` helpers remain compatibility wrappers.

Rejection still matches completed canonical rows. Guided scalar proposals still adapt only root/noise draws.
The linear-Gaussian joint, analytic conditioning, and linear-Gaussian importance proposal are explicit
specialized backends selected from the prepared capability decisions. Active copula dependence now declines
the joint centrally, rather than relying on separate caller-specific guards.

## Original A2 follow-on sequence

1. Add internal `PreparedDgp`, `PreparedNode`, `PreparedEdge`, capability, and scenario types plus a shadow
   `prepareDgp`. Compare every prepared fact against the legacy derivation; no executor consumes it yet.
2. Route dataset registration, active-graph construction, diagnostics, ordering, indices, normalized models,
   selection normalization, and copula status through preparation. Preserve failure results byte-for-byte.
3. Pass prepared nodes/edges into the scalar loops, removing per-row normalization and graph scans without
   changing evaluation order or formulas. Keep the old loops available to the parity harness until migration
   completes.
4. Make analytic and optimized capability checks consume prepared facts and return decline reasons. Backend
   lowering—not the semantic IR—builds JavaScript closures, typed-array layouts, or future packed opcodes.
5. Benchmark representative small DAGs, dense DAGs, replay, copula blocks, conditioning, dynamic strategies,
   and repeated intervention grids before deleting the legacy preparation paths.

The completion condition is not fewer files. It is that no executor calls node/edge normalization,
`directedParents`, or graph-wide edge search while drawing a row, and no backend independently classifies a
node's semantic source.
