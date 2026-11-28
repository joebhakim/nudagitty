# Chart layout invariants

How the chart primitives keep labels, ticks, and margins from clipping — and how
to verify a layout change actually renders, not just that a label string updated.

## The layout primitive: `chartFrame`

`apps/web/src/shared/charts/chartFrame.ts` is a margin-convention layout helper. Instead
of hand-computing pixel offsets (`plot.left = 54`, `height = axisY + 34`), a chart
**declares** what each edge needs and gets back the inner plot rect, anchor
positions for ticks/titles, and linear scales:

```ts
const { plot, margin, anchors, xScale, yScale } = chartFrame({
  width, height,
  y: { ticks: true, title: true },
  x: shortChart ? { ticks: true } : { ticks: true, title: true },
  yDomain, insetY: shortChart ? 7 : 12,
});
```

The only tunable constants live in one place: `TICK_COLUMN = 30`, `TICK_ROW = 14`,
`TITLE_BAND = 16`. Bottom margin = `pad + (ticks ? TICK_ROW : 0) + (title ? TITLE_BAND : 0)`.
Tick labels anchor at `plot.bottom + 13`; the bottom axis title sits below that at
`plot.bottom + (ticks ? TICK_ROW : 0) + 12`.

Helpers: `niceTicks(min, max, target)` (1/2/5 × 10ⁿ steps), `paddedDomain(min, max,
{ pad, clampMin, clampMax })` (headroom with optional physical bounds; never clamp returned estimates), and `insetX`/`insetY` (inset the scale range so edge values breathe).

## Always show the individuals, not just summary stats

Output charts must show the **raw individual observations**, not a bare mean/CI. A summary on its own
hides sample size, spread, skew, and gaps; the points are the evidence.

- **Continuous outcome** → a **swarm**: jittered points, radius/alpha scaled by weight
  (`opacity = 0.05 + …`), under the mean dot + CI. ALWAYS pass real points to `CategoryOutcomePlot` —
  never `points={[]}` when you have them. Include every finite supplied row, including heavy tails.
  Shared facet domains span all points, estimates and interval endpoints; no percentile crop or stride.
- **Binary outcome** → a **0/1 swarm + dual y-axis**: when points are supplied, `CategoryOutcomePlot`
  jitters each observation into a top (=1) / bottom (=0) band with alpha. It's a **dual-axis** chart
  because the empirical and the estimate carry different units: the **left axis is the proportion
  estimate** — titled `rate (%)`, normally 0–100%, where the rate marker + Wilson CI live — and the **right axis
  is the empirical outcome** — titled `outcome (0/1)`, where the individual points live — same vertical
  range, two labellings (the variable name lives in the chart/box title). Returned estimates
  and intervals outside [0, 1] expand the range instead of being clipped. This
  avoids the dishonest "100% for one person" reading. Without points (an estimate-only facet, e.g. a
  method's predicted means) it falls back to the single-axis cropped proportion+CI band. (`chartFrame`
  gained a `right` axis spec for this.)
- The swarm is gated on `summaries[].points` being non-empty, so estimate-only facets stay clean.

**Overplotting → a user opacity slider (not an auto heuristic).** Showing the individuals only helps if
they don't merge into one flat blob. We tried density-adaptive alpha (auto-fading dense regions) and
backed it out — a heuristic can't know what the user wants to see. Instead the scatter
(`ScatterplotPanel`) renders points at a fixed radius and exposes an **opacity slider** in its header,
persisted to `localStorage["nudagitty.pointAlpha"]` (default 0.4); opacity = `pointAlpha` lightly
modulated by importance weight. The category swarms (`CategoryOutcomePlot`) use a plain fixed alpha. So
the user dials in their own overplotting rather than us guessing.

When you add a new output chart, the default is points-on. If you find yourself passing `points={[]}`,
that's a smell — build the per-row points (from the simulation samples, like `computeInstrumentOutput`
or the moderator-CATE module) and pass them.

## Short charts (`height < 132`)

`CategoryOutcomePlot` adapts when the container is short:

- **Drop the x-axis title chip**, keeping only the category tick labels
  (`x: { ticks: true }`). Keeping the title chip at <132px is what caused real
  bottom overflow — the category labels ("Obesity=0/=1") already carry the
  variable name, so the axis stays self-explanatory.
- **Keep at least 2 y-ticks**: `niceTicks(yMin, yMax, shortChart || compact ? 2 : 3)`.
  Targeting 1 tick collapses some domains to a single value (e.g. just "50%"),
  which reads as a broken/clipped chart even though nothing is actually clipped.
- Tighter `insetY` (7 vs 12) to reclaim plot height.

The risk plot (`RiskCurvePlot`) keeps its x-title at all sizes — its numeric x-axis
needs the label, and it isn't subject to the same vertical crunch.

## Verifying a layout change

Per `CLAUDE.md`: confirm the **actual rendered output**, not that a string updated.
Use the retained gallery and geometry checks:

- **The gallery** (`apps/web/gallery.html`) renders
  each chart region × data boundary × container size (card headings/notes stay outside the
  constrained chart region), each subplot tagged with a stable
  two-letter code (AA, AB, …) for quick referencing.
- **Invariant check** (`npm --workspace @nudagitty/web run gallery:check`, `apps/web/tests/gallery.spec.ts`) walks every
  `.g-cell` and flags text/circle/polyline geometry that overflows the chart box,
  y-tick overlap, and value-label overlap. It hard-fails overflow only at realistic
  (`panel`/`wide`) sizes; the `tiny 150x96` floor is below any real panel and is
  reported but not failed.

Measure, don't eyeball: a label can sit 9px inside the box (no clip) yet still look
cramped because of an unrelated problem (too few ticks). Read the geometry —
`getBoundingClientRect()` of the text vs the `.g-chart` box — before concluding.

## Color vocabulary (one meaning per color)

A swatch must mean the same thing in every outcome panel — otherwise ochre reads as "truth" in the
effect-by-treatment graph and as "moderator level 1" in the effect-by-moderator graph (the bug that
prompted this). `charts/chartColors.ts` is the single source, split into two axes:

- **Method axis** — *which estimate*. RESERVED, never reused for groups:
  `SERIES_COLORS.observed` = gray (`--chart-muted`, crude/naive), `.truth` = ochre (`--chart-series-2`,
  oracle/`do()`), `.chosen` = blue (`--causal`, the chosen causal estimate).
- **Subgroup axis** — *which group*. `MARGINAL_COLOR` (`--chart-marginal`, a dark slate) for the
  pooled/standardized reference — its own neutral, **not** observed-gray — and `subgroupColor(i, n)`, a
  sequential violet ramp (light→dark) for ordered levels/strata, visually separate from the method colors.

So: effect-by-treatment uses the method axis (gray/ochre/blue); effect-by-moderator uses the subgroup
axis (slate marginal + violet ramp). Stratified small-multiples carry no series color. Add new groups via
`subgroupColor`, never by reaching back into the reserved method tokens.


## Distribution layers and units

`plotData.distributionBins` adapts the core `stats/viz.histogram` kernel. Normalize using
finite, eligible weights: counts, probability per bin, or density per unit of X. Continuous
sample distributions use 24 equal-width bins. Discrete distributions use exact integer/category
masses; the propensity diagnostic retains its 20 bins over [0, 1]. Shared `HistogramMarks` also
accept already computed bins (including exact randomization probabilities).

`DistributionChart` draws prepared bins and curves with explicit density/probability/count axes.
Node glyphs use the same marks in their compact frame. PDF/PMF evaluation stays in the node
adapter; predictive draws remain labeled draws. Never overlay a PDF on probability-per-bin or
count bars. Missing rows/weights are excluded together, without shifting row identity.

Node mini-plots and their inspector always show both available layers: fixed observed bars and
dashed model distributions. The model context selects reference inputs or current scenario.
At reference inputs, fitted sources show **unconditional marginals** and ordinary SEM response
laws average over aligned recorded parent rows where available. Scenario plots use generated
draws after interventions and filtering. Observations stay attached in either context. See
[distribution sources](distribution-sources.md#plots) for unavailable-model and fallback behavior.


## Shared rendering and ownership

- `plotData.ts`: frontend series metadata (source, label, units, supplied/finite counts), aligned
  points, full finite domains and normalized bins. No schema migration or new persisted plot model.
- `PlotMarks.tsx`: points, curves with gaps, bands with gaps, bars, intervals, axes, legends and
  facet layout. `ScatterChart` composes these; agreement plots use equal X/Y domains and an
  explicitly labeled identity guide. Data, curves and uncertainty all participate in domains.
- `AdaptivePairPlot`: graph-independent display of a prepared pair summary. Its controller
  (`ScatterplotPanel`) obtains selected estimators and stratified summaries. Plotting does not
  fit, simulate, choose adjustments, or change graph roles.
- The observations explorer is mounted once outside results-mode branching in `App`. Its table
  and axes persist through setup/fitting; invalid axes fall back to attached columns in the
  selected table. A new workspace resets local exploration state.
- Pairwise exploration has no implicit pooled regression. Correlation/means remain descriptive
  readouts. Explicit estimator/model/reference curves keep their labels.
- Specialty adapters retain survival, randomization, DiD and interval calculations. Interactive
  authoring previews retain pointer handlers. The 3D copula view retains its canvas projection,
  but uses full finite domains and complete aligned triples. Existing computational approximations
  (e.g. Kendall diagnostics) are not display sampling and are unchanged.

Supported adaptive pairs:

| X | Y | View |
| --- | --- | --- |
| Numeric | Numeric | All finite paired points |
| Binary | Numeric | Group swarms, means and existing intervals |
| Binary | Binary | 0/1 swarms and rates |
| Numeric | Binary | Existing binned risk summaries |
| Categorical/ordinal | Numeric | All declared categories, grouped summaries |
| Categorical/ordinal | Binary/categorical/ordinal | Explicitly unavailable |
| Numeric/binary | Categorical/ordinal | Explicitly unavailable |

Source identity uses `SOURCE_COLORS`: observations gray, predictions/estimates blue,
explicit reference amber, simulations teal. Simulations are not automatically called true DGP.
Arm/group identity uses arm colors or the subgroup ramp, with explicit labels. Joint source
previews disclose their generated count; changing plot axes never generates observations.
