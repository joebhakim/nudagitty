import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { defaultEdgeMechanism, documentFromDataFrameV3, parseCsvToDataFrame, exampleModelDocument, statisticalModelFromEquationDgp, lookupDataset } from "@nudagitty/core";

async function importReadings(page: Page) {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "Two thermometers" }).click();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
}
const plot = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"] .node-distribution-graphic`);

test("keeps many parent controls compact and reveals a selected edge through a filter", async ({ page }) => {
  const parents = Array.from({ length: 18 }, (_, index) => `x${index + 1}`);
  const names = [...parents, "y"];
  const csv = [names.join(","), ...Array.from({ length: 30 }, (_, row) => names.map((_, column) => Math.sin(row * (column + 1)) + row).join(","))].join("\n");
  const document = documentFromDataFrameV3(parseCsvToDataFrame(csv));
  for (const source of parents) {
    const id = `directed:${source}->y`;
    document.graph.edges.push({ id, source, target: "y", kind: "directed" });
    document.dgp.edgeRealizations[id] = { kind: "equation", edgeId: id, template: defaultEdgeMechanism("linear") };
  }
  document.dgp.statisticalModel = statisticalModelFromEquationDgp(document, ["y"]);
  await page.addInitScript(doc => localStorage.setItem("nudagitty.workspace.v1", JSON.stringify({ kind: "nudagitty.autosave", version: 1, savedAt: new Date().toISOString(), originExampleId: null, document: doc })), document);
  await page.goto("/workbench");
  await page.locator('.react-flow__node[data-id="y"] .node-label').dispatchEvent("click");
  const editor = page.locator(".shared-model-editor");
  const list = editor.locator(".model-parent-list");
  await expect(editor.locator(".model-parent")).toHaveCount(18);
  expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  expect(await list.evaluate(element => element.clientHeight)).toBeLessThanOrEqual(360);
  for (const row of await editor.locator(".model-parent > summary").all()) expect((await row.boundingBox())!.height).toBeLessThanOrEqual(32);
  await editor.getByLabel("Find parent").fill("x1");
  await page.locator('.react-flow__edge[data-id="directed:x18->y"] .edge-hit').dispatchEvent("pointerdown");
  const focused = editor.locator('.model-parent[data-edge-id="directed:x18->y"]');
  await expect(editor.getByLabel("Find parent")).toHaveValue("");
  await expect(focused).toHaveClass(/focused-contribution/);
  await expect(focused).toHaveAttribute("open");
  await expect(focused.locator("summary").first()).toBeInViewport();
  await focused.getByLabel(/ contribution form$/).selectOption("quadratic");
  await editor.getByLabel("y distribution", { exact: true }).selectOption("student_t");
  await page.locator('.react-flow__node[data-id="y"] .node-label').dispatchEvent("click");
  await expect(focused).toHaveAttribute("open");
  await expect(focused.getByLabel(/ contribution form$/)).toHaveValue("quadratic");
  await expect(editor.getByLabel("y distribution", { exact: true })).toHaveValue("student_t");
  await expect(editor.locator(".model-parent")).toHaveCount(18);
});

async function fitSelectedModel(page: Page) {
  await page.locator(".selection-editor .generation-fit").first().click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
const parameterRow = (page: Page, id: string) => page.locator(`.selection-editor details[data-parameter-id="${id}"]`);

test("uses the same model editor on a variable and its edge, preserving observations and root fit", async ({ page }) => {
  await importReadings(page);
  for (const id of ["thermometer_A", "thermometer_B"]) {
    await page.locator(`.react-flow__node[data-id="${id}"]`).click();
    await page.getByLabel(`${id} distribution`, { exact: true }).selectOption("normal");
    await fitSelectedModel(page);
  }
  const snapshot = () => page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
    return { data: doc.data, a: doc.scenario.runBindings.find((binding: { factorIds: string[] }) => binding.factorIds.includes("factor:thermometer_A")) };
  });
  const original = await snapshot();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
  await page.locator('.react-flow__node[data-id="thermometer_B"]').click();
  const shared = page.locator(".shared-model-editor");
  const parent = shared.locator(".model-parent");
  await expect(shared).toContainText("Model for thermometer B");
  await expect(parent).toHaveAttribute("open");
  await shared.getByLabel("thermometer_B distribution", { exact: true }).selectOption("student_t");
  await shared.getByLabel(/ contribution form$/).selectOption("quadratic");
  await expect(parent.locator(".sem-parameter")).toHaveCount(2);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator('.react-flow__node[data-id="thermometer_B"]').click();
  await expect(parent).toHaveAttribute("open");
  await expect(shared.getByLabel("thermometer_B distribution", { exact: true })).toHaveValue("student_t");
  await expect(shared.getByLabel(/ contribution form$/)).toHaveValue("quadratic");
  await shared.getByLabel(/ contribution form$/).selectOption("linear");
  await shared.getByLabel("thermometer_B distribution", { exact: true }).selectOption("normal");
  await fitSelectedModel(page);
  const rows = lookupDataset("two-thermometers")!.rows;
  const mean = (column: number) => rows.reduce((sum, row) => sum + row[column]!, 0) / rows.length;
  const ma = mean(0), mb = mean(1);
  const slope = rows.reduce((sum, row) => sum + (row[0]! - ma) * (row[1]! - mb), 0) / rows.reduce((sum, row) => sum + (row[0]! - ma) ** 2, 0);
  const coefficient = parameterRow(page, "factor:directed:thermometer_A->thermometer_B:coefficient");
  expect(Number((await coefficient.locator("summary").first().innerText()).match(/[-+]?\d*\.\d+/)![0])).toBeCloseTo(slope, 3);
  await page.locator(".react-flow__edge .edge-hit").dispatchEvent("pointerdown");
  await expect(shared.getByLabel("thermometer_B distribution", { exact: true })).toHaveValue("normal");
  await expect(coefficient.locator("summary").first()).toContainText("fitted");
  expect(await snapshot()).toEqual(original);
});

test("fits an imported marginal from the sidebar, preserves data, and replaces it reversibly", async ({ page }) => {
  await importReadings(page);
  const editor = page.getByLabel("Distribution model", { exact: true });
  const a = plot(page, "thermometer_A"), b = plot(page, "thermometer_B");
  const observedA = (await a.locator("title").textContent())!.split(" Model:")[0]!, observedB = await b.locator("title").textContent();
  await expect(page.locator(".node-data-details")).not.toHaveAttribute("open");
  await expect(page.locator(".node-causal-section")).not.toHaveAttribute("open");
  await expect(editor.locator(".generation-fit")).toBeDisabled();
  await expect(editor.getByLabel("thermometer_A distribution", { exact: true })).toHaveValue("");
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("normal");
  await expect(a).not.toHaveAttribute("data-model-mean", /\d/);
  await fitSelectedModel(page);
  await expect(editor.locator(".generation-fit")).toBeEnabled();
  const values = lookupDataset("two-thermometers")!.rows.map(row => row[0]!);
  const average = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - average) ** 2, 0) / values.length);
  const estimate = async (label: string) => Number((await parameterRow(page, `marginal:thermometer_A:${label === "SD" ? "scale" : "location"}`).locator("summary").first().innerText()).match(/[-+]?\d*\.?\d+/)![0]);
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
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("laplace");
  await expect(editor.getByText("Unfitted changes", { exact: true })).toBeVisible();
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await editor.getByRole("button", { name: "Discard changes" }).click();
  await expect(editor.getByLabel("thermometer_A distribution", { exact: true })).toHaveValue("normal");
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("laplace");
  await fitSelectedModel(page);
  await expect(editor.locator(".generation-fit")).toBeEnabled();
  await expect(editor.getByLabel("thermometer_A distribution", { exact: true })).toHaveValue("laplace");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByLabel("thermometer_A distribution", { exact: true })).toHaveValue("normal");
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await page.reload();
  await page.locator('.react-flow__node[data-id="thermometer_A"]').click();
  await expect(editor.locator(".generation-fit")).toBeEnabled();
  expect(await estimate("Mean")).toBeCloseTo(average, 3);

  await parameterRow(page, "marginal:thermometer_A:location").locator("summary").first().click();
  await editor.getByLabel("Mean authority", { exact: true }).selectOption("fixed");
  await editor.getByLabel("Mean", { exact: true }).fill("20");
  await editor.locator(".sem-parameter[open] > summary").click();
  await parameterRow(page, "marginal:thermometer_A:scale").locator("summary").first().click();
  await editor.getByLabel("SD authority", { exact: true }).selectOption("fixed");
  await editor.getByLabel("SD", { exact: true }).fill("-1");
  await editor.locator(".sem-parameter[open] > summary").click();
  await editor.getByRole("button", { name: "Apply parameters" }).click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await parameterRow(page, "marginal:thermometer_A:scale").locator("summary").first().click();
  await editor.getByLabel("SD", { exact: true }).fill("2");
  await editor.locator(".sem-parameter[open] > summary").click();
  await editor.getByRole("button", { name: "Apply parameters" }).click();
  await expect(parameterRow(page, "marginal:thermometer_A:scale").locator("summary").first()).toContainText("fixed");
  expect(await estimate("Mean")).toBe(20);
  expect(await estimate("SD")).toBe(2);
  await expect(a.locator("title")).toContainText(observedA);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(parameterRow(page, "marginal:thermometer_A:scale").locator("summary").first()).toContainText("fitted");
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("uniform");
  await expect(editor.getByText("Fitting not implemented. Set parameters manually.", { exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: /Fit to data|Refit|Fit replacement/ })).toHaveCount(0);
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  await expect(page.locator(".node-scenario-section")).not.toHaveAttribute("open");
  await expect(editor.locator(".eq-body")).toContainText("half-width");
  await editor.getByRole("button", { name: "Apply parameters" }).click();
  await expect(editor.getByLabel("thermometer_A distribution", { exact: true })).toHaveValue("uniform");
  await expect(a).toHaveAttribute("data-model-mean", /\d/);
  expect(Number(await a.getAttribute("data-model-mean"))).toBeLessThan(0.5);
  await expect(a.locator("title")).toContainText(observedA);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByLabel("thermometer_A distribution", { exact: true })).toHaveValue("normal");
  await expect(a).toHaveAttribute("data-model-mean", oldDraw!);
  expect(await estimate("Mean")).toBeCloseTo(average, 3);
  await expect(a.locator("title")).toContainText(observedA);

  // The same chooser can change the variable kind without changing the attached observations.
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("lognormal");
  await fitSelectedModel(page);
  await expect(editor.locator(".generation-fit")).toBeEnabled();
  const logMean = values.reduce((sum, value) => sum + Math.log(value), 0) / values.length;
  expect(await estimate("Log mean")).toBeCloseTo(logMean, 3);
  await expect(a.locator("title")).toContainText(observedA);
});

test("abandons a pending fit when closing its dialog, then allows a fresh fit", async ({ page }) => {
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
  await page.locator(".selection-editor .generation-fit").click();
  await page.getByRole("dialog", { name: "Fit selected graph factors" }).getByRole("button", { name: "Fit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Fitting…", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close inference" }).click();
  await page.locator('.react-flow__node[data-id="thermometer_B"]').click();
  await page.getByLabel("thermometer_B distribution", { exact: true }).selectOption("normal");
  await fitSelectedModel(page);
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

test("keeps independent observation axes and one explorer through model setup and fitting", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1000 });
  await importReadings(page);
  const explorer = page.getByLabel("Explore observations", { exact: true });
  await expect(explorer).toHaveCount(1);
  await page.getByLabel("Explore X", { exact: true }).selectOption("thermometer_B");
  await page.getByLabel("Explore Y", { exact: true }).selectOption("thermometer_A");
  const dataAndQuestion = () => page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
    return { data: doc.data, analysis: doc.analysis, roles: doc.graph.nodes.map((n: { id: string; roles: unknown }) => [n.id, n.roles]) };
  });
  const before = await dataAndQuestion();
  await page.getByRole("button", { name: "Specify model…", exact: true }).click();
  await page.getByLabel("thermometer_A distribution", { exact: true }).selectOption("normal");
  await expect(explorer).toHaveCount(1);
  await expect(page.getByLabel("Explore X", { exact: true })).toHaveValue("thermometer_B");
  await page.getByRole("button", { name: "Fit thermometer A…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Fit selected graph factors" });
  await dialog.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(explorer).toHaveCount(1);
  await expect(page.getByLabel("Explore X", { exact: true })).toHaveValue("thermometer_B");
  await expect(page.getByLabel("Explore Y", { exact: true })).toHaveValue("thermometer_A");
  await expect(explorer.locator(".scatter-regression")).toHaveCount(0);
  expect(await dataAndQuestion()).toEqual(before);
});
