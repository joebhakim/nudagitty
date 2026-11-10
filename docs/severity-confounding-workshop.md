# Severity and recovery: data-only dogfood

Status: WIP. Start at **New → Import data → Severity & recovery — confounding**, or
**Examples → Datasets**. The same [CSV](../apps/web/public/datasets/severity-confounding.csv)
is served at `/datasets/severity-confounding.csv`.

These are 200 fictional patients, constructed from the counts below, not a clinical study or
random sample. Severity is recorded before treatment; recovery afterward. Treatment and recovery
are coded 0/1. Row order has no temporal meaning. Import supplies three observed columns with
paired rows, no analyst arrows, no fitted models, no supplied generator and no causal oracle.

| Severity | Treatment | Recovered / patients | Recovery rate |
|---|---|---:|---:|
| Mild | Untreated | 56 / 80 | 70% |
| Mild | Treated | 16 / 20 | 80% |
| Severe | Untreated | 4 / 20 | 20% |
| Severe | Treated | 24 / 80 | 30% |

Directly checkable targets, using all rows and no smoothing or weights:

- Crude: treated 40/100 = 40%; untreated 60/100 = 60%; difference **−20 percentage points**.
- Within mild severity: 80% − 70% = **+10 percentage points**.
- Within severe severity: 30% − 20% = **+10 percentage points**.
- Standardize to this table's severity distribution (100 mild, 100 severe): treated
  0.5 × 80% + 0.5 × 30% = **55%**; untreated 0.5 × 70% + 0.5 × 20% = **45%**;
  difference **+10 percentage points**.

The crude groups have different compositions: 80% of treated patients are severe, compared
with 20% of untreated patients. These are descriptive arithmetic targets. Interpreting the
standardized contrast causally requires the analyst's assumptions, including sufficient
confounding control; the table does not establish those assumptions or a true causal effect.

Dogfood in order:

1. Import and inspect the three columns and 200 paired rows.
2. Choose treatment as exposure and recovery as outcome; inspect the crude contrast.
3. Inspect recovery by treatment within each severity group.
4. Draw severity → treatment, severity → recovery, and treatment → recovery as causal assumptions.
5. Adjust for severity and compare the standardized rates with the arithmetic above.
6. Specify and fit analyst models explicitly, then compare their estimates with standardization.
   No model choice is prescribed by the import. Keep all 200 observations fixed throughout.

Optionally fit severity itself: select severity, **Specify model… → Categorical → Fit severity…**.
Its category probabilities should be 0.5 mild and 0.5 severe, estimated without pseudocounts.
This marginal fit is not required for fitting treatment or recovery conditional on observed severity.
Categorical response models with parents are not yet implemented in the common editor.

The dataset and import invariants are checked automatically; the complete UI walkthrough and
estimator comparisons remain to be dogfooded. The older `simpson-severity` workspace remains WIP.
