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

test("authors an imported SEM on graph nodes and edges, then fits it", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/workbench");
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.getByRole("button").filter({ hasText: "Old Faithful" }).click();

  const waiting = page.locator('.react-flow__node[data-id="waiting"]');
  const eruptions = page.locator('.react-flow__node[data-id="eruptions"]');
  await expect(waiting).toBeVisible();
  await expect(eruptions).toBeVisible();
  await page.getByRole("button", { name: "Connect" }).click();
  await waiting.click();
  await expect(page.getByText("connect from waiting")).toBeVisible();
  await eruptions.click();

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Choose relation meaning" })).toHaveCount(0);
  await page.locator(".connection-editor .edge-causal-ledger > summary").click();
  await page.getByLabel("Arrow meaning").selectOption("generation");
  await expect(page.locator(".connection-editor .sem-form > summary")).toBeVisible();
  await expect(page.getByRole("button", { name: /Fit eruptions from data/ })).toHaveCount(0);

  await expect(page.locator(".wire-prompt.replay")).toHaveCount(0);
  await expect(page.locator(".edge-value-number")).toHaveText("?");
  await expect(page.locator(".react-flow__edge .edge-line")).toHaveCSS("stroke-dasharray", "1px, 5px");
  const defineLaw = async () => {
    await page.locator(".react-flow__edge .edge-hit").click({ force: true });
    await page.getByRole("button", { name: "Choose eruptions’s law", exact: true }).click();
  };
  await defineLaw();
  await expect(page.getByLabel("Variable eruptions", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add probability law", exact: true })).toBeInViewport();
  // Re-clicking the same target must reopen a manually collapsed editor too.
  await page.getByText("Model law", { exact: true }).click();
  await defineLaw();
  await expect(page.getByRole("button", { name: "Add probability law", exact: true })).toBeInViewport();
  await expect(page.getByText("double-click canvas to add variable")).toBeVisible();
  await waiting.click();
  await page.getByLabel("waiting distribution", { exact: true }).selectOption("normal_mixture");
  await page.getByRole("button", { name: "Fit to data", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();

  await defineLaw();
  await page.getByRole("button", { name: "Add probability law" }).click();
  await expect(page.getByText("eruptions | waiting ~ Normal · identity")).toBeVisible();

  await page.locator(".react-flow__edge").first().click({ force: true });
  await expect(page.locator(".connection-editor mark")).toContainText("waiting");
  await page.locator(".connection-editor .sem-form > summary").click();
  await expect(page.getByLabel(/statistical basis/)).toHaveValue("linear");

  await waiting.click();
  await eruptions.click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Fit model", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  const fit = page.getByRole("region", { name: "Model fit results" });
  await expect(dialog.locator(".fit-scope")).toContainText("Outcomes");
  await expect(dialog.getByText("272 rows · 0 excluded")).toBeVisible();
  await expect(dialog.getByText("marginal factor")).toHaveCount(0);
  const runFit = () => dialog.getByRole("button", { name: /Fit .*waiting.*eruptions|Fit .*eruptions.*waiting/ });
  await expect(runFit()).toBeEnabled();
  const waitingPlot = waiting.locator(".node-distribution-graphic");
  await expect(waitingPlot).toHaveAttribute("data-model-mean", /\d/);
  await expect(page.locator(".edge-value-number")).toHaveText("?");
  await runFit().click();
  await expect(dialog).not.toBeVisible({ timeout: 60_000 });
  await fit.getByRole("button", { name: "Use fit", exact: true }).click();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  // Fitting changes the model while preserving the attached observations.
  await expect(waitingPlot).toHaveAttribute("data-model-mean", /\d/);
  const estimate = async (id: string, index = 0) => Number(await fit.locator(`.inference-result-table tr:has(td[title="${id}"])`).nth(index).locator("td").nth(1).innerText());
  const weight = await estimate("factor:waiting:mixture-weight");
  const fittedMean = weight * await estimate("factor:waiting:component-means", 0)
    + (1 - weight) * await estimate("factor:waiting:component-means", 1);
  const samplingTolerance = 5 * Number(await waitingPlot.getAttribute("data-model-sd")) / Math.sqrt(272);
  expect(Math.abs(Number(await waitingPlot.getAttribute("data-model-mean")) - fittedMean)).toBeLessThan(samplingTolerance);
  await expect(waitingPlot.locator("title")).toContainText("272 finite values");
  await fit.getByRole("button", { name: "Refit…" }).click();
  await runFit().click();
  await expect(dialog).not.toBeVisible({ timeout: 60_000 });
  await fit.getByRole("button", { name: "Use fit", exact: true }).click();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  const fittedSlope = await estimate("sem:directed:waiting->eruptions:coefficient");
  await expect(page.locator(".react-flow__edge .edge-line")).toHaveCSS("stroke-dasharray", "none");
  await expect(page.locator(".edge-value-context")).toHaveText("fitted β");
  expect(Number(await page.locator(".edge-value-number").textContent())).toBeCloseTo(fittedSlope, 4);
  await expect(page.locator(".react-flow__edge title")).toContainText("active inference run");
  await expect(page.locator(".wire-prompt.replay")).toHaveCount(0);
  await waiting.click();
  await expect(page.getByText("Fitted probability factor", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".react-flow__edge .edge-line")).toHaveCSS("stroke-dasharray", "none");
  await expect(page.locator(".edge-value-context")).toHaveText("fitted β");
  expect(Number(await page.locator(".edge-value-number").textContent())).toBeCloseTo(fittedSlope, 4);
  await waiting.click();
  await expect(page.getByText("Fitted probability factor", { exact: true })).toBeVisible();
});
