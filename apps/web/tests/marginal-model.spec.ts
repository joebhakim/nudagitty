import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { lookupDataset } from "@nudagitty/core";

async function importReadings(page: Page) {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "Two thermometers" }).click();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
}
const plot = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"] .node-distribution-graphic`);

test("fits an imported marginal from the sidebar, preserves data, and replaces it reversibly", async ({ page }) => {
  await importReadings(page);
  const editor = page.getByLabel("Distribution model", { exact: true });
  const a = plot(page, "thermometer_A"), b = plot(page, "thermometer_B");
  const observedA = (await a.locator("title").textContent())!.split(" Model:")[0]!, observedB = await b.locator("title").textContent();
  await expect(page.locator(".node-data-details")).not.toHaveAttribute("open");
  await expect(page.locator(".node-causal-section")).not.toHaveAttribute("open");
  await expect(editor.getByRole("button", { name: "Fit to data" })).toBeDisabled();
  await expect(editor.getByRole("combobox")).toHaveValue("");
  await editor.getByRole("combobox").selectOption("normal");
  await expect(a).not.toHaveAttribute("data-model-mean", /\d/);
  await editor.getByRole("button", { name: "Fit to data", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();
  const values = lookupDataset("two-thermometers")!.rows.map(row => row[0]!);
  const average = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - average) ** 2, 0) / values.length);
  const estimate = async (label: string) => Number(await editor.getByRole("button", { name: `Edit ${label}`, exact: true }).textContent());
  expect(await estimate("Mean")).toBeCloseTo(average, 3);
  expect(await estimate("SD")).toBeCloseTo(sd, 4);
  await expect(a).toHaveAttribute("data-model-mean", /\d/);
  expect(Math.abs(Number(await a.getAttribute("data-model-mean")) - average)).toBeLessThan(5 * sd / Math.sqrt(160));
  await expect(b).not.toHaveAttribute("data-model-mean", /\d/);
  await expect(a.locator("title")).toContainText(observedA);
  await expect(b.locator("title")).toHaveText(observedB!);
  console.log("Marginal MLE vs observations", { mean: await estimate("Mean"), sd: await estimate("SD"), expectedMean: average, expectedSD: sd });

  const oldDraw = await a.getAttribute("data-model-mean");
  await page.locator(".node-scenario-section > summary").click();
  await page.getByLabel("thermometer_A generation source", { exact: true }).selectOption("empirical");
  await expect(a).not.toHaveAttribute("data-model-mean", /\d/);
  await page.getByLabel("thermometer_A generation source", { exact: true }).selectOption("model");
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await page.locator(".node-scenario-section > summary").click();
  await editor.getByRole("combobox").selectOption("laplace");
  await expect(editor.getByText("Unfitted changes", { exact: true })).toBeVisible();
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await editor.getByRole("button", { name: "Discard changes" }).click();
  await expect(editor.getByRole("combobox")).toHaveValue("normal");
  await editor.getByRole("combobox").selectOption("laplace");
  await editor.getByRole("button", { name: "Fit replacement" }).click();
  await expect(editor.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();
  await expect(editor.getByRole("combobox")).toHaveValue("laplace");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByRole("combobox")).toHaveValue("normal");
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await page.reload();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
  await expect(editor.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();
  expect(await estimate("Mean")).toBeCloseTo(average, 3);

  await editor.getByRole("button", { name: "Edit Mean", exact: true }).click();
  await editor.getByLabel("Mean authority", { exact: true }).selectOption("fixed");
  await editor.getByLabel("Mean", { exact: true }).fill("20");
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await editor.getByRole("button", { name: "Edit SD", exact: true }).click();
  await editor.getByLabel("SD authority", { exact: true }).selectOption("fixed");
  await editor.getByLabel("SD", { exact: true }).fill("-1");
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await editor.getByRole("button", { name: "Apply parameters" }).click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await editor.getByRole("button", { name: "Edit SD", exact: true }).click();
  await editor.getByLabel("SD", { exact: true }).fill("2");
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await editor.getByRole("button", { name: "Apply parameters" }).click();
  await expect(editor.getByText("Specified", { exact: true })).toBeVisible();
  expect(await estimate("Mean")).toBe(20);
  expect(await estimate("SD")).toBe(2);
  await expect(a.locator("title")).toContainText(observedA);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByText("Fitted", { exact: true })).toBeVisible();
  await editor.getByRole("combobox").selectOption("uniform");
  await expect(editor.getByText("Fitting not implemented. Set parameters manually.", { exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: /Fit to data|Refit|Fit replacement/ })).toHaveCount(0);
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await expect(page.locator(".node-scenario-section")).not.toHaveAttribute("open");
  await expect(editor.locator(".eq-body")).toContainText("half-width");
  await editor.getByRole("button", { name: "Apply parameters" }).click();
  await expect(editor.getByRole("combobox")).toHaveValue("uniform");
  await expect(a).toHaveAttribute("data-model-mean", /\d/);
  expect(Number(await a.getAttribute("data-model-mean"))).toBeLessThan(0.5);
  await expect(a.locator("title")).toContainText(observedA);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByRole("combobox")).toHaveValue("normal");
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  expect(await estimate("Mean")).toBeCloseTo(average, 3);
  await expect(a.locator("title")).toContainText(observedA);

  // The same chooser can change the variable kind without changing the attached observations.
  await editor.getByRole("combobox").selectOption("lognormal");
  await editor.getByRole("button", { name: "Fit replacement" }).click();
  await expect(editor.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();
  const logMean = values.reduce((sum, value) => sum + Math.log(value), 0) / values.length;
  expect(await estimate("Log mean")).toBeCloseTo(logMean, 3);
  await expect(a.locator("title")).toContainText(observedA);
});

test("abandons a pending fit when selecting another variable, then allows a fresh fit", async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const transfer = Array.isArray(options) ? { transfer: options } : options;
        if (message && typeof message === "object" && "plan" in message) setTimeout(() => super.postMessage(message, transfer), 1500);
        else super.postMessage(message, transfer);
      }
    };
  });
  await importReadings(page);
  await page.getByLabel("thermometer_A distribution", { exact: true }).selectOption("normal");
  await page.getByRole("button", { name: "Fit to data", exact: true }).click();
  await expect(page.getByRole("button", { name: "Fitting…", exact: true })).toBeVisible();
  await page.locator('.react-flow__node[data-id="thermometer_B"]').click();
  await page.getByLabel("thermometer_B distribution", { exact: true }).selectOption("normal");
  await page.getByRole("button", { name: "Fit to data", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();
  await expect(plot(page, "thermometer_A")).not.toHaveAttribute("data-model-mean", /\d/);
  await expect(plot(page, "thermometer_B")).toHaveAttribute("data-model-mean", /\d/);
});
