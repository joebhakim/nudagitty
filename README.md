# Nudagitty

Clean-room TypeScript causal graph workbench inspired by DAGitty's public behavior, without copying DAGitty source, assets, examples, parser grammar, or UI styling.

## What Works

- DAGitty-compatible model-code import/export for common DAG syntax.
- Custom SVG graph editor: add, drag, rename, delete variables; create/delete/bend edges; keyboard role toggles.
- Variable roles: exposure, outcome, adjusted, selected, latent.
- Views: normal, moral graph, correlation graph, equivalence class.
- Zoomable SVG graph canvas.
- Causal diagnostics: cycles, causal/biasing paths, adjustment reports, instruments, testable implications.
- Browser-worker analysis and SEM simulation.
- Form-based SEM controls: node distributions, intercepts, edge coefficients, manual value overrides, live propagation.
- Separate hard/manual overrides from conditioning filters, with analytic linear-Gaussian conditioning for simple cases and importance sampling for noisy continuous evidence.
- Per-node distribution mini-plots with analytic curves when available and empirical simulation histograms.
- Built-in Galton regression-to-the-mean SEM example.
- Local autosave, encoded share URLs, SVG/PNG/JPEG/TikZ/model-code export.

## Commands

```bash
npm install
npm run dev               # Vite dev server (--host 0.0.0.0); pass -- --port <n> to choose the port
npm run typecheck         # tsc -b across the monorepo
npm test                  # routine core + web contracts
npm run test:scientific   # numerical/reference examples
npm run test:compatibility # legacy document and share formats
npm run test:all           # all three suites
npm run build
npm run test:e2e          # Playwright (apps/web); config starts its own server on :5173
npm run screenshots:examples   # regenerate example screenshots (NUDAGITTY_SCREENSHOTS=1)
```

## Local development and deployment

Active development is `/home/joe/skunks/nudagitty-model-integration`, branch `code-cleanup`.
Run `npm run build` there; the local preview serves the built app at
`http://localhost:4173/workbench` through the user service `nudagitty-local-preview.service`.
See [CLAUDE.md](CLAUDE.md) for service recreation and verification commands.

The primary checkout `/home/joe/skunks/nudagitty` stays on `main`. It owns the shared Git
repository and dependencies. Production is configured for that checkout on port 8502;
the canary definition uses the integration checkout on port 8506. These are deployment
definitions, not a claim that either public service is currently running. At the
2026-09-27 consolidation, only the local 4173 preview was running.

Deployment configuration and the runbook live in
`/home/joe/skunks/joeha.kim/ops/joesite-status/`. Do not build feature branches in the
primary checkout or publish a cleanup branch as part of local preparation.

## Current work

- [Cleanup sequence and active backlog](ROLLING_TODOS.md)
- [Distribution-source behavior and remaining product work](docs/plan-distribution-sources.md)

The old canary and Aladynoulli worktree directories were retired. Their recovery refs
and the pre-cleanup checkpoint are recorded in the active backlog.

## Clean-Room Boundary

This project may use DAGitty's public UI behavior and documented model format as an interoperability target. Do not vendor, translate, or adapt DAGitty implementation files, images, examples, CSS, parser grammar, or generated bundles.
