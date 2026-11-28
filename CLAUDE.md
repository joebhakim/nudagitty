# Working in nudagitty

Keep iterations small enough for the user to dogfood quickly. Reuse existing editors,
model representations, and fitting paths. Avoid adding another abstraction or fixing
adjacent issues unless the requested change needs it. Commit coherent checkpoints.

## Statistical intent

Run the analysis the practitioner specified. Smoothing, penalties/priors, clipping,
trimming and changes of estimator or target population must be explicit choices;
do not silently enable them to avoid an inconvenient result. Default smoothing
and regularization to off unless they define the explicitly chosen method.
Report nonidentifiability, separation, inadequate support and nonconvergence honestly.
Numerically stable algorithms and convergence tolerances are fine when they preserve
the specified objective; distinguish them from changes to the statistical analysis.
Existing hidden defaults are audit items, not precedents to copy.

## Checks

Choose the smallest check that answers a concrete question about the change.

- Small UI/copy changes: inspect the diff; typecheck when types or component wiring change.
  No new tests or browser run by default.
- Logic, fitting, or model-state changes: run the relevant existing tests. Add a focused
  regression test when needed, especially for numerical correctness or preserving observations.
- Use a focused browser check when the interaction itself needs investigation.
  Browser CI, responsive screenshots, and the full suite are optional tools for a
  specific unresolved concern, a major refactor, or an agreed release checkpoint.
- Once the relevant check passes, move on. Avoid repeated builds, throwaway probes,
  and broader test runs without new evidence that they are needed.
- For statistical correctness, prefer a small set of independently reproduced tutorial/book
  results. Record exact data, versions, model/estimand, preprocessing, penalties, smoothing,
  clipping, exclusions and weight normalization; compare intermediate quantities as well as
  the final estimate. App-generated snapshots alone do not establish correctness. Reference
  methods' nondefault choices must be explicit in the replication, not silently adopted as defaults.
- Documentation-only changes: `git diff --check` is enough.

Briefly report what was checked and any known failures. When testing behavior, check
the actual result; a changed label alone does not establish that the behavior changed.
Remove temporary probes and generated test results when finished.

## Workspace and hosting

Work in `/home/joe/skunks/nudagitty` on `main`. This is the sole checkout;
`ROLLING_TODOS.md` is the active backlog. Canary and the other worktrees are retired.
See [README.md](README.md) for commands and deployment details.

Use a production build and preview when hosting locally. The local preview is
`http://localhost:4173/workbench` (`nudagitty-local-preview.service`); production is
`https://nudag.joeha.kim/workbench` (`joesite-nudagitty.service`, port 8502).

**Both services read `apps/web/dist`: `npm run build` updates the live site.**
For local-only work, build and preview a separate output directory. Batch deployment
at agreed checkpoints. Committing, pushing, and publishing are separate actions.
