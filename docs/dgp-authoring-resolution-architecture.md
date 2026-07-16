# DGP authoring, data, and resolution architecture

Status: accepted design for the replacement Track B2 on 2026-07-16. B2a's internal schema and pure shadow
migration landed as `5bb36c1`, `97541a6`, and `9e57fdb`; B2b projects schema-v2 data plumbing once at the
compatibility boundary. B2c now implements the internal typed recipes, resolution/materialization build, and
concrete `ResolvedDgp`, with a parity-only lowering through the existing engine. B2d–B2f now make
`prepareDgp`, the store, commands, persistence, and the application simulation boundary schema v3. B2g
removed the projection-backed authoring queries and model-text write adapter, made imports and curated
example loading native v3, and quarantined the remaining schema-v2 public computation adapters.

This decision replaces the prototype model in which `table_lookup.enabled`, `metadata.pins`, and
`metadata.authored` jointly and indirectly decide whether a node reads data, generates an equation, is
fitted, or is authored. Those are different concepts. The replacement keeps them in different layers and
deletes the inferred `read | fit | author` node state after migration.

## Decision summary

The persisted document describes authoring intent plus a materialized result. A pure resolver turns that
intent into a concrete `ResolvedDgp`; `prepareDgp` and every simulation backend consume only that resolved
model.

```text
causal graph ───────────────┐
observed-data attachments ──┼─> model intent ─> resolveDgp ─> ResolvedDgp ─> prepareDgp ─> execute
generative sources ─────────┤                         │
equation forms ─────────────┤                         └─ resolution status / materialization
parameter authorities ──────┤
fit recipes + constraints ──┘
```

The graph does not bind columns. A data attachment does not make a node replay. Fitting is not a node mode.
Parameter provenance is not inferred from an enabled edge. Hydration validates and migrates; it does not
silently refit a scientific model.

## D0. Target document boundary

Schema v3 separates durable concerns at the document boundary:

```ts
interface GraphDocumentV3 {
  schemaVersion: 3;
  graph: GraphModel;
  data: DataIntent;
  dgp: DgpIntent;
  scenario: ScenarioSpec;
  materialization: ResolutionMaterialization;
  metadata: DocumentMetadata;
}
```

`DataIntent` owns dataset descriptors, attachments, and deterministic derived columns. `DgpIntent` owns node
sources, equation/mechanism forms, dependence blocks, parameter authorities, fit recipes, and constraints.
`ScenarioSpec` owns seed, selections, hard interventions/overrides, realization policy, and other per-run
choices; changing a scenario never refits the DGP. `ResolutionMaterialization` owns concrete fitted/derived
values and dependency signatures. Analysis/UI metadata does not become a hidden input to resolution.

This replaces the current `SimulationSpec` mixture. Migration may expose compatibility views while callers
move, but schema v3 has one owner for each field. `ResolvedDgp` is structural and scenario-independent; an
execution scenario is supplied after resolution so repeated interventions do not rebuild or refit it.

## D1. Causal structure is independent of parameterization

`GraphModel` continues to own variables, roles, and causal/latent relations. It does not assert that every
edge already has a usable numerical mechanism.

A new structural edge begins unresolved unless the creating operation also explicitly supplies an authored
mechanism. The engine must not activate a default coefficient of `+1` while calling it “not learned.” An
unresolved edge can still participate in identification and adjustment analysis, but a structural generator
that needs it cannot resolve for simulation.

Joint empirical or copula dependence that acts as a latent common cause must remain visible in the graph.
An empirical block using `joint_rows` with more than one member therefore names a latent graph source and has
directed structural arrows from that source to its members. A block using `independent_rows` is source-less:
inventing a shared graph parent there would assert exactly the dependence that the source mode removes. The
numerical draw is supplied by the source block, not by pretending source-relation arrows are ordinary
coefficient-bearing edges.

## D2. Observed data is a separate attachment layer

The target document has a data catalog and explicit node-column attachments. Attachments are addressed by
stable dataset identity plus column name, not by a process-global name and a fragile numeric column index.

```ts
interface DatasetDescriptor {
  id: string;
  name: string;
  legacyName?: string;
  fingerprint: string | null;
  rowOrderFingerprint: string | null;
  columnFingerprints: Record<string, string>;
  storage: "builtin" | "carried" | "session";
  data?: CovariateDataset;
}

interface ColumnAttachment {
  id: string;
  nodeId: string;
  datasetId: string;
  column: string;
}
```

The attachment layer is used by fitting, diagnostics, observed plots, estimators, and empirical generators.
It never decides a node's simulation source. A fitted outcome retains its response-column attachment without
retaining a disabled simulation edge solely as a lookup handle.

Dataset fingerprints are part of persisted dependency identities. Runtime registries may locate session
assets, but never determine correctness. Document-carried data wins when present.

The catalog records a row-order identity and per-column content fingerprints in addition to the full-asset
fingerprint. Fit and empirical-source signatures depend on the rows and columns they actually consume, so
adding an unrelated deterministic column does not stale every model built from the dataset. B1's full-asset
digest remains the conservative legacy cache until this selected-column identity exists.

Point-mass indicators and categorical dummies are explicit data-layer derivations with lineage to their
source column. Creating one extends the catalog immutably, attaches the new graph node to the derived column,
and adds it to the same empirical row block when the source node uses one. It does not create a lookup edge
or lose row alignment. Deterministic derivation specs are persisted so reattaching the base asset can rebuild
and verify the derived columns.

## D3. Generative source is explicit

Every executable node selects one source independently of whether observed data is attached:

```ts
type NodeSource =
  | { kind: "equation" }
  | { kind: "empirical"; blockId: string }
  | { kind: "copula"; blockId: string };

interface EmpiricalSourceBlock {
  id: string;
  datasetId: string;
  sourceFingerprint: string | null;
  members: Array<{ nodeId: string; column: string; attachmentId: string }>;
  sampling: "joint_rows" | "independent_rows";
  sourceNodeId?: string;
}
```

An empirical value is an already-realized source below dynamic and hard interventions. It bypasses the node
equation, parents, interactions, noise, gate, link, and response-family realization. There is no
`interactions.length === 0` exception. Editing an equation does not invisibly reinterpret an empirical cell;
the user must select the equation source for the edit to become generative.

A copula source likewise enters through the external-source seam, but its block explicitly depends on each
member's authored marginal specification. It owns the joint realization while preserving those marginals.
Copula membership is therefore an explicit node source rather than a hidden special case layered on an
“equation” source.

Edges independently state how their structural relation is realized: a native equation form, a relation
owned by an empirical/copula source block, or one of two migration-only compatibility intents for the old
lookup-plus-interaction and disabled-edge cases. Native v3 authoring never infers this from an `enabled`
toggle and never treats `table_lookup` or `copula_draw` as equation forms.

An endogenous observed outcome may deliberately use an empirical source for descriptive replay. In that
case interventions cannot propagate through its dormant equation and the causal oracle continues to refuse
the contrast. Attaching the outcome column for fitting does not itself select replay.

`joint_rows` samples one dataset row for all members. `independent_rows` samples member rows independently.
A multi-member `joint_rows` block must name a latent `sourceNodeId` represented in the graph; validation
rejects a hidden joint source. A one-member block needs no latent common-cause node.

## D4. Equation form and parameter authority are orthogonal

The user may author a mechanism form while data supplies one of its numerical parameters. A `log_linear`
edge whose coefficient is fitted remains an authored log-linear form. Shape fields such as its offset, or a
spline's control points, do not become “fitted” because its scale was fitted.

Every solver-addressable scalar has a typed reference and exactly one authority:

```ts
type ParameterAuthority =
  | { kind: "unset" }
  | { kind: "authored"; value: number }
  | { kind: "fitted"; fitId: string }
  | { kind: "derived"; constraintId: string };

interface ParameterIntent {
  ref: ParameterRef;
  authority: ParameterAuthority;
}

interface MaterializedParameter {
  ref: ParameterRef;
  value: number;
  dependencySignature: string;
}
```

`ParameterRef` is a discriminated union for edge coefficients, node intercepts, noise parameters, gate
intercepts/coefficients, and interaction coefficients. Encoded strings such as `e:...`, `ni:...`, and
`nn:...` are a legacy serialization detail, not the new domain type. Authored values live in intent; fitted
and derived concrete values live in the resolution materialization and are merged only in `ResolvedDgp`.

The first migration need only externalize scalars that fitting or constraints can own. Permanently authored
shape structures may remain inline in their mechanism forms. Validation enumerates every ownable slot so an
authority record, materialized value, and mechanism reference cannot drift apart.

An `unset` parameter is not silently replaced by a default simulation value. Resolution reports it. UI
operations may explicitly create an authored default where immediate simulation is desirable, but that is
an authored command, not graph normalization.

## D5. Fits are persisted recipes, not pins

A fit operation creates a `FitSpec` that names its data and output slots:

```ts
interface EquationFitSpec {
  kind: "equation";
  id: string;
  nodeId: string;
  datasetId: string;
  outcome: { nodeId: string; attachmentId: string };
  predictors: Array<{ nodeId: string; attachmentId: string; edgeIds: string[] }>;
  outputs: ParameterRef[];
  family: EquationFitFamily;
}

type FitSpec = EquationFitSpec | CopulaFitSpec | LegacyFrozenFitSpec;
```

Mechanism forms, authored offsets, and derived constraints remain inputs to the fit. A fitted authority owns
only the slots listed by its recipe. Editing one fitted value changes that slot to authored without changing
the authority of its siblings. Mixed fitted/authored equations are therefore ordinary and need no node-level
“mixed mode.”

Changing a graph parent set does not silently mutate the recipe. The resolver reports that the recipe's
predictor set differs from structure; an explicit “fit equation” command may update it. This keeps a causal
structure edit from silently changing the statistical model being estimated.

## D6. Imposed effects are constraints with exclusive ownership

The imposed ATE moves out of generic metadata into an explicit constraint specification. It owns the exact
intensive edge coefficient and, where applicable, the gate coefficient that encode the estimand.

A parameter slot cannot be both fitted and constraint-derived. Commands that try to fit a derived effect
must return a conflict for the UI to resolve; they must not leave authoritative-looking estimand metadata
while quietly disabling derivation. Clearing a constraint converts its last materialized values to authored
only when the user chooses to keep them; otherwise the affected slots become unset.

The update type for an imposed effect names the supported fields exactly. It is not `Partial<ImposedEffect>`
paired with a no-op comparison that ignores some of those fields.

## D7. Resolution is a build step with explicit dependencies

The target API is conceptually:

```ts
resolveDgp(intent, datasets, previousMaterialization?): ResolutionResult
```

It is pure with respect to the persisted document. It returns:

- a concrete immutable `ResolvedDgp` when all required sources and parameters are executable;
- materialized parameter values and dependency signatures;
- per-fit and per-constraint status;
- missing-data, unresolved-parameter, ownership-conflict, stale-input, and convergence diagnostics.

Fits and constraints form a dependency graph. Acyclic units resolve topologically. The known outcome-fit ↔
imposed-effect dependency is an explicit strongly connected component handled by B1's bounded patch loop.
Unknown cyclic components are rejected with their members; they do not receive a generic recursive retry.

B1's dataset access, edge-ID application, and convergence rules feed pure explicit-input equation and
imposed-effect kernels. Copula recipes similarly name exact member attachments and their bounded pairwise
algorithm. The resolver performs no registry-name inference and never mutates the document. `reconcilePins`
remains only in the schema-v2 application path and is deleted after all callers consume resolution results.

Validation and recomputation are intentionally separate modes. Hydration calls validation, which may reuse a
matching current/detached materialization but never estimates. An authoring transaction may explicitly request
recomputation; acyclic units run topologically, the one known outcome-fit/imposed-effect SCC uses a bounded
fixed point, and every other cycle returns structured member diagnostics.

## D8. Materialization is persisted for reproducibility and detached execution

Fitted and derived assignments persist their concrete values plus the signature of the intent and data that
produced them. This permits an equation-generated compact share to execute the saved parameterization even
when the rows used only for fitting were deliberately omitted. It does not manufacture rows for an empirical
source block; a model that still generates any node from those rows cannot simulate until the asset returns.
Materialized copula fits persist the same way as typed artifacts. A fitted schema-v2 copula becomes an
explicit detached frozen artifact because v2 retained its value and dataset label but not a reproducible
member-to-column recipe; migration does not invent one.

Resolution status distinguishes:

- `current`: persisted dependency signatures match available intent and data;
- `detached`: intent matches, the expected dataset fingerprint is recorded, but the asset is unavailable;
- `stale`: available intent or data differs from the recorded signature;
- `unresolved`: no concrete valid value exists;
- `failed`: resolution was attempted and returned a diagnostic such as nonconvergence.

`current` and `detached` parameter materializations are executable when every generative source is also
available. `detached` cannot be refitted or re-diagnosed and must say so. `stale`, `unresolved`, and `failed`
do not silently execute old parameters as the current model. The UI may later offer an explicit “run saved
stale snapshot” action, but that is not the default contract.

## D9. Simulation consumes only `ResolvedDgp`

The B2c internal compatibility lowering has already shown that migrated `ResolvedDgp` mechanisms and seeded
large sample arrays match the current engine. It exists only as a proof seam and does not make v2 encodings
authoritative again. B2d now makes the following target statement true at the application boundary:

`prepareDgp` no longer registers datasets, discovers fit bindings, inspects provenance, interprets lookup
enablement, or owns run-specific overrides/selections. It receives concrete node sources, mechanisms, edge
operators, and parameter values from `ResolvedDgp`. Empirical and copula block providers use the existing
external-source seam below interventions; a separate scenario supplies seed, realization policy, selections,
and hard/dynamic interventions.

Analysis that needs only graph structure remains available when the DGP is unresolved. Simulation-dependent
outputs receive a resolution diagnostic instead of fabricated default coefficients or an unexplained null.

## D10. Hydration validates and migrates; it does not refit

Opening a document must not change its scientific model. Initial hash loading, localStorage restoration,
example loading, snapshot import, undo, and redo all install the persisted intent and validated
materialization without refitting.

Commands that change resolution dependencies run one explicit transaction:

```text
edit intent -> validate ownership -> resolve affected units -> commit intent + result/status
```

An ownership-invalid command is rejected before changing intent. A scientifically valid intent edit is kept
even when it leaves the DGP unresolved or a solver fails: the transaction records the new intent, retains the
previous materialization only as stale/failed audit data, and makes simulation unavailable until resolution
succeeds. This is what permits drawing an unresolved causal edge for analysis without fabricating a DGP.
Failure never rolls the user's structural edit back and never executes the old values as current.

Internal fixed-point iterations never become undo entries. Undo and redo restore the exact intent and
materialization saved by the preceding user transaction. Hydration does not flash changed parameters.

Examples and newly serialized documents are required to carry a current materialization. That is enforced at
construction/export time, not repaired merely because the app opened them.

## D11. Missing data never changes scientific intent

If an imported asset is absent, data attachments, fit recipes, parameter authorities, and empirical-source
choices remain intact. A valid detached materialization may still simulate. Empirical sources that require
missing rows cannot draw; fits and diagnostics cannot recompute. Reattaching a dataset with the expected
fingerprint restores those capabilities without changing provenance.

A dataset with the same display name but a different fingerprint is a different input. It may be explicitly
rebound, which marks dependent materializations stale and requires resolution.

## D12. Provenance is reported on the correct axes

The replacement UI/query layer reports separately:

- observed attachment: whether a node has a data column;
- generative source: equation or a named empirical block;
- parameter authority: unset, authored, fitted by a named recipe, or derived by a named constraint;
- resolution status: current, detached, stale, unresolved, or failed.

A node's observed marginal may be data-attached while its equation is fitted and one treatment-effect
parameter is derived. None of those labels contradicts another because none is used as shorthand for the
others.

The UI verbs become “use observed rows,” “use equation,” “fit these parameters,” “set manually,” and “impose
constraint.” `read`, `fit`, and `author` cease to be a persisted node mode.

## D13. Persistence uses a real schema migration

The cutover writes `GraphDocument` schema version 3 and compact-share version 4. Decoders continue to accept
version 2 documents and compact versions 2/3, migrate them once in memory, and write only the new schema.
The migration is deterministic and independently testable; normalizers do not guess legacy intent on every
render.

Legacy migration rules:

1. Every legacy `table_lookup` yields a node-column data attachment.
2. An enabled lookup with no interactions becomes an empirical source, preserving legacy replay.
3. An enabled lookup plus interactions becomes an equation source, preserving the legacy structural behavior
   while recording a migration warning. In the new schema, empirical source plus active interaction has no
   ambiguous meaning.
4. A disabled lookup is removed from generative plumbing after its attachment is recorded; the node uses its
   equation.
5. Legacy pin keys become fitted authorities and are grouped into reconstructed per-node fit recipes.
6. Legacy authored keys become authored authorities.
7. A legacy imposed effect becomes a constraint; its resolved edge and gate slots become derived authorities.
8. Existing non-data mechanisms are authored. On a migrated empirical-source node, dormant equation slots in
   neither legacy array become unset rather than active `+1` defaults. On a migrated equation-source node,
   previously active unowned values become authored with a migration warning; this preserves execution for
   legacy disabled-lookup/interaction documents without preserving their ambiguous ownership model.
9. Shared row-source lookup families become empirical blocks. Joint families retain or create the explicit
   latent source relation already present in the legacy graph; independent families become independent-row
   blocks.
10. Existing authored copula blocks become copula node sources without changing their marginal specifications
    or visible latent source relations. Existing fitted copulas become executable detached frozen artifacts;
    migration does not guess their missing member-column recipe.
11. Existing fitted/derived values seed a legacy materialization. When a reliable dataset fingerprint can be
    reconstructed it is recorded; otherwise the materialization is `detached` rather than silently refitted.

Migration never changes coefficients to make a document a fixed point. Resolution after a user edit may do
so because that is an explicit model transaction.

## D14. Removal boundary

The legacy representation can be deleted only after all of these are true:

- graph analysis no longer treats `table_lookup` as a parameter/data-binding hybrid;
- simulation preparation consumes `ResolvedDgp` and implements unconditional empirical-source semantics;
- fitting and diagnostics consume column attachments and fit recipes;
- imposed effects own derived slots through constraints;
- example builders and data import emit the new intent directly;
- app editors use source commands and parameter authorities;
- share/local/snapshot paths migrate or write schema v3;
- no internal caller imports `nodeDataMode`, `nodeGenerates`, `syncGenerativeState`, pin-key commands, or
  `reconcilePins`;
- migration, parity, resolution, and manual browser gates pass.

At that point remove `metadata.pins`, `metadata.authored`, `table_lookup` as an overloaded fit/replay
mechanism, and commit-time reconciliation. Compatibility exports may remain as rejecting/deprecated adapters
until the later public-types pass, but they must not remain architectural dependencies.

## D15. Post-cutover consequences

Implementing B2d–B2f tightened four decisions that were easy to leave abstract in the original design:

1. Generative-source membership is exclusive. A node cannot simultaneously belong to an empirical block and
   a copula block. Commands reject the overlap and require an explicit source switch; they never choose a
   generator by precedence.
2. Copula edits and shared-row empirical edits own their visible latent node and every source-relation edge in
   the same transaction. Independent empirical sampling removes that latent relation and draws each member's
   row inside the empirical provider.
3. `PreparedDgpPlan` remains separate from scenario binding. Later optimization should cache that plan, then
   bind many seeds/interventions/selections without resolving or preparing again. Before doing so, add a
   scientific preparation fingerprint that excludes positions, labels, analysis roles, and scenario-owned
   node views; the current resolved fingerprint contains the full compatibility `GraphModel` and is too broad
   to be a performance-cache key.
4. Schema v3 is the live persisted/application model even though the public `GraphDocument` name still means
   schema v2. The later public-types pass should rename the canonical type deliberately rather than making B2g
   preserve that naming accident.

The old edge `enabled` toggle is removed at B2g. In v3, a structural equation edge participates in generation;
an authored zero coefficient is the explicit no-effect equation, and deleting the edge removes the structural
claim. If a future workflow needs a dormant-but-retained equation, that state must be first-class rather than
reusing a compatibility mechanism flag as source selection or provenance.

## Rejected alternatives

- Do not repair the current model by making lookup enablement and pin/authored arrays more synchronized. That
  preserves the wrong coupling between source selection, data attachment, and provenance.
- Do not add `mixed` to a persisted `read | fit | author` node enum. Mixed authority is parameter-level and
  needs no node mode.
- Do not make hydration run `syncGenerativeState` plus reconciliation. Opening a document is not a scientific
  estimation command.
- Do not treat an interaction as an exception that turns an empirical cell into an equation term. Source
  choice is explicit and empirical replay is unconditional.
- Do not infer a fit recipe from the current graph after every edit. Causal structure and statistical model
  selection are related but distinct authoring decisions.
- Do not use stored coefficients with mismatched dependency signatures as if they were the current DGP.

## Non-goals for this phase

- No packed execution, WASM, worker batching, counter-based RNG, or benchmark-driven kernel optimization.
- No redesign of causal identification algorithms.
- No automatic statistical-model selection when the graph changes.
- No silent re-estimation during hydration.
- No attempt to make stale materializations look current.
- No public API cleanup beyond the schema-versioned document migration and temporary compatibility adapters.
