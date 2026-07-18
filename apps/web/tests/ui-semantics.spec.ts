import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
test.use({ launchOptions: executablePath ? { executablePath } : {} });

test("the model toolbar wraps instead of overflowing", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto("/");

  const topbar = page.locator(".topbar");
  const actions = page.getByLabel("Model actions");
  await expect(actions).toBeVisible();

  const layout = await actions.evaluate((element) => {
    const children = Array.from(element.children) as HTMLElement[];
    return {
      actionFits: element.scrollWidth <= element.clientWidth,
      topbarFits: element.parentElement!.scrollWidth <= element.parentElement!.clientWidth,
      rows: new Set(children.filter((child) => child.offsetParent !== null).map((child) => child.offsetTop)).size
    };
  });
  expect(layout.actionFits).toBe(true);
  expect(layout.topbarFits).toBe(true);
  expect(layout.rows).toBeGreaterThan(1);
  await expect(topbar).toBeVisible();
});

test("generation controls put the response rule on the equation and keep noise explicit", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Count outcome: a care program and ER visits");
  await page.locator("text.node-label").filter({ hasText: "ER visits (count)" }).click({ force: true });

  const editor = page.getByLabel("Variable Visits");
  const family = editor.getByLabel("Visits response family");
  await expect(family).toHaveValue("count");
  await expect(editor.locator(".eq-shape")).toContainText("Poisson");
  await expect(editor.locator(".response-stochasticity")).toContainText("No separate ε distribution");
  await expect(editor.locator(".eq-link")).toHaveCount(0);

  await family.selectOption("continuous");
  const noise = editor.getByLabel("Visits noise distribution");
  await expect(noise).toHaveValue("normal");
  await expect(editor.locator(".eq-term").filter({ hasText: "ε ~" })).toContainText("N(0");

  await family.selectOption("semicontinuous");
  await editor.locator(".response-rule-trigger").click();
  await editor.locator(".response-rule-menu").getByRole("option", { name: /levels amount/i }).click();
  await expect(noise).toHaveValue("gamma");
  await expect(editor.locator(".eq-term").filter({ hasText: "ε_amount ~" })).toContainText("Gamma");
});

test("provenance labels distinguish node attachment from edge authority", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Provenance — nodes show observed-column attachment/ }).click();
  const legend = page.locator(".provenance-legend");
  await expect(legend).toContainText("node observation");
  await expect(legend).toContainText("observed column attached");
  await expect(legend).toContainText("edge parameter");
  await expect(legend).toContainText("fitted");
});

async function loadExample(page: Page, title: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Examples").click();
  await page.locator(".example-domain-list").getByRole("button", { name: "Classic DAG patterns" }).click();
  await page.getByRole("menuitem").filter({ has: page.getByText(title, { exact: true }) }).click();
  const closeGlossary = page.getByRole("button", { name: "Close glossary" });
  if (await closeGlossary.isVisible().catch(() => false)) await closeGlossary.click();
  await expect(page.getByLabel("Examples")).toContainText(title);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}
