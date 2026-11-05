import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { exampleModelDocument, statisticalModelFromEquationDgp, lookupDataset } from "@nudagitty/core";

async function importReadings(page: Page) {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "Two thermometers" }).click();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
}
const plot = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"] .node-distribution-graphic`);

test("edits and fits a thermometer relation through compact SEM rows", async ({ page }) => {
  await importReadings(page);
  for (const id of ["thermometer_A", "thermometer_B"]) {
    await page.locator(`.react-flow__node[data-id="${id}"]`).click();
    await page.getByLabel(`${id} distribution`, { exact: true }).selectOption("normal");
    await page.getByRole("button", { name: "Fit to data", exact: true }).click();
    await expect(page.getByRole("button", { name: "Refit", exact: true })).toBeEnabled();
  }
  const aBinding = () => page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
    return doc.scenario.runBindings.find((binding: { factorIds: string[] }) => binding.factorIds.some(id => doc.dgp.statisticalModel.factors[id].nodeId === "thermometer_A"));
  });
  const originalBinding = await aBinding();
  expect(originalBinding).toBeTruthy();
  const observations = await page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document.data);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
  await page.locator('.react-flow__node[data-id="thermometer_B"]').click();
  const editor = page.locator(".connection-editor");
  const form = editor.locator(".sem-form");
  await expect(form).not.toHaveAttribute("open");
  await expect(editor.locator(".sem-parameter > summary")).toHaveText("β? · estimate");
  await expect(editor.getByText("Equation-simulation fallback")).toHaveCount(0);
  await expect(editor.getByRole("button", { name: /Probability law for/ })).toHaveCount(0);
  await form.locator("summary").click();
  await editor.getByLabel(/statistical basis/).selectOption("quadratic");
  await form.locator("summary").click();
  await expect(editor.locator(".sem-parameter > summary")).toHaveCount(2);
  await expect(editor.locator("mark")).toContainText("β₂");
  for (const row of await editor.locator(".sem-form > summary, .sem-parameter > summary").all()) {
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(32);
  }
  const beta2 = editor.locator(".sem-parameter").nth(1);
  await beta2.locator("summary").first().click();
  await beta2.getByLabel(/ authority$/).selectOption("fixed");
  await expect(beta2.getByRole("spinbutton")).toHaveValue("0");
  await expect(beta2.locator("summary").first()).toContainText("fixed");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(beta2.locator("summary").first()).toContainText("estimate");
  await form.locator("summary").click();
  await editor.getByLabel(/statistical basis/).selectOption("linear");
  await form.locator("summary").click();
  await editor.getByRole("button", { name: "Fit model…" }).click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await expect(dialog.getByText("160 rows · 0 excluded")).toBeVisible();
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("region", { name: "Model fit results" }).getByText("In use", { exact: true })).toBeVisible();
  const summary = editor.locator(".sem-parameter > summary");
  await expect(summary).toContainText("fitted");
  const rows = lookupDataset("two-thermometers")!.rows;
  const mean = (column: number) => rows.reduce((sum, row) => sum + row[column]!, 0) / rows.length;
  const ma = mean(0), mb = mean(1);
  const slope = rows.reduce((sum, row) => sum + (row[0]! - ma) * (row[1]! - mb), 0) /
    rows.reduce((sum, row) => sum + (row[0]! - ma) ** 2, 0);
  const fitted = Number((await summary.innerText()).match(/[-+]?\d*\.?\d+/)![0]);
  expect(fitted).toBeCloseTo(slope, 3);
  expect(await aBinding()).toEqual(originalBinding);
  const fittedModel = await page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
    return { model: doc.dgp.statisticalModel, bindings: doc.scenario.runBindings };
  });
  for (const meaning of ["Statistical", "Causal"]) {
    await editor.getByRole("button", { name: meaning, exact: true }).click();
    await expect(editor.getByRole("button", { name: meaning, exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => {
      const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
      return { model: doc.dgp.statisticalModel, bindings: doc.scenario.runBindings };
    })).toEqual(fittedModel);
    await expect(summary).toContainText("fitted");
  }
  await expect(editor.getByText("Sources and notes", { exact: true })).toHaveCount(0);
  await expect(editor.locator(".edge-notes")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document.data)).toEqual(observations);
});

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


test("keeps the cars regression results in the right panel across activation, reload and model edits", async ({ page }) => {
  const document = exampleModelDocument("synthetic-cars")!;
  // Begin at the observed regression step of the workshop.
  document.graph.edges = document.graph.edges.filter(edge => !(edge.source === "engine" && edge.target === "mpg"));
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["mpg"]);
  await page.addInitScript(document => {
    if (!localStorage.getItem("nudagitty.workspace.v1")) localStorage.setItem("nudagitty.workspace.v1", JSON.stringify({
      kind: "nudagitty.autosave", version: 1, savedAt: new Date().toISOString(), originExampleId: "synthetic-cars", document
    }));
  }, document);
  await page.goto("/workbench");
  await page.locator(".fit-model-button").click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await expect(dialog.locator(".fit-scope")).toContainText("Givenweight, horsepower");
  await expect(dialog.getByLabel("Seed")).not.toBeVisible();
  await expect(dialog.locator(".inference-result-table")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const fit = page.getByRole("region", { name: "Model fit results" });
  await expect(fit.getByLabel("Saved fit")).toHaveCount(0);
  await expect(fit).toContainText("mpg given weight, horsepower");
  await expect(fit).toContainText("240 rows used · 0 incomplete rows excluded");
  await expect(fit).toContainText("Uses: mpg, weight, horsepower");
  await expect(fit).toContainText("Columns matched by row. Rows treated as independent.");
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  await expect(fit.getByRole("button", { name: "Use fit", exact: true })).toHaveCount(0);
  const estimate = async (label: string) => Number(await fit.getByRole("row").filter({ has: page.getByRole("cell", { name: label, exact: true }) }).getByRole("cell").nth(1).textContent());
  expect(await estimate("weight → mpg")).toBeCloseTo(-3.67470, 3);
  expect(await estimate("horsepower → mpg")).toBeCloseTo(-3.33358, 3);
  expect(await estimate("mpg · Intercept")).toBeCloseTo(44.97832, 3);
  expect(await estimate("mpg · Residual SD")).toBeCloseTo(2.27564, 3);
  await expect(fit.getByRole("img", { name: "Observed and replicated distributions for mpg" })).toBeVisible();
  // The fit is already active and survives reload.
  await page.reload();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  expect(await estimate("weight → mpg")).toBeCloseTo(-3.67470, 3);
  // Selecting an unfitted parent must not fall back to the MPG fit.
  await page.locator('.react-flow__node[data-id="weight"]').click();
  await expect(fit).toContainText("No fit for weight yet.");
  await expect(fit.locator(".inference-result-table")).toHaveCount(0);
  await page.locator('.react-flow__node[data-id="mpg"]').click();
  await expect(fit).toContainText("mpg given weight, horsepower");
  // The moved generation controls preserve the observations and support undo.
  await page.locator(".node-scenario-section > summary").click();
  await page.getByLabel("mpg generation source", { exact: true }).selectOption("authored");
  await expect(fit.getByText("Not in use", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  // Refitting applies the new result immediately.
  await fit.getByRole("button", { name: "Refit…" }).click();
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  await expect(fit.getByRole("combobox")).toHaveCount(0);
  // Edit through the existing model JSON entry point to invalidate the actual fit contract.
  await fit.getByRole("button", { name: "Refit…" }).click();
  await dialog.locator(".inference-settings > summary").click();
  await dialog.locator(".inference-model-contract > summary").click();
  const modelEditor = dialog.locator(".inference-model-contract textarea");
  const model = JSON.parse(await modelEditor.inputValue());
  model.parameters.find((parameter: { id: string }) => parameter.id.endsWith(":intercept")).fixed = 0;
  await modelEditor.fill(JSON.stringify(model));
  await dialog.getByRole("button", { name: "Apply model" }).click();
  await dialog.getByRole("button", { name: "Close inference" }).click();
  await expect(fit.getByRole("status")).toContainText("model or data changed");
  expect(await estimate("mpg · Intercept")).toBeCloseTo(44.97832, 3);
  await expect(fit.getByRole("button", { name: "Use fit", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(fit.getByText("In use", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document.data)).toEqual(document.data);
});
