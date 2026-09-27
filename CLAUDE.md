# CLAUDE.md

Guidance for working in this repo. See `README.md` for commands and deployment.

## Verifying changes

Confirm a change by observing the **actual output**, not that a string or label updated.
A label reading `P(Y | X, S=1)` is not evidence the simulation conditioned on `S` — check the
rendered chart, the simulated numbers, and the analysis-sample banner. (Concretely: the
operation selector once updated its estimand text correctly while Condition/Adjust still
rendered the crude curve; only driving the app surfaced that gap.)

Two complementary loops:

- **Numbers** — a throwaway vitest file that `console.log`s the values, run with
  `npx vitest run <file> --disable-console-intercept`, then delete it.
- **UI** — a throwaway Playwright spec that drives the running app and reads/screenshots
  specific selectors (see below).

For code changes, run the affected behavioral tests and `npx tsc -b`. Changes to shared
numerics, document lifecycle, source precedence, or simulation execution also require the
full suite. Run the full suite, production build, and relevant browser workflows at the
end of a cleanup stage. Use `npm test` for routine contracts, `npm run test:scientific` for numerical references,
and `npm run test:compatibility` for old formats. `npm run test:all` runs their union. Document failures rather than weakening assertions.
For documentation-only changes, check links, paths, and `git diff --check`.
Remove throwaway probes and `apps/web/test-results/` afterward. Tests are assigned to one suite in `vitest.config.ts`.

## Driving the web app for visual verification

`apps/web/playwright.config.ts` starts its own dev server on :5173 with `reuseExistingServer`,
so a throwaway spec under `apps/web/tests/*.spec.ts` run via
`NUDAGITTY_E2E_PORT=4173 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm run test:e2e -- --workers=2`
from the repository root checks the built preview. Use `npx playwright test tests/<file>.spec.ts`
in `apps/web` for a focused pass. Pattern:

1. Open an explicit `/examples/<slug>` or `/workbench` route. The current UI is Pro-only;
   the Demo/Pro toggle is hidden. Do not select a partial text match for "Pro".
2. Open an example: `getByLabel("Examples", { exact: true })` → `getByRole("menuitem")` filtered by exact title.
   The example picker is categorized; select its domain or use a direct canonical route.
3. Fit the graph with **Fit View**, then click `.react-flow__node[data-id="<id>"]`.
   Forced clicks on clipped SVG labels can hit the canvas instead.
4. **Read state, don't just screenshot**: `.textContent()` of `.scatterplot-panel` exposes the
   simulated means / correlation; the inference banner shows the active conditions and sampling
   method (e.g. rejection vs forward).

Gotchas:

- Scope ambiguous buttons to a container (e.g. `.operation-selector` — there are two "Select"
  buttons otherwise, which trips Playwright strict mode).
- `console.log` inside a spec prints to stdout; the `--disable-console-intercept` flag is
  **vitest-only**, not Playwright.
- `apps/web/screenshots/` is gitignored, so probes don't dirty the tree. Still delete the temp
  spec and `apps/web/test-results/` when finished.

## Responsive check for major UI changes

For any significant UI/visual change, sanity-check it across screen sizes with the reusable
tool `apps/web/tests/responsive-screenshots.spec.ts` (gated, so normal runs skip it):

```
cd apps/web && npm run screenshots:responsive
```

It drives the app to a target view and shoots it at phone (393×852), laptop (1440×900), 1080p and 4K sizes — into
`apps/web/screenshots/responsive/`. Parameterize via env without editing the file:
`SHOT_EXAMPLE` (ID or title filter, `""` to skip), `SHOT_SELECT_NODE=0`,
`SHOT_SELECTOR` (shoot one element), `SHOT_FULLPAGE=1`, `SHOT_NAME` (file prefix). E.g.
`SHOT_NAME=edge SHOT_SELECTOR=".connection-editor" npm run screenshots:responsive`.

## Reporting generated artifacts

When a screenshot, log, or other file is produced for the user to open, always print its
**absolute path** (so it's clickable / copy-pasteable without digging around), and use brace
expansion to enumerate related files compactly. Examples:

- `/home/joe/skunks/nudagitty/apps/web/screenshots/verify/namestyle-{gallery,card-0,card-1}.png`
- `/home/joe/skunks/nudagitty/apps/web/screenshots/verify/edge-{editor,axes}.png`
- one card per candidate: `…/verify/namestyle-card-{0..3}.png`


## Worktrees and builds (read before building)

The current cleanup plan is `ROLLING_TODOS.md`. Its historical sections were consolidated
on 2026-09-27; older TODO/memory files are historical input, not competing active plans.

| checkout | branch | role |
|---|---|---|
| `/home/joe/skunks/nudagitty` | `main` | Primary Git repository and production-designated checkout |
| `/home/joe/skunks/nudagitty-model-integration` | `code-cleanup` | Active development and built local preview |

Build and test in the integration checkout. The transient user service
`nudagitty-local-preview.service` serves its `apps/web/dist` at
`http://localhost:4173/workbench`. Use `npm run build` to update that preview;
do not default to the dev server. If the service needs recreating after reboot:

```bash
systemd-run --user --unit=nudagitty-local-preview \
  --working-directory=/home/joe/skunks/nudagitty-model-integration \
  /usr/bin/node /home/joe/skunks/nudagitty-model-integration/node_modules/vite/bin/vite.js \
  preview --config apps/web/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort
```

Both checkouts share the primary `.git`; integration `node_modules` links to the primary
checkout's dependencies. Keep those paths intact. The obsolete canary and Aladynoulli
worktree directories were removed; their branches and a recovery bundle remain available
as recorded in `ROLLING_TODOS.md`.

Production is configured for `main` on port 8502. The public canary definition uses the
integration checkout on port 8506. At consolidation neither public service was installed
or listening; check live state before deployment. Do not start public deployment as part
of cleanup. **Do not build feature branches in `/home/joe/skunks/nudagitty`.** Preview
services read `dist` live, so rebuilding a served checkout changes its published content.

Deployment definitions: `/home/joe/skunks/joeha.kim/ops/joesite-status/apps.toml` and
its `README.md`. Production promotion and publishing branches remain separate actions.
