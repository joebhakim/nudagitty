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
  await page.getByRole("button", { name: "Fit model", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await expect(dialog.getByRole("button", { name: "Run MLE" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Use these assumptions" }).click();
  await expect(dialog.getByText("160 complete rows included.")).toBeVisible();
  await expect(page.locator(".edge-value-context")).toHaveText(["fixed β", "fixed β"]);
  await expect(latent).not.toHaveAttribute("data-model-mean", /\d/);
  await dialog.getByRole("button", { name: "Run MLE" }).click();
  await expect(dialog.locator(".inference-result-table").first().locator("tbody tr")).toHaveCount(4);
  const estimate = async (name: string) => Number(await dialog.locator(".inference-result-table").first().locator("tr").filter({ has: page.getByRole("cell", { name, exact: true }) }).locator("td").nth(1).innerText());
  expect(await estimate("room temperature mean")).toBeCloseTo(19.7743, 3);
  expect(await estimate("room temperature SD")).toBeCloseTo(1.81145, 3);
  expect(await estimate("thermometer A noise SD")).toBeCloseTo(0.69220, 3);
  expect(await estimate("thermometer B noise SD")).toBeCloseTo(1.31930, 3);
  await dialog.getByText("Inferred latent values · 160 rows", { exact: true }).click();
  await expect(dialog.locator(".measurement-latent-table tbody tr")).toHaveCount(160);
  console.log("Fitted parameters:", await dialog.locator(".inference-result-table").first().innerText());
  console.log("First inferred temperature:", await dialog.locator(".measurement-latent-table tbody tr").first().innerText());
  await dialog.getByRole("button", { name: "Use for simulation", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "In use for simulation" })).toBeDisabled();
  await expect(latent).toHaveAttribute("data-model-mean", /\d/);
  expect(Math.abs(Number(await latent.getAttribute("data-model-mean")) - 19.7743)).toBeLessThan(0.7);
  await expect(reading.locator("title")).toContainText("160 finite values");
  // Fixed calibration stays labeled fixed, even when other quantities have been fitted.
  await expect(page.locator(".edge-value-context")).toHaveText(["fixed β", "fixed β"]);
  await dialog.locator(".graph-inference-grid > section").evaluateAll(sections => sections.forEach(section => { section.scrollTop = 0; }));
  await page.screenshot({ path: "screenshots/verify/thermometers-fit.png", fullPage: true });
  await dialog.getByRole("button", { name: "Run MLE" }).click();
  await dialog.getByRole("button", { name: "Use for simulation", exact: true }).click();
  await expect(dialog.locator(".run-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Close inference" }).click();
  await page.reload();
  await expect(latent).toHaveAttribute("data-model-mean", /\d/);
  await page.getByRole("button", { name: "Fit model", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "In use for simulation" })).toBeDisabled();
  await expect(dialog.getByText("Inferred latent values · 160 rows", { exact: true })).toBeVisible();
  await dialog.getByText("Edit assumptions", { exact: true }).click();
  await dialog.getByText("room temperature → thermometer A", { exact: true }).click();
  await dialog.getByLabel("thermometer A sensitivity authority", { exact: true }).selectOption("estimate");
  await expect(dialog.getByRole("button", { name: "Run MLE" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Use for simulation", exact: true })).toBeDisabled();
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
  await page.getByRole("button", { name: "Fit model", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await dialog.getByRole("button", { name: "Use these assumptions" }).click();
  await dialog.getByRole("button", { name: "Run MLE" }).click();
  await dialog.getByRole("button", { name: "Use for simulation", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "In use for simulation" })).toBeDisabled();
  expect(await dialog.evaluate(el => el.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "screenshots/verify/thermometers-phone.png", fullPage: true });
});
