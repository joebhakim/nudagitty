import { expect, test } from "@playwright/test";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
test.use({ launchOptions: executablePath ? { executablePath } : {} });

test("renders the example catalog as compact boxless setup scripts", async ({ page }) => {
  await page.goto("/setup-summary.html");
  await expect(page.getByRole("heading", { name: "Compact setup summary" })).toBeVisible();

  const scripts = page.locator(".setup-summary-script");
  expect(await scripts.count()).toBeGreaterThan(60);
  const text = await scripts.allTextContents();
  expect(text.every((script) => !/[┌┬┐├┼┤│└┴┘]/u.test(script))).toBe(true);
  expect(text.every((script) => script.includes("keys"))).toBe(true);

  const filter = page.getByRole("searchbox", { name: "filter examples" });
  await filter.fill("lalonde-fit-recover-2part");
  await expect(scripts).toHaveCount(1);
  await expect(page.getByRole("status")).toContainText(/^1 \/ /);
  await expect(scripts.first()).toContainText("imposed   +1794");
  await expect(scripts.first()).toContainText("effect    *  authored");
});

test("keeps the summary page within a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/setup-summary.html");
  await expect(page.locator(".setup-summary-script").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
