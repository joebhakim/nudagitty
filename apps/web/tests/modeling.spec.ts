import { expect, test } from "@playwright/test";

test("fits a model, renders predictive checks, and persists an immutable run", async ({ page }) => {
  await page.goto("/modeling.html?example=coin");
  await expect(page.getByRole("heading", { name: "Models & inference" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coin probability" })).toBeVisible();

  await page.getByRole("button", { name: "MLE" }).click();
  await page.getByRole("button", { name: "Run MLE" }).click();
  await expect(page.getByRole("heading", { name: "Parameter summary" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".estimates-card tbody tr").first()).toContainText("0.700");
  await expect(page.locator(".predictive-chart")).toBeVisible();
  await expect(page.locator(".run-list button").first()).toContainText("Coin probability");

  await page.reload();
  await expect(page.locator(".run-list button").first()).toContainText("Coin probability");
});

test("an explicit example URL wins over a cached modeling draft", async ({ page }) => {
  await page.goto("/modeling.html?example=old-faithful-joint");
  await expect(page.getByRole("heading", { name: "Old Faithful joint model" })).toBeVisible();
  await expect(page.locator(".causal-card")).toContainText("None");
  await expect(page.locator(".factor-row")).toHaveCount(2);
});

test("keeps the modeling flow usable at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/modeling.html?example=normal-marginal");
  await expect(page.getByRole("heading", { name: "One Normal marginal" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("promotes a selected imported SEM and enables fitting without reopening", async ({ page }) => {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.getByRole("button").filter({ hasText: "Old Faithful" }).click();

  const waiting = page.locator('.react-flow__node[data-id="waiting"]');
  const eruptions = page.locator('.react-flow__node[data-id="eruptions"]');
  await page.getByRole("button", { name: "Connect" }).click();
  await waiting.click({ force: true });
  await eruptions.click({ force: true });

  await expect(page.getByRole("dialog", { name: "Choose relation meaning" })).toBeVisible();
  await expect(page.locator(".wire-prompt.replay")).toHaveCount(0);
  await page.getByRole("button", { name: "Statistical only" }).click();
  await expect(page.getByRole("button", { name: "Model / fit eruptions →" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Fit eruptions from data/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await waiting.click({ force: true });
  await eruptions.click({ force: true, modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Fit / infer selected model" }).click();

  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await expect(dialog.getByRole("heading", { name: /waiting.*eruptions|eruptions.*waiting/ })).toBeVisible();
  await expect(dialog.getByText("Nothing selected")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Make selected SEM equations fit-ready" }).click();

  await expect(dialog.getByText("272 complete rows included.")).toBeVisible();
  await expect(dialog.getByText("marginal factor")).toBeVisible();
  await expect(dialog.getByText("given waiting")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Run MLE" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Run MLE" }).click();
  await dialog.getByRole("button", { name: "Use for simulation" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Close inference" }).click();
  await expect(page.locator(".wire-prompt.replay")).toHaveCount(0);
});
