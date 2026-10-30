import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

// A6 is deliberately an app-level characterization pass. It drives the real
// example picker and editors, checks the numerical facts exposed by the UI, and
// leaves small screenshots for the shape judgments that should remain human.
//
//   npm run oracle:simulation
//   PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium npm run oracle:simulation

const OUTPUT = path.join(process.cwd(), "screenshots", "a6");
const observations: Array<Record<string, unknown>> = [];


test.beforeAll(() => mkdirSync(OUTPUT, { recursive: true }));

test.afterAll(() => {
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(OUTPUT, "report.json"), `${JSON.stringify({ commit, recordedAt: new Date().toISOString(), observations }, null, 2)}\n`);
});

test("normal root: authored parameters and resampling", async ({ page }) => {
  test.setTimeout(90_000);
  await loadExample(page, "Count outcome: a care program and ER visits");
  await selectNode(page, "baseline illness");
  const editor = page.getByLabel("Variable Illness");
  await setNumber(editor.locator(".eq-num").first(), editor, "10");
  await waitForTitle(page, "baseline illness", (title) => Math.abs(sampleMean(title) - 10) < .12 && Math.abs(sampleSd(title) - 1) < .1);
  await setNumber(editor.locator(".eq-parameter").filter({ hasText: "standard deviation" }).locator(".eq-num"), editor, "2");

  const firstTitle = await waitForTitle(page, "baseline illness", (title) => Math.abs(sampleMean(title) - 10) < .12 && Math.abs(sampleSd(title) - 2) < .1);
  const firstMean = sampleMean(firstTitle);
  expect(Math.abs(firstMean - 10)).toBeLessThan(0.12);
  await openMarginal(editor);
  await editor.locator(".node-distribution-details").screenshot({ path: shot("normal-root.png"), animations: "disabled" });

  const advanced = page.locator("details").filter({ has: page.getByText("Advanced diagnostics and artifacts", { exact: true }) });
  await advanced.locator("summary").click();
  const resample = advanced.getByRole("button", { name: "resample draws" });
  await resample.click();
  const secondTitle = await waitForTitle(page, "baseline illness", (title) => title !== firstTitle && Number.isFinite(sampleSd(title)));
  expect(Math.abs(sampleSd(secondTitle) - 2)).toBeLessThan(.1);
  expect(secondTitle).not.toBe(firstTitle);
  await editor.locator(".node-distribution-details").screenshot({ path: shot("normal-root-resampled.png"), animations: "disabled" });

  observations.push({
    case: "normal root",
    example: "Count outcome: a care program and ER visits; Illness edited to Normal(10, 2)",
    result: "pass",
    firstMean,
    resampledMean: sampleMean(secondTitle),
    manualCheck: "normal-root.png and normal-root-resampled.png should both be bell-shaped around 10 with roughly the authored spread"
  });
});

test("Poisson response and hard do intervention", async ({ page }) => {
  test.setTimeout(90_000);
  await loadExample(page, "Count outcome: a care program and ER visits");
  const illnessBefore = await plotTitle(page, "baseline illness");

  await selectNode(page, "ER visits (count)");
  const visitsEditor = page.getByLabel("Variable Visits");
  await expect(visitsEditor.getByLabel("Response law")).toHaveValue("poisson");
  await openMarginal(visitsEditor);
  const freeVisitsMean = sampleMean(await plotTitle(page, "ER visits (count)"));
  expect(freeVisitsMean).toBeGreaterThan(3);
  await visitsEditor.locator(".node-distribution-details").screenshot({ path: shot("poisson-count.png"), animations: "disabled" });

  await selectNode(page, "care program");
  const programEditor = page.getByLabel("Variable Program");
  await programEditor.locator("summary").filter({ hasText: "Scenario" }).click();
  const doInput = programEditor.getByLabel("hard do value");
  await doInput.fill("0");
  await expect(programEditor.locator(".hard-do-editor")).toContainText("active");
  const do0Mean = await waitForMean(page, "ER visits (count)", (value) => Math.abs(value - freeVisitsMean) > 0.05);
  await doInput.fill("1");
  const do1Mean = await waitForMean(page, "ER visits (count)", (value) => Math.abs(value - do0Mean) > 0.2);

  expect(do1Mean).toBeLessThan(do0Mean * 0.7);
  expect(sampleMean(await plotTitle(page, "care program"))).toBe(1);
  expect(sampleSd(await plotTitle(page, "care program"))).toBe(0);
  const illnessAfter = await plotTitle(page, "baseline illness");
  expect(Math.abs(sampleSd(illnessAfter) - 1)).toBeLessThan(.1);
  expect(Math.abs(sampleMean(illnessAfter) - sampleMean(illnessBefore))).toBeLessThan(0.1);
  await page.screenshot({ path: shot("hard-do.png"), fullPage: true, animations: "disabled" });

  observations.push({
    case: "Poisson response + hard do",
    example: "Count outcome: a care program and ER visits",
    result: "pass",
    freeVisitsMean,
    doProgram0Mean: do0Mean,
    doProgram1Mean: do1Mean,
    ancestorDistributionUnchanged: true,
    ancestorSampleMeanBefore: sampleMean(illnessBefore),
    ancestorSampleMeanAfter: sampleMean(illnessAfter),
    manualCheck: "poisson-count.png should show non-negative integer mass and right skew; hard-do.png should show Program as a point mass"
  });
});

test("nonlinear edge gallery exposes every authored transfer shape", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Continuous treatment: a confounded dose–response");
  await selectNode(page, "recovery score");
  await page.getByLabel("Variable Recovery").getByRole("button", { name: "drug dose (mg)", exact: true }).click();
  const editor = page.getByLabel("Connection Dose to Recovery");
  const picker = editor.getByLabel("function Dose to Recovery");
  const shapes = [
    ["threshold", "nonlinear-threshold.png"],
    ["smooth threshold", "nonlinear-smooth-threshold.png"],
    ["saturating", "nonlinear-saturating.png"],
    ["piecewise", "nonlinear-piecewise.png"],
    ["Hill / Emax", "nonlinear-hill-emax.png"],
    ["log-linear", "nonlinear-log-linear.png"],
    ["power law", "nonlinear-power-law.png"],
    ["monotone spline", "nonlinear-monotone-spline.png"]
  ] as const;

  for (const [label, file] of shapes) {
    await picker.click();
    await page.getByRole("option").filter({ has: page.getByText(label, { exact: true }) }).click();
    await expect(picker).toContainText(label);
    // The edge editor is a draft surface; verify the chosen form survives the next render before recording
    // its shape, rather than capturing a transient option-menu state.
    await page.waitForTimeout(250);
    await expect(picker).toContainText(label);
    await editor.locator(".edge-transfer-plot").screenshot({ path: shot(file), animations: "disabled" });
  }
  observations.push({
    case: "nonlinear edge forms",
    example: "Continuous treatment: Dose → Recovery draft preview",
    result: "pass",
    forms: shapes.map(([label]) => label),
    manualCheck: "the nonlinear-*.png previews should match their named threshold, sigmoid, plateau, knot, Emax, logarithmic, power, and monotone-spline shapes"
  });
});

test("collider selection is visibly distinct from intervention", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Collider: great food, bad service");
  await expect(page.getByLabel("Analysis sample")).toBeVisible();
  await expect(page.getByLabel("Analysis sample")).toContainText("worth visiting");
  const selectedFoodMean = sampleMean(await plotTitle(page, "food quality"));
  expect(selectedFoodMean).toBeGreaterThan(0.5);
  await page.screenshot({ path: shot("collider-selected-sample.png"), fullPage: true, animations: "disabled" });

  await selectNode(page, "worth visiting");
  const editor = page.getByLabel("Variable Worth_visiting");
  await editor.locator("summary").filter({ hasText: "Scenario" }).click();
  await editor.getByLabel("hard do value").fill("1");
  // The explicit filter remains recorded, but a fixed collider accepts every proposed row.
  await expect(page.getByLabel("Analysis sample")).toContainText("samples 5000 / 5000");
  expect(Math.abs(sampleMean(await plotTitle(page, "food quality")))).toBeLessThan(0.07);
  expect(Math.abs(sampleMean(await plotTitle(page, "service quality")))).toBeLessThan(0.07);
  await expect.poll(async () => sampleMean(await plotTitle(page, "worth visiting"))).toBe(1);
  expect(sampleSd(await plotTitle(page, "worth visiting"))).toBe(0);
  await page.screenshot({ path: shot("collider-intervened.png"), fullPage: true, animations: "disabled" });

  observations.push({
    case: "selection versus intervention",
    example: "Collider: great food, bad service",
    result: "pass",
    selectedFoodMean,
    details: "Under do(Worth_visiting=1), the collider becomes a point mass, every row passes the retained filter, and both root means return to zero.",
    manualCheck: "collider-selected-sample.png should show the selected tradeoff; collider-intervened.png should retain the population relationship while fixing only the collider"
  });
});

function shot(name: string): string {
  return path.join(OUTPUT, name);
}

async function loadExample(page: Page, title: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Examples").click();
  const domain = title.startsWith("Effect modification:")
    ? "Term disambiguation"
    : title.startsWith("The confounder joint:")
      ? "Dependence & copulas"
      : title.startsWith("What If:")
        ? "Epidemiology / public health"
    : title.startsWith("Job training")
      ? "Simulation design / DGMs"
      : "Classic DAG patterns";
  const domainButton = page.locator(".example-domain-list").getByRole("button", { name: domain });
  if (await domainButton.count()) await domainButton.click();
  await page.getByRole("menuitem").filter({ has: page.getByText(title, { exact: true }) }).click();
  const closeGlossary = page.getByRole("button", { name: "Close glossary" });
  if (await closeGlossary.isVisible().catch(() => false)) await closeGlossary.click();
  await expect(page.getByLabel("Examples")).toContainText(title);
  await expect(page.getByLabel("Editable causal graph")).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await page.getByLabel("Model distribution context").selectOption("scenario");
  await expect(page.locator(".node-distribution-graphic[data-model-mean]").first()).toBeAttached();
}

async function selectNode(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Fit View", exact: true }).click();
  await graphNode(page, label).click();
}

function graphNode(page: Page, label: string): Locator {
  return page.locator(".react-flow__node").filter({ hasText: label }).first();
}

async function plotTitle(page: Page, label: string): Promise<string> {
  const title = graphNode(page, label).locator(".node-distribution-plot title");
  await expect(title).toHaveCount(1);
  return (await title.textContent()) ?? "";
}

async function waitForTitle(page: Page, label: string, predicate: (title: string) => boolean): Promise<string> {
  let title = "";
  await expect.poll(async () => {
    title = await plotTitle(page, label);
    return predicate(title);
  }).toBe(true);
  return title;
}

function sampleMean(title: string): number {
  const match = /Mean ([+-]?[0-9.eE]+)/.exec(title);
  return match ? Number(match[1]) : Number.NaN;
}

function sampleSd(title: string): number {
  const match = /SD ([+-]?[0-9.eE]+)/.exec(title);
  return match ? Number(match[1]!.replace(/\.$/, "")) : Number.NaN;
}

async function openMarginal(editor: Locator): Promise<void> {
  const details = editor.locator(".node-data-details");
  if (await details.getAttribute("open") === null) await details.locator("summary").first().click();
  await expect(editor.locator(".node-distribution-details svg")).toBeVisible();
}

async function waitForMean(page: Page, label: string, predicate: (value: number) => boolean): Promise<number> {
  let value = Number.NaN;
  await expect.poll(async () => {
    value = sampleMean(await plotTitle(page, label));
    return predicate(value);
  }).toBe(true);
  return value;
}


async function setNumber(cell: Locator, editor: Locator, value: string) {
  await cell.click();
  const input = editor.locator(".eq-pop-input");
  await input.fill(value);
  await input.press("Enter");
}
