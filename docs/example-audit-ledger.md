# Example audit ledger

**2026-11-16:** [Four current workflows audited](audits/2026-11-16/README.md): Friedman,
Auto MPG, severity/recovery import and doubly robust two-model example. Includes browser
steps, independent numerical checks and unresolved UI issues. This is a scoped check,
not a maintainer sign-off or approval of every estimator exposed by those examples.

**2026-11-10:** All existing workspace examples have been reset to WIP for review against the
current observations / analyst / generator workflow. The entries below record earlier audits;
they do not confer current approval. The active review queue is in [ROLLING_TODOS](../ROLLING_TODOS.md).

Audit status for every example. Two **independent** gates, both starting ❌ for everyone — recent
work this session (the kludge sweep, the estimator/oracle-gap fixes) is **not** a full skeptical audit.

- **Joe** — the maintainer has reviewed the example end-to-end (DGP, output, teaching point) and signed off.
- **Claude-skeptical** — a deliberate adversarial pass checking: DGP sanity (numbers / signs / overlap /
  positivity), estimand correctness, the kludge rubric (K1 selection/censoring-as-cause · K2 mediator
  mislabeled as confounder · K3 misnamed/sign-inverted variable · K4 fake-deterministic via extreme
  coefficients · K5 method-assumption violation), metadata-role correctness, output + label accuracy, and
  *"does it actually teach what it claims?"*. Green means a written skeptical review exists, not just that code runs.

Legend: ❌ not done · 🔶 partial · ✅ done

| Example | Domain | Joe | Claude-skeptical | Notes |
|---|---|:--:|:--:|---|
| `tutoring-scores` | classic | ❌ | ❌ |  |
| `simpson-severity` | classic | ❌ | ❌ |  |
| `icu-mortality-triage` | classic | ❌ | ❌ |  |
| `college-earnings` | classic | ❌ | ❌ |  |
| `front-door-smoking` | classic | ❌ | ❌ |  |
| `berkson-hospital` | classic | ❌ | ❌ |  |
| `birthweight-paradox` | classic | ❌ | ❌ | ⚠ marginal smoking→mortality reads ~null/protective (should be harmful) — calibration check needed; collider paradox itself holds |
| `obesity-paradox` | classic | ❌ | ❌ |  |
| `cats-highrise-syndrome` | classic | ❌ | ❌ |  |
| `instrumental-encouragement` | classic | ❌ | ❌ |  |
| `mediation-direct-total` | classic | ❌ | ❌ |  |
| `measurement-error-latent` | classic | ❌ | ❌ |  |
| `case-control-selection` | classic | ❌ | ❌ |  |
| `policing-encounters` | classic | ❌ | ❌ |  |
| `m-bias-adjustment` | classic | ❌ | ❌ |  |
| `lords-paradox` | classic | ❌ | ❌ |  |
| `target-trial-followup` | epidemiology | ❌ | ❌ | censoring→outcome kludge removed (this session) |
| `what-if-treatment-feedback` | epidemiology | ❌ | ❌ | clean; IPW recovers oracle (reference for 'sane') |
| `what-if-ipw-pseudopopulation` | epidemiology | ❌ | ❌ | oracle-gap: adaptive binning improved recovery; residual ~0.025 is finite-sample |
| `what-if-hazard-selection` | epidemiology | ❌ | ❌ | fake-deterministic survivor gating replaced w/ absorbing + deterministic complement (this session) |
| `what-if-nhefs-mortality-survival` | epidemiology | ❌ | ❌ | censoring-as-cause kludge removed; Baseline_health→Baseline_risk; Weight_gain_2y→mediator; survival curve relabeled (this session) |
| `what-if-weight-gain-g-estimation` | epidemiology | ❌ | ❌ | Diet_change mislabel → mediator (this session); estimators agree but DGP has little confounding to demonstrate |
| `what-if-nhefs-weight-gain` | epidemiology | ❌ | ✅ | synthetic, calibrated to book (NOT a replica) — relabeled honestly; DGP inspector surfaced + fixed Sex root-bernoulli bug + default Sex→Weight coef; crude 2.44, oracle 3.50, methods 2.8–3.4. The "independent confounders" baseline of the dgm-toolbox contrast |
| `what-if-hiv-cd4-variants` | epidemiology | ❌ | ❌ | structural residual gap in dynamic 3-step contrast — revisit |
| `what-if-censoring-ipcw` | epidemiology | ❌ | ❌ | two censoring→outcome kludge edges removed (this session) |
| `what-if-dynamic-g-formula` | epidemiology | ❌ | ❌ |  |
| `what-if-snaft-survival` | epidemiology | ❌ | ❌ | censoring→outcome kludge removed; still flagged provisional (SNAFT) |
| `policy-event-study` | econometrics | ❌ | ❌ |  |
| `incrementality-uplift` | product | ❌ | ❌ |  |
| `causal-ml-refutation` | ml | ❌ | ❌ |  |
| `ota-gene-program-traits` | ml | ❌ | ❌ |  |
| `ops-root-cause` | operations | ❌ | ❌ |  |
| `education-mediation` | social | ❌ | ❌ |  |
| `chess-intelligence-practice` | social | ❌ | ❌ |  |
| `chess-intelligence-practice-simple-flip` | social | ❌ | ❌ |  |
| `galton-regression` | classic | ❌ | ❌ |  |

**Totals:** 41 examples · Joe-audited 0/41 · Claude-skeptical-audited 0/41.

Update a row's gate to 🔶/✅ when an audit is performed, and record what was checked in Notes (or link a commit/doc).
