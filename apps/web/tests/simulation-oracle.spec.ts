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
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const observations: Array<Record<string, unknown>> = [];

test.use({ launchOptions: executablePath ? { executablePath } : {} });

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
  await editor.getByLabel("mean", { exact: true }).fill("10");
  await waitForTitle(page, "baseline illness", (title) => title.includes("analytic Normal(10.0, 1.00)"));
  await editor.getByLabel("sd", { exact: true }).fill("2");

  const firstTitle = await waitForTitle(page, "baseline illness", (title) => title.includes("analytic Normal(10.0, 2.00)"));
  const firstMean = sampleMean(firstTitle);
  expect(Math.abs(firstMean - 10)).toBeLessThan(0.12);
  await openMarginal(editor);
  await editor.locator("details.marginal-dist").screenshot({ path: shot("normal-root.png"), animations: "disabled" });

  const advanced = page.locator("details").filter({ has: page.getByText("Advanced diagnostics and artifacts", { exact: true }) });
  await advanced.locator("summary").click();
  const resample = advanced.getByRole("button", { name: "resample draws" });
  await resample.click();
  let secondTitle = await plotTitle(page, "baseline illness");
  if (secondTitle === firstTitle) {
    await resample.click();
    secondTitle = await waitForTitle(page, "baseline illness", (title) => title !== firstTitle);
  }
  expect(secondTitle).toContain("analytic Normal(10.0, 2.00)");
  expect(secondTitle).not.toBe(firstTitle);
  await editor.locator("details.marginal-dist").screenshot({ path: shot("normal-root-resampled.png"), animations: "disabled" });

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
  await expect(visitsEditor).toContainText("count — non-negative integers (Poisson)");
  await openMarginal(visitsEditor);
  const freeVisitsMean = sampleMean(await plotTitle(page, "ER visits (count)"));
  expect(freeVisitsMean).toBeGreaterThan(3);
  await visitsEditor.locator("details.marginal-dist").screenshot({ path: shot("poisson-count.png"), animations: "disabled" });

  await selectNode(page, "care program");
  const programEditor = page.getByLabel("Variable Program");
  await programEditor.locator(".operation-selector").getByRole("button", { name: "Intervene" }).click();
  const doInput = programEditor.getByLabel("hard do value");
  await doInput.fill("0");
  await expect(programEditor.locator(".hard-do-editor")).toContainText("active");
  const do0Mean = await waitForMean(page, "ER visits (count)", (value) => Math.abs(value - freeVisitsMean) > 0.05);
  await doInput.fill("1");
  const do1Mean = await waitForMean(page, "ER visits (count)", (value) => Math.abs(value - do0Mean) > 0.2);

  expect(do1Mean).toBeLessThan(do0Mean * 0.7);
  expect(await plotTitle(page, "care program")).toContain("binary P(1)=100%");
  const illnessAfter = await plotTitle(page, "baseline illness");
  expect(illnessAfter).toContain("analytic Normal(0.00, 1.00) (root distribution)");
  expect(Math.abs(sampleMean(illnessAfter) - sampleMean(illnessBefore))).toBeLessThan(0.1);
  await page.screenshot({ path: shot("hard-do.png"), fullPage: true, animations: "disabled" });

  observations.push({
    case: "Poisson response + hard do",
    example: "Count outcome: a care program and ER visits",
    result: "pass",
    freeVisitsMean,
    doProgram0Mean: do0Mean,
    doProgram1Mean: do1Mean,
    ancestorAnalyticDistributionUnchanged: true,
    ancestorSampleMeanBefore: sampleMean(illnessBefore),
    ancestorSampleMeanAfter: sampleMean(illnessAfter),
    manualCheck: "poisson-count.png should show non-negative integer mass and right skew; hard-do.png should show Program as a point mass"
  });
});

test("binary root and crossover effect modification", async ({ page }) => {
  test.setTimeout(90_000);
  await loadExample(page, "Effect modification: a crossover (disordinal) interaction");
  await selectNode(page, "Regime");
  const regimeEditor = page.getByLabel("Variable Regime");
  await regimeEditor.getByLabel("p", { exact: true }).fill("0.25");
  const regimeTitle = await waitForTitle(page, "Regime", (title) => title.includes("binary P(1)=25%"));
  expect(binaryProbability(regimeTitle)).toBeCloseTo(0.25, 3);
  await expect(graphNode(page, "Regime").locator(".distribution-binary-label")).toHaveText(["0", "1"]);
  await graphNode(page, "Regime").screenshot({ path: shot("binary-root.png"), animations: "disabled" });

  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  const modifierOutput = page.locator(".moderator-effect-output");
  await expect(modifierOutput).toBeVisible();
  await expect(modifierOutput).toContainText("Regime=0");
  await expect(modifierOutput).toContainText("Regime=1");
  const facetText = await modifierOutput.locator(".effect-facet-head").allTextContents();
  const effects = facetText.slice(1).map(signedNumber);
  expect(effects[0]).toBeGreaterThan(0.7);
  expect(effects[1]).toBeLessThan(-0.7);
  await page.screenshot({ path: shot("crossover.png"), fullPage: true, animations: "disabled" });

  observations.push({
    case: "binary root + crossover",
    example: "Effect modification: a crossover (disordinal) interaction; Regime edited to Bernoulli(.25)",
    result: "pass",
    regimeProbability: binaryProbability(regimeTitle),
    subgroupEffects: effects,
    manualCheck: "binary-root.png should contain only 0/1 bars; crossover.png should show Regime flipping the treatment edge (the opposite subgroup signs are recorded numerically)"
  });
});

test("categorical support", async ({ page }) => {
  test.setTimeout(90_000);
  await loadExample(page, "Categorical treatment: three drug regimens");
  await selectNode(page, "drug regimen");
  const editor = page.getByLabel("Variable Regimen");
  await expect(editor).toContainText("categorical");
  await openMarginal(editor);
  await expect(page.locator(".category-outcome-plot").first()).toBeVisible();
  await editor.locator("details.marginal-dist").screenshot({ path: shot("categorical-support.png"), animations: "disabled" });

  observations.push({
    case: "categorical support",
    example: "Categorical treatment: three drug regimens",
    result: "pass",
    manualCheck: "categorical-support.png should have mass only at category ids 0, 1, and 2"
  });
});

test("semicontinuous zero spike and positive tail", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Job training → earnings (two-part DGP, recover +$1,794)");
  await selectNode(page, "earnings '78");
  const editor = page.getByLabel("Variable Earnings_78");
  await expect(editor).toContainText("two-part");
  await expect(editor.locator(".amount-choice")).toContainText("levels");
  await openMarginal(editor);
  await expect(editor.locator(".marg-spike")).toBeVisible();
  const zeroPercent = await spikePercent(editor);
  expect(zeroPercent).toBeGreaterThanOrEqual(7);
  expect(zeroPercent).toBeLessThanOrEqual(15);
  await editor.locator("details.marginal-dist").screenshot({ path: shot("semicontinuous.png"), animations: "disabled" });

  observations.push({
    case: "semicontinuous outcome",
    example: "Job training → earnings (two-part DGP, recover +$1,794)",
    result: "pass",
    zeroPercent,
    manualCheck: "semicontinuous.png should show a distinct zero spike followed by a positive heavy tail"
  });
});

test("replayed outcome preserves its observed marginal", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Job training → earnings (recover the RCT)");
  await selectNode(page, "earnings '78");
  const editor = page.getByLabel("Variable Earnings_78");
  await expect(editor).toContainText("observed column");
  await expect(editor).toContainText("replayed for generation");
  await openMarginal(editor);
  await expect(editor.locator(".marg-spike")).toBeVisible();
  const zeroPercent = await spikePercent(editor);
  await editor.locator("details.marginal-dist").screenshot({ path: shot("replayed-outcome.png"), animations: "disabled" });

  observations.push({
    case: "replay",
    example: "Job training → earnings (recover the RCT)",
    result: "pass",
    zeroPercent,
    manualCheck: "replayed-outcome.png should retain the observed zero spike, bounded body, and recognizable long earnings tail"
  });
});

test("ordinal, positive, and proportion response families render on their constrained supports", async ({ page }) => {
  test.setTimeout(180_000);
  const cases = [
    { kind: "ordinal", label: "ordinal — ordered levels", file: "ordinal-support.png", check: "mass only on the three ordered levels" },
    { kind: "positive", label: "positive — strictly > 0", file: "positive-support.png", check: "strictly positive, right-skewed mass" },
    { kind: "proportion", label: "proportion — between 0 and 1", file: "proportion-support.png", check: "all mass inside [0,1], with visible boundary saturation if present" }
  ] as const;

  for (const item of cases) {
    await loadExample(page, "Count outcome: a care program and ER visits");
    await selectNode(page, "ER visits (count)");
    const editor = page.getByLabel("Variable Visits");
    const family = editor.locator(".generation-block label.field select").first();
    await expect(family).toBeVisible();
    await family.selectOption(item.kind);
    await expect(family).toHaveValue(item.kind);
    await expect(editor).toContainText(item.label);
    await openMarginal(editor);
    await editor.locator("details.marginal-dist").screenshot({ path: shot(item.file), animations: "disabled" });
    observations.push({
      case: `${item.kind} response support`,
      example: `Count outcome example; Visits changed through the canonical family picker to ${item.kind}`,
      result: "pass",
      manualCheck: `${item.file} should show ${item.check}`
    });
  }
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
    await page.getByRole("option", { name: label, exact: true }).click();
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
  await page.screenshot({ path: shot("collider-selected-sample.png"), fullPage: true, animations: "disabled" });

  await selectNode(page, "worth visiting");
  const editor = page.getByLabel("Variable Worth_visiting");
  await editor.locator(".operation-selector").getByRole("button", { name: "Intervene" }).click();
  await editor.getByLabel("hard do value").fill("1");
  await expect(page.getByLabel("Analysis sample")).toHaveCount(0);
  await expect.poll(async () => plotTitle(page, "worth visiting")).toContain("binary P(1)=100%");
  await page.screenshot({ path: shot("collider-intervened.png"), fullPage: true, animations: "disabled" });

  observations.push({
    case: "selection versus intervention",
    example: "Collider: great food, bad service",
    result: "pass",
    details: "The selected-population banner disappears under do(Worth_visiting=1), which becomes a point mass rather than a sample filter.",
    manualCheck: "collider-selected-sample.png should show the selected tradeoff; collider-intervened.png should retain the population relationship while fixing only the collider"
  });
});

test("dependence, absorbing survival, and dynamic strategy smoke views remain legible", async ({ page }) => {
  test.setTimeout(180_000);
  await loadExample(page, "The confounder joint: couple the covariates");
  await page.getByRole("button", { name: "Data-generating process" }).click();
  const dgp = page.getByRole("dialog", { name: "Data-generating process" });
  await dgp.getByRole("tab", { name: /Joint \/ dependence/ }).click();
  await expect(dgp).toContainText("Gaussian");
  await dgp.screenshot({ path: shot("copula-joint.png"), animations: "disabled" });

  await loadExample(page, "What If: hazard ratios and survivor selection");
  await expect(page.locator("text.node-label").filter({ hasText: "early death" })).toBeVisible();
  await expect(page.locator("text.node-label").filter({ hasText: "later death" })).toBeVisible();
  await waitForAdjustedOutput(page);
  const survivalCard = page.locator(".adjusted-output-column .what-if-survival-card");
  await expect(survivalCard).toBeVisible();
  await survivalCard.screenshot({ path: shot("absorbing-survival.png"), animations: "disabled" });

  await loadExample(page, "What If: dynamic strategies and the g-formula");
  await waitForAdjustedOutput(page);
  const strategyGrid = page.locator(".what-if-strategy-grid");
  await expect(strategyGrid).toBeVisible();
  await strategyGrid.screenshot({ path: shot("dynamic-strategies.png"), animations: "disabled" });

  observations.push({
    case: "dependence + absorbing + dynamic smoke",
    result: "pass",
    examples: [
      "The confounder joint: couple the covariates",
      "What If: hazard ratios and survivor selection",
      "What If: dynamic strategies and the g-formula"
    ],
    manualCheck: "copula-joint.png should retain coupled marginals and the visible joint source; absorbing-survival.png should show the cumulative death chain; dynamic-strategies.png should show ordered strategy outputs"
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
}

async function selectNode(page: Page, label: string): Promise<void> {
  await page.locator("text.node-label").filter({ hasText: label }).click({ force: true });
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
  const match = /sample mean ([+-]?[0-9.]+)/.exec(title);
  if (!match) throw new Error(`missing sample mean in ${title}`);
  return Number(match[1]);
}

function binaryProbability(title: string): number {
  const match = /P\(1\)=([0-9.]+)%/.exec(title);
  if (!match) throw new Error(`missing binary probability in ${title}`);
  return Number(match[1]) / 100;
}

function signedNumber(text: string): number {
  const matches = text.match(/[−+-][0-9.]+/g);
  if (!matches?.length) throw new Error(`missing signed number in ${text}`);
  return Number(matches.at(-1)!.replace("−", "-"));
}

async function openMarginal(editor: Locator): Promise<void> {
  const details = editor.locator("details.marginal-dist");
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await details.locator("summary").click();
  }
  await expect(details.locator(".marginal-plot")).toBeVisible();
}

async function spikePercent(editor: Locator): Promise<number> {
  const labels = await editor.locator(".marginal-plot .resid-tick").allTextContents();
  const label = labels.find((text) => text.endsWith("%"));
  if (!label) throw new Error(`missing zero-spike percentage in ${labels.join(", ")}`);
  return Number.parseInt(label, 10);
}

async function waitForMean(page: Page, label: string, predicate: (value: number) => boolean): Promise<number> {
  let value = Number.NaN;
  await expect.poll(async () => {
    value = sampleMean(await plotTitle(page, label));
    return predicate(value);
  }).toBe(true);
  return value;
}

async function waitForAdjustedOutput(page: Page): Promise<void> {
  const output = page.locator(".adjusted-output-column");
  await expect(output).toBeVisible();
  await expect.poll(async () => (await output.textContent()) ?? "", { timeout: 90_000 }).not.toMatch(/updating|recalculating/i);
}
