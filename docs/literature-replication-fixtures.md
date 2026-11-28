# Literature replication fixtures

**Status:** runtime-backed WIP, pending manual review.
**Machine-readable instances:** [`literature-replication-fixtures.json`](literature-replication-fixtures.json)

These five primary-source encodings back the shared literature-analysis runtime, provenance ledger, and WIP
examples. They deliberately cover a design test, an experimental benchmark against an
observational model, a two-wave policy comparison, a propensity-matched survival analysis, and a stabilized
IP-weighted causal analysis.

| Fixture | Locked reference target | Structural requirement it proves |
|---|---|---|
| Fisher (1935) tea | 70 assignments; perfect classification `p = 1/70` | A study can be an assignment-based hypothesis test with no dataset, fitted model, or ATE. |
| LaLonde (1986) men | Table 5 experimental `$886 (SE 476)`; PSID-1 column 9 `−$2,119 (SE 746)` | One paper shares a question across experimental and observational designs, cohorts, and analysis cells. |
| Card–Krueger (1994) | Table 3 balanced DiD `2.75 (SE 1.34)`; Table 4 model i `2.33 (SE 1.19)` | Cohort, derived outcome, closure policy, and model are table-cell properties, not merely paper properties. |
| SUPPORT RHC (1996) | 1,008 matched pairs; 30-day mortality OR `1.24 (95% CI 1.03–1.49)` | An estimator can be a stochastic multistage pipeline; a published association must not be silently relabeled causal. |
| NHEFS, *What If* ch. 12 | Stabilized-IPW effect `3.4 kg (95% CI 2.4–4.5)` | Eligibility, time zero, treatment window, nuisance models, weights, outcome model, diagnostics, and known target-trial deviations all matter. |

## Schema decisions forced by the fixtures

1. **The paper is a suite, not a protocol.** A study owns sources, assets, designs, cohorts, questions, reusable
   models, analyses, and reference results. An analysis binds those pieces into one reproducible pipeline.
2. **`publishedResult` becomes `referenceResult`.** None of the Card–Krueger, SUPPORT, or NHEFS estimates is
   experimental or simulated truth. LaLonde's `$886` is explicitly tagged as a randomized benchmark.
3. **Questions are a union.** The fixtures require causal contrasts, associational contrasts, and randomization
   hypotheses. Forcing all three into `ATE | ATT | ATC | LATE` would misdescribe Fisher and SUPPORT.
4. **The estimator is a pipeline.** SUPPORT alone requires paper-specific data completion, a nuisance fit,
   constrained stochastic matching, an outcome contrast, and matched inference.
5. **Fidelity is dimensional.** Data, cohort, design, model, estimator, inference, and reproducibility can differ.
   SUPPORT's algorithm is recoverable but its original random matching order is not; Card–Krueger's coefficient
   is exact while some software variance conventions are unstated.
6. **Known deviations are first-class.** The NHEFS chapter itself flags temporal misalignment between eligibility,
   treatment classification, survival, and follow-up response. A faithful replication must preserve that warning.

## Embedded assets and remaining fidelity boundaries

- `lalonde-original` embeds the original `297/425` male experiment, separately from the later Dehejia–Wahba
  subset. `lalonde-psid1` embeds the 297 treated men plus 2,490 available PSID-1 controls; those rows reproduce
  the paper's `−$2,119 (SE $746)` regression despite Table 3 printing 2,493 controls.
- `nhefs` now includes cessation and weight-change columns for the exact 1,566-person/403-quitter analysis cohort.
- `card-krueger` embeds the author-hosted 410-store panel and reproduces the balanced DiD exactly.
- SUPPORT includes the canonical 5,735-row, 62-column public table. Exact reconstruction of the stochastic
  1,008-pair match still lacks the original RNG state and an explicit resolution of control reuse, so its
  published odds ratio remains a reference result rather than a computed result.

The remaining entries are honest fidelity boundaries in the fixtures, not TODO-shaped fake implementations.
