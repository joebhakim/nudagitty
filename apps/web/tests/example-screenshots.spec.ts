import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { EXAMPLES } from "@nudagitty/core";
import type { ExampleModel } from "@nudagitty/core";

const OUTPUT_ROOT = path.join(process.cwd(), "screenshots", "examples");
const VIEWPORTS = [
  { id: "desktop-modal", width: 1280, height: 800 },
  { id: "desktop-generous", width: 1728, height: 1050 },
  { id: "mobile", width: 390, height: 844 }
] as const;
const MINIMAL_SCREENSHOT_EXAMPLE_IDS = [
  "simpson-severity",
  "tutoring-scores",
  "front-door-smoking",
  "birthweight-paradox",
  "m-bias-adjustment",
  "lords-paradox",
  "chess-intelligence-practice-simple-flip",
  "wip-literature-fisher-tea",
  "wip-literature-lalonde-1986",
  "wip-literature-card-krueger",
  "wip-support-rhc",
  "wip-literature-nhefs-ch12"
];
const MINIMAL_SCREENSHOT_EXAMPLES = MINIMAL_SCREENSHOT_EXAMPLE_IDS
  .map((id) => EXAMPLES.find((example) => example.id === id))
  .filter((example): example is ExampleModel => example !== undefined);

test.skip(process.env.NUDAGITTY_SCREENSHOTS !== "1", "Set NUDAGITTY_SCREENSHOTS=1 or run npm run screenshots:examples.");
test.describe.configure({ mode: "serial" });

if (process.env.NUDAGITTY_SCREENSHOTS === "1") {
  rmSync(OUTPUT_ROOT, { recursive: true, force: true });
}

for (const viewport of VIEWPORTS) {
  test.describe(`example screenshots: ${viewport.id}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1
    });

    for (const [index, example] of MINIMAL_SCREENSHOT_EXAMPLES.entries()) {
      test(`${viewport.id} ${example.id}`, async ({ page }) => {
        await loadExample(page, example);
        await settleLayout(page);
        const directory = path.join(OUTPUT_ROOT, viewport.id);
        mkdirSync(directory, { recursive: true });
        await page.screenshot({
          path: path.join(directory, `${String(index + 1).padStart(2, "0")}-${slug(example.title)}.png`),
          fullPage: false,
          animations: "disabled"
        });
      });
    }
  });
}

async function loadExample(page: Page, example: ExampleModel) {
  await page.goto("/");
  await expect(page.getByText("Nudagitty")).toBeVisible();
  await page.getByLabel("Examples").click();
  await page.getByPlaceholder("Search examples — dose, longitudinal, outcomes…").fill(example.title);
  await page.getByRole("menuitem").filter({ has: page.getByText(example.title, { exact: true }) }).click();
  await expect(page.getByLabel("Examples")).toContainText(example.title);
  await expect(page.getByLabel("Editable causal graph")).toBeVisible();
}

async function settleLayout(page: Page) {
  const literatureFigure = page.locator(".literature-figure").first();
  if (await literatureFigure.count()) await literatureFigure.waitFor({ state: "visible", timeout: 20_000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(150);
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
