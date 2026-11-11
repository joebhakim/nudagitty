import { expect, test } from "@playwright/test";

test("imported readings have no implicit outcome or causal-path highlight", async ({ page }) => {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "Two thermometers" }).click();
  const a = page.locator('.react-flow__node[data-id="thermometer_A"]');
  const b = page.locator('.react-flow__node[data-id="thermometer_B"]');
  const neutralReadings = async () => {
    for (const node of [a, b]) {
      await expect(node.locator("circle.node-base")).toHaveCount(1);
      await expect(node.locator(".node-base")).toHaveCSS("fill", "rgb(255, 255, 255)");
      await expect(node.locator(".flow-graph-node")).not.toHaveClass(/outcome|exposure|ancestor/);
    }
  };
  await neutralReadings();
  for (const node of [a, b]) {
    await node.click();
    if (await page.locator(".node-causal-section").getAttribute("open") === null) await page.locator(".node-causal-section > summary").click();
    await expect(page.getByRole("checkbox", { name: "outcome", exact: true })).not.toBeChecked();
  }
  await a.click();
  await page.getByRole("checkbox", { name: "outcome", exact: true }).check();
  await expect(a.locator("rect.node-base")).toHaveCount(1);
  await expect(b.locator("circle.node-base")).toHaveCount(1);
  await expect(a.locator(".node-base")).toHaveCSS("fill", "rgb(255, 255, 255)");
  await page.getByRole("checkbox", { name: "outcome", exact: true }).uncheck();
  await neutralReadings();
  await page.reload();
  await neutralReadings();
});

test("fits paired measurements, preserves observations, and makes calibration edits reversible", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/examples/two-thermometers");
  const plot = (id: string) => page.locator(`.react-flow__node[data-id="${id}"] .node-distribution-graphic`);
  const reading = plot("thermometer_A"), latent = plot("temperature");
  await expect(page.locator(".edge-value-number")).toHaveText(["?", "?"]);
  await expect(reading.locator("title")).toContainText("160 finite values");
  await expect(latent).not.toHaveAttribute("data-model-mean", /\d/);
  const observed = await reading.locator("title").textContent();
  await page.locator(".fit-model-button").click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  const fit = page.getByRole("region", { name: "Model fit results" });
  await expect(dialog.getByRole("button", { name: "Fit", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Use these assumptions" }).click();
  await expect(dialog.getByText("160 rows · 0 excluded")).toBeVisible();
  await expect(page.locator(".edge-value-context")).toHaveText(["fixed β", "fixed β"]);
  await expect(latent).not.toHaveAttribute("data-model-mean", /\d/);
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(fit.locator(".inference-result-table").first().locator("tbody tr")).toHaveCount(8);
  const estimate = async (name: string) => Number(await fit.locator(".inference-result-table").first().locator("tr").filter({ has: page.getByRole("cell", { name, exact: true }) }).locator("td").nth(1).innerText());
  expect(await estimate("room temperature · Mean")).toBeCloseTo(19.7743, 3);
  expect(await estimate("room temperature · SD")).toBeCloseTo(1.81145, 3);
  expect(await estimate("thermometer A · Residual SD")).toBeCloseTo(0.69220, 3);
  expect(await estimate("thermometer B · Residual SD")).toBeCloseTo(1.31930, 3);
  await fit.getByText("Inferred latent values · 160 rows", { exact: true }).click();
  await expect(fit.locator(".measurement-latent-table tbody tr")).toHaveCount(160);
  console.log("Fitted parameters:", await fit.locator(".inference-result-table").first().innerText());
  console.log("First inferred temperature:", await fit.locator(".measurement-latent-table tbody tr").first().innerText());
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  await expect(latent).toHaveAttribute("data-model-mean", /\d/);
  expect(Math.abs(Number(await latent.getAttribute("data-model-mean")) - 19.7743)).toBeLessThan(0.7);
  await expect(reading.locator("title")).toContainText("160 finite values");
  // Fixed calibration stays labeled fixed, even when other quantities have been fitted.
  await expect(page.locator(".edge-value-context")).toHaveText(["fixed β", "fixed β"]);
  await fit.getByRole("button", { name: "Refit…" }).click();
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  // Clearing latent draws switches the whole fitted group and preserves recorded rows.
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
  await page.locator(".node-scenario-section > summary").click();
  await expect(page.locator(".factor-simulation-controls")).toContainText("together");
  await page.getByLabel("thermometer_A generation source", { exact: true }).selectOption("empirical");
  await expect(latent).not.toHaveAttribute("data-model-mean", /\d/);
  await expect(reading.locator("title")).toHaveText(observed!);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(latent).toHaveAttribute("data-model-mean", /\d/);
  await page.reload();
  await expect(latent).toHaveAttribute("data-model-mean", /\d/);
  await page.locator(".fit-model-button").click();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  await expect(fit.getByText("Inferred latent values · 160 rows", { exact: true })).toBeVisible();
  await dialog.locator(".fit-measurement-settings > summary").click();
  await dialog.getByText("Edit assumptions", { exact: true }).click();
  await dialog.getByText("room temperature → thermometer A", { exact: true }).click();
  await dialog.locator(".model-parent[open] .sem-parameter > summary:visible").first().click();
  await dialog.locator('select[aria-label="thermometer A sensitivity authority"]:visible').selectOption("estimate");
  await expect(dialog.getByRole("button", { name: "Fit", exact: true })).toBeDisabled();
  await expect(fit.getByRole("button", { name: "Use fit", exact: true })).toHaveCount(0);
  await expect(latent).not.toHaveAttribute("data-model-mean", /\d/);
  await expect(reading.locator("title")).toHaveText(observed!);
  await page.getByRole("button", { name: "Close inference" }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(latent).toHaveAttribute("data-model-mean", /\d/);
  await expect(page.locator(".edge-value-context")).toHaveText(["fixed β", "fixed β"]);
});

test("measurement fitting stays usable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/examples/two-thermometers");
  await page.locator(".fit-model-button").click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  const fit = page.getByRole("region", { name: "Model fit results" });
  await dialog.getByRole("button", { name: "Use these assumptions" }).click();
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  expect(await fit.evaluate(el => el.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const partial of [false, true]) test(`measurement setup ${partial ? "recovers a partly specified model" : "starts from the latent scaffold"}`, async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto("/examples/two-thermometers");
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
  if (partial) await page.getByRole("button", { name: "Specify model…", exact: true }).click();
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document);
  let before = partial ? await snapshot() : null;
  await page.getByRole("button", { name: partial ? "Fit thermometer A…" : "Specify and fit measurement model…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await expect(dialog.getByRole("button", { name: "Fit", exact: true })).toBeDisabled();
  const setup = dialog.getByRole("button", { name: partial ? "Replace with these assumptions" : "Use these assumptions", exact: true });
  await expect(setup).toBeVisible();
  if (partial) expect((await snapshot()).dgp.statisticalModel).toEqual(before.dgp.statisticalModel);
  else expect(await page.evaluate(() => localStorage.getItem("nudagitty.workspace.v1"))).toBeNull();
  await setup.click();
  // Fresh examples are only autosaved after the first explicit model edit.
  before ??= await snapshot();
  await expect(dialog.getByText("160 rows · 0 excluded")).toBeVisible();
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const fit = page.getByRole("region", { name: "Model fit results" });
  await fit.getByText("Inferred latent values · 160 rows", { exact: true }).click();
  await expect(fit.locator(".measurement-latent-table tbody tr")).toHaveCount(160);
  const after = await snapshot();
  expect(after.data).toEqual(before.data);
  expect(after.referenceDgp).toEqual(before.referenceDgp);
});
