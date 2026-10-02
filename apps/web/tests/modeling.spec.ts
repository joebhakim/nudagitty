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
  await expect(page.getByLabel("function waiting to eruptions")).toBeVisible();
  await expect(page.getByRole("button", { name: /Fit eruptions from data/ })).toHaveCount(0);

  await expect(page.locator(".wire-prompt.replay")).toHaveCount(0);
  await expect(page.locator(".edge-value-number")).toHaveText("?");
  await expect(page.locator(".react-flow__edge .edge-line")).toHaveCSS("stroke-dasharray", "1px, 5px");
  const defineLaw = async () => {
    await page.locator(".react-flow__edge .edge-hit").click({ force: true });
    await page.getByRole("button", { name: "Probability law for eruptions →", exact: true }).click();
  };
  await defineLaw();
  await expect(page.getByLabel("Variable eruptions", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add probability law", exact: true })).toBeInViewport();
  // Re-clicking the same target must reopen a manually collapsed editor too.
  await page.getByText("Advanced probability law", { exact: true }).click();
  await defineLaw();
  await expect(page.getByRole("button", { name: "Add probability law", exact: true })).toBeInViewport();
  await expect(page.getByText("double-click canvas to add variable")).toBeVisible();
  await waiting.click();
  if (!await page.getByRole("button", { name: "Add probability law" }).isVisible()) await page.getByText("Advanced probability law", { exact: true }).click();
  await page.getByRole("button", { name: "Add probability law" }).click();
  await page.getByLabel("waiting probability family").selectOption("normal_mixture");
  await expect(page.getByText("waiting ~ mixture of two Normal components")).toBeVisible();

  await defineLaw();
  await page.getByRole("button", { name: "Add probability law" }).click();
  await expect(page.getByText("eruptions | waiting ~ Normal · identity")).toBeVisible();

  await page.locator(".react-flow__edge").first().click({ force: true });
  await expect(page.getByText("term in eruptions’s predictor")).toBeVisible();
  await expect(page.getByLabel(/statistical basis/)).toHaveValue("linear");

  await waiting.click();
  await eruptions.click({ modifiers: ["Shift"] });
  await page.getByText("Advanced modeling", { exact: true }).click();
  await page.getByRole("button", { name: "Fit / infer selected model" }).click();

  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await expect(dialog.getByRole("heading", { name: /waiting.*eruptions|eruptions.*waiting/ })).toBeVisible();
  await expect(dialog.getByText("Nothing selected")).toHaveCount(0);
  await expect(dialog.getByText("272 complete rows included.")).toBeVisible();
  await expect(dialog.getByText("marginal factor")).toBeVisible();
  await expect(dialog.getByText("given waiting")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Run MLE" })).toBeEnabled();
  const waitingPlot = waiting.locator(".node-distribution-graphic");
  await expect(waitingPlot).not.toHaveAttribute("data-model-mean", /\d/);
  await expect(page.locator(".edge-value-number")).toHaveText("?");
  await expect(waitingPlot.locator("title")).toContainText("272 finite values");
  await dialog.getByRole("button", { name: "Run MLE" }).click();
  await dialog.getByRole("button", { name: "Use for simulation" }).click({ timeout: 60_000 });
  await expect(dialog.getByRole("button", { name: "In use for simulation" })).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText("now generate from this fitted run");
  // Fitting changes the authored model's draws while preserving the attached observations.
  await expect(waitingPlot).toHaveAttribute("data-model-mean", /\d/);
  const estimate = async (name: string) => Number(await dialog.locator(".inference-result-table tr")
    .filter({ has: page.getByRole("cell", { name, exact: true }) }).locator("td").nth(1).innerText());
  const weight = await estimate("factor:waiting:mixture-weight");
  const fittedMean = weight * await estimate("factor:waiting:component-means[1]")
    + (1 - weight) * await estimate("factor:waiting:component-means[2]");
  // Compare draws to the fitted law, which need not reproduce the observed mean exactly.
  const samplingTolerance = 5 * Number(await waitingPlot.getAttribute("data-model-sd")) / Math.sqrt(272);
  expect(Math.abs(Number(await waitingPlot.getAttribute("data-model-mean")) - fittedMean)).toBeLessThan(samplingTolerance);
  await expect(waitingPlot.locator("title")).toContainText("272 finite values");
  await dialog.getByRole("button", { name: "Run MLE" }).click();
  await dialog.getByRole("button", { name: "Use for simulation", exact: true }).click({ timeout: 60_000 });
  await expect(dialog.getByRole("button", { name: "In use for simulation" })).toBeDisabled();
  await expect(dialog.locator(".run-error")).toHaveCount(0);
  const fittedSlope = Number(await dialog.locator(".inference-result-table tr").filter({ hasText: "sem:directed:waiting->eruptions:coefficient" }).locator("td").nth(1).innerText());
  await page.getByRole("button", { name: "Close inference" }).click();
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
