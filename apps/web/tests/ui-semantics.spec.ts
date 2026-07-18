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

test("a hand-built two-node graph keeps simulating after its first arrow", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  const pane = page.locator(".react-flow__pane");
  const box = await pane.boundingBox();
  if (!box) throw new Error("missing graph canvas");
  await page.getByRole("button", { name: "Variable", exact: true }).click();
  await pane.click({ position: { x: Math.round(box.width * 0.32), y: Math.round(box.height * 0.45) } });
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.getByRole("button", { name: "Variable", exact: true }).click();
  await pane.click({ position: { x: Math.max(10, Math.round(box.width - 80)), y: Math.max(10, Math.round(box.height - 80)) } });

  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(2);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await nodes.nth(0).click({ force: true });
  await nodes.nth(1).click({ force: true });
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await nodes.nth(1).click({ force: true });
  const editor = page.locator(".editor-column");
  await expect(editor.getByLabel("Response law")).toBeVisible();
  const distribution = editor.locator("details.node-distribution-section");
  await expect(distribution.getByText("Distribution", { exact: true })).toBeVisible();
  await expect(distribution).toContainText("simulated marginal");
  await expect(distribution).not.toHaveAttribute("open", "");
});

test("generation controls use one response-law equation for every outcome family", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Count outcome: a care program and ER visits");
  await page.locator("text.node-label").filter({ hasText: "ER visits (count)" }).click({ force: true });

  const editor = page.getByLabel("Variable Visits");
  const law = editor.getByLabel("Response law");
  await expect(law).toHaveValue("poisson");
  await expect(law.locator("option:checked")).toContainText("Poisson(mean = exp(η))");
  await expect(editor.locator(".response-stochasticity, .response-rule-trigger")).toHaveCount(0);

  await law.selectOption("normal");
  await expect(law).toHaveValue("normal");
  await expect(editor.locator(".eq-parameter")).toContainText("σ =");
  await expect(editor.locator(".eq-parameter")).toContainText("standard deviation");
  await expect(editor).not.toContainText("ε");

  await law.selectOption("two_part_gamma");
  await expect(law).toHaveValue("two_part_gamma");
  await expect(editor).toContainText("η_gate");
  await expect(editor.locator(".eq-parameter").filter({ hasText: "amount shape" })).toContainText("k =");
  await expect(editor.locator(".eq-parameter").filter({ hasText: "amount Gamma scale" })).toContainText("m =");
});

test("provenance labels distinguish node attachment from edge authority", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Provenance", exact: true }).click();
  const legend = page.getByRole("region", { name: "Provenance overlay" });
  await expect(legend).toContainText("Node observation");
  await expect(legend).toContainText("observed column");
  await expect(legend).toContainText("Edge parameter");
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
