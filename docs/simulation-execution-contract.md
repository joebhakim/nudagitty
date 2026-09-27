# Simulation execution contract

Current code: `packages/core/src/simulation/`. The authoring API is `ModelDocument` (schema 5).
Legacy `GraphModel + SimulationSpec` entry points remain explicit compatibility adapters for
existing estimators and old fixtures.

## Canonical path

`runGraphDocumentSimulation(document, artifacts)` builds scenario providers, validates the
resolved DGP, and calls `runResolvedSimulation`. That function prepares the scenario-independent
`ResolvedDgp`, binds its `ScenarioSpec`, and executes the prepared model. Resolution owns data
bindings, materialized fit parameters and constraints. Preparation owns normalized mechanisms,
active edges, topological order, indices and backend capabilities.

Scenario providers are separate execution inputs because their values depend on the seed,
active source choices and inference artifacts. They do not belong in the structural resolution
cache. `simulation/scenarioSources.ts` composes observed-row, fitted-distribution and factor/run
sources. `distributionSources.ts` owns coherent joint-vector draws; `empiricalSources.ts` owns
empirical block providers. Unavailable active sources produce diagnostics and refuse simulation.

## Source precedence and realization

The scalar evaluator and optimized execution share this order:

1. Dynamic row-aware intervention.
2. Hard scenario override (`do`).
3. Scenario/joint provider.
4. Resolved empirical source, ordinary root distribution or structural equation.

Externally supplied values use the same support coercion before descendants consume them.
Binary, count and categorical coercion is shared; new off-support policies must not be added
independently by a backend. Replay supplies a data cell instead of evaluating an ordinary
structural equation. Legacy preparation retains characterized historical lookup semantics.

Representative realization follows the node's display setting. It is a plug-in trajectory,
not generally the population mean in a nonlinear graph. Stochastic realization draws the
population used by empirical summaries. Both use the same response laws and source precedence.
`nodeStates[id].empirical.mean` is the weighted Monte Carlo mean; the scalar `value` is a display
value. Consumers should use the empirical field when asking about the simulated population.

## Conditioning and backends

Rejection selects completed stochastic rows. Importance proposals replace eligible innovations
and carry log weights into the same evaluator. Analytic linear-Gaussian conditioning is a
specialized backend with explicit capability refusals, including unsupported joint dependence
and variable-bound conditions. Binary condition translation has one owner, `binarySelection.ts`.

The optimized backend is a JavaScript lowering with numeric indices and sampler closures.
It shares edge contribution and response-family implementations with scalar execution. A
backend may decline a model with reasons; it may not reinterpret the model to accept it.

## Reproducibility

Ordinary representative, empirical and dynamic populations retain their existing seed partitions
and draw order. Joint-distribution sources additionally key each row by source ID, scenario seed
and row index. Overriding one member therefore leaves its companions' joint draws unchanged.
Changing the PRNG, evaluation order or stream partition is a separate compatibility decision.

Verification is concentrated in evaluator/execution-contract tests, raw-array and RNG-tail
forward parity, empirical/source contracts, selected golden mechanisms, and the Old Faithful
independent numerical reference. The full suite must pass for precedence or numerical changes.
