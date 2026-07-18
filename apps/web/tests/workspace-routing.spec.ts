import { expect, test } from "@playwright/test";

test.setTimeout(120_000);

test("canonical example route becomes an attributed workspace on first edit and restores on reload", async ({ page }) => {
  await page.goto("/examples/simpson-severity");

  await expect(page).toHaveURL(/\/examples\/simpson-severity$/);
  await expect(page.getByLabel("Examples")).toContainText("Simpson's paradox");
  await expect(page.getByLabel("Examples")).not.toContainText("Modified");

  await page.locator(".react-flow__node").filter({ hasText: "Severity" }).click({ force: true });
  await page.locator(".editor-column").getByRole("button", { name: "Adjust", exact: true }).click();

  await expect(page).toHaveURL(/\/workbench$/);
  await expect(page.getByLabel("Examples")).toContainText("Workspace");
  await expect(page.getByLabel("Examples")).toContainText("Based on Simpson's paradox");
  await expect(page.getByLabel("Examples")).toContainText("Modified");

  await page.goBack();
  await expect(page).toHaveURL(/\/examples\/simpson-severity$/);
  await expect(page.getByLabel("Examples")).not.toContainText("Modified");
  await page.goForward();
  await expect(page).toHaveURL(/\/workbench$/);
  await expect(page.locator(".workspace-status-banner")).toContainText("Restored your autosaved workspace");

  await page.reload();
  await expect(page).toHaveURL(/\/workbench$/);
  await expect(page.locator(".workspace-status-banner")).toContainText("Restored your autosaved workspace");
  await expect(page.locator(".workspace-status-banner")).toContainText("Based on Simpson's paradox");
  await expect(page.getByLabel("Examples")).toContainText("Based on Simpson's paradox");
});

test("browsing a canonical example does not overwrite the mutable workspace", async ({ page }) => {
  await page.goto("/examples/simpson-severity");
  await page.locator(".react-flow__node").filter({ hasText: "Severity" }).click({ force: true });
  await page.locator(".editor-column").getByRole("button", { name: "Adjust", exact: true }).click();
  await expect(page).toHaveURL(/\/workbench$/);

  await page.goto("/examples/tutoring-scores");
  await expect(page.getByLabel("Examples")).toContainText("Does tutoring hurt test scores");
  await expect(page.getByLabel("Examples")).not.toContainText("Modified");

  await page.goto("/workbench");
  await expect(page.locator(".workspace-status-banner")).toContainText("Restored your autosaved workspace");
  await expect(page.getByLabel("Examples")).toContainText("Based on Simpson's paradox");
  await expect(page.getByLabel("Examples")).toContainText("Modified");
});

test("legacy hash example links still open and normalize to the canonical path", async ({ page }) => {
  await page.goto("/#example=simpson-severity");
  await expect(page).toHaveURL(/\/examples\/simpson-severity$/);
  await expect(page.getByLabel("Examples")).toContainText("Simpson's paradox");
});
