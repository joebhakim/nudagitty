import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { EXAMPLES } from "@nudagitty/core";

// Reusable responsive-screenshot tool. Drives the running app to a target view
// and captures it at four representative screen sizes — a current mainline
// iPhone (real mobile emulation), a 1440 laptop, 1080p, and native 4K — so a
// major change can be eyeballed across the layout spectrum in one command.
//
//   npm run screenshots:responsive            # cats view, default
//   SHOT_EXAMPLE="simpson-severity" npm run screenshots:responsive
//   SHOT_NAME=edge-editor SHOT_SELECTOR=".connection-editor" npm run screenshots:responsive
//
// Env knobs: SHOT_NAME (file prefix), SHOT_EXAMPLE ("" to skip),
// SHOT_DATASET (built-in import title), SHOT_FIT (marginal family), SHOT_NODE (node id),
// SHOT_SELECT_NODE (0 to skip), SHOT_SELECTOR (one element instead
// of the viewport), SHOT_FULLPAGE (1), SHOT_BASE_URL.

const BASE_URL = process.env.SHOT_BASE_URL ?? `http://127.0.0.1:${process.env.NUDAGITTY_E2E_PORT ?? 5173}`;
const OUTPUT_ROOT = path.join(process.cwd(), "screenshots", "responsive");
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const SIZES = [
  {
    id: "iphone15-393x852",
    context: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: IPHONE_UA }
  },
  { id: "laptop-1440x900", context: { viewport: { width: 1440, height: 900 } } },
  { id: "fhd-1920x1080", context: { viewport: { width: 1920, height: 1080 } } },
  // Native 4K (100% scaling); a 4K display at 200% scaling is layout-identical to 1080p.
  { id: "uhd4k-3840x2160", context: { viewport: { width: 3840, height: 2160 } } }
] as const;

const SHOT = {
  dataset: process.env.SHOT_DATASET ?? "",
  fit: process.env.SHOT_FIT ?? "",
  node: process.env.SHOT_NODE ?? "",
  name: process.env.SHOT_NAME ?? "responsive",
  example: process.env.SHOT_EXAMPLE ?? "Falling-cats",
  selectNode: process.env.SHOT_SELECT_NODE !== "0",
  selector: process.env.SHOT_SELECTOR ?? "",
  fullPage: process.env.SHOT_FULLPAGE === "1"
};

test.skip(process.env.NUDAGITTY_RESPONSIVE !== "1", "Set NUDAGITTY_RESPONSIVE=1 or run npm run screenshots:responsive.");
test.describe.configure({ mode: "serial" });

async function prepare(page: Page) {
  const exactExample = EXAMPLES.find((example) => example.id === SHOT.example);
  const route = exactExample ? `/examples/${exactExample.id.replace(/^wip-/, "")}` : "";
  await page.goto(`${BASE_URL}${route}`);
  await expect(page.getByLabel("Editable causal graph")).toBeVisible();

  if (SHOT.dataset) {
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
    await page.locator(".import-builtin-row").filter({ hasText: SHOT.dataset }).click();
  }

  if (!SHOT.dataset && SHOT.example && !exactExample) {
    await page.getByLabel("Examples", { exact: true }).click();
    await page.getByPlaceholder("Search examples — dose, longitudinal, outcomes…").fill(SHOT.example);
    await page.locator(".example-menu-popover").getByRole("menuitem").filter({ hasText: SHOT.example }).first().click();
    await expect(page.getByLabel("Examples", { exact: true })).toContainText(SHOT.example);
  }

  if (SHOT.selectNode) {
    await page.getByRole("button", { name: "Fit View", exact: true }).click();
    await page.locator(SHOT.node ? `.react-flow__node[data-id="${SHOT.node}"]` : ".react-flow__node").first().click();
    await expect(page.locator(".selection-editor").first()).toBeVisible();
    if (SHOT.fit) {
      const editor = page.getByLabel("Distribution model", { exact: true });
      await editor.getByRole("combobox").selectOption(SHOT.fit);
      await editor.locator(".generation-fit").click();
      const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
      await dialog.getByRole("button", { name: "Fit", exact: true }).click();
      await expect(dialog).not.toBeVisible();
    }
  }
  await expect(page.locator(".canvas-computation-status")).toHaveCount(0, { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  const literatureFigure = page.locator(".literature-figure").first();
  if (await literatureFigure.count()) await literatureFigure.waitFor({ state: "visible", timeout: 20_000 });
}

test("responsive screenshots across screen sizes", async ({ browser }) => {
  test.setTimeout(120_000);
  mkdirSync(OUTPUT_ROOT, { recursive: true });
  for (const size of SIZES) {
    const context = await browser.newContext({ baseURL: BASE_URL, ...size.context });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await prepare(page);
    const file = path.join(OUTPUT_ROOT, `${SHOT.name}-${size.id}.png`);
    if (SHOT.selector) {
      await page.locator(SHOT.selector).first().screenshot({ path: file });
    } else {
      await page.screenshot({ path: file, fullPage: SHOT.fullPage });
    }
    expect(errors).toEqual([]);
    // eslint-disable-next-line no-console
    console.log(`saved ${file}`);
    await context.close();
  }
});
