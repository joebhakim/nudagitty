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


## Checkout and builds

Use `/home/joe/skunks/nudagitty`, branch `main`, for development, tests and builds.
This is the sole checkout after the 2026-09-28 consolidation. `ROLLING_TODOS.md` is
the only active backlog; older TODO/memory files are historical input.

The transient user service `nudagitty-local-preview.service` serves this checkout's
`apps/web/dist` at `http://localhost:4173/workbench`. Use `npm run build` to update
that preview; do not default to the dev server. After reboot, recreate it with:

```bash
systemd-run --user --unit=nudagitty-local-preview \
  --working-directory=/home/joe/skunks/nudagitty \
  /usr/bin/node /home/joe/skunks/nudagitty/node_modules/vite/bin/vite.js \
  preview --config apps/web/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort
```

The integration, canary and Aladynoulli worktrees were retired. Their commits,
recovery refs and verified bundles remain available as recorded in `ROLLING_TODOS.md`.
The primary checkout owns the Git repository and installed dependencies.

Production was restored on 2026-10-02 at `https://nudag.joeha.kim/workbench`, on port 8502,
through the persistent **user** service `joesite-nudagitty.service`. User lingering is enabled.
Canary remains retired. Production serves this checkout's `apps/web/dist`: **`npm run build`
updates the live site while production is running**. For work not authorized for publication,
build to a separate output directory and preview that directory instead.

Check live state before deployment: Vite preview reads `dist` live, so building a
checkout served by a public service changes its published content. Deployment
configuration and the runbook are under `/home/joe/skunks/joeha.kim/ops/joesite-status/`.
The deploy CLI can run as `joe` without sudo: `joesitectl.py deploy nudagitty --skip-pull`
deploys the committed local checkout. Pushing branches and public deployment remain separate actions.
