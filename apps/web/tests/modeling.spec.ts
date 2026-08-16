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
