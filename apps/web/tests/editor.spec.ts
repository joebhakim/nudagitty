import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import fs from "node:fs/promises";
import { EXAMPLES, EXAMPLE_DOMAINS } from "@nudagitty/core";

async function loadExample(page: Page, title: string) {
  await page.getByLabel("Examples", { exact: true }).click();
  const menu = page.locator(".example-menu-popover");
  await expect(menu).toBeVisible();
  const example = EXAMPLES.find((candidate) => candidate.title === title) ?? EXAMPLES.find((candidate) => candidate.title.includes(title));
  const targetTitle = example?.title ?? title;
  const visibleItem = menu.getByRole("menuitem").filter({ hasText: targetTitle });
  if (!(await visibleItem.first().isVisible())) {
    const domain = example ? EXAMPLE_DOMAINS.find((candidate) => candidate.id === example.domain) : null;
    const domainButton = domain ? menu.locator(".example-domain-list").getByRole("button", { name: domain.label }) : null;
    if (domainButton && await domainButton.isVisible()) await domainButton.click();
  }
  await menu.getByRole("menuitem").filter({ hasText: targetTitle }).first().click();
}

async function flowViewportTransform(page: Page) {
  return await page.locator(".react-flow__viewport").getAttribute("style") ?? "";
}

async function touchDrag(page: Page, selector: string, deltaY: number) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`missing touch target ${selector}`);
  const viewport = page.viewportSize() ?? { width: 390, height: 844 };
  const client = await page.context().newCDPSession(page);
  const x = Math.round(box.x + box.width / 2);
  const startY = Math.round(deltaY > 0 ? Math.max(40, box.y + 24) : Math.min(box.y + box.height - 24, viewport.height - 24));
  const endY = Math.round(Math.max(40, Math.min(viewport.height - 24, startY + deltaY)));

  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: startY }] });
  for (let step = 1; step <= 8; step += 1) {
    const y = Math.round(startY + (endY - startY) * (step / 8));
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("opens the K562 intervention mechanics explorer", async ({ page }) => {
  await page.goto("/#paper=k562");

  const view = page.locator(".paper-network-view");
  await expect(page.getByRole("heading", { name: "Intervention mechanics from Perturb-seq" })).toBeVisible();
  await expect(view).toContainText("RPS3");
  await expect(view).toContainText("535");
  await expect(view).toContainText("416");
  await expect(view).toContainText("172");
  await expect(view).toContainText("13");
  await expect(view).toContainText("131,943");
  await expect(view).toContainText("Mediated total effect");
  await expect(view).toContainText("MED10");
  await expect(view).toContainText("Signs disagree");
  await expect(view).toContainText("ACTB");
  await expect(view).toContainText("Path exceeds total");

  const canvas = page.getByLabel("K562 intervention graph canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => canvas.evaluate((element) => {
    const canvasElement = element as HTMLCanvasElement;
    const context = canvasElement.getContext("2d");
    if (!context || canvasElement.width === 0 || canvasElement.height === 0) return 0;
    const sampleWidth = canvasElement.width;
    const sampleHeight = canvasElement.height;
    const image = context.getImageData(0, 0, sampleWidth, sampleHeight).data;
    let nonBackgroundPixels = 0;
    for (let index = 0; index < image.length; index += 4 * 5) {
      const red = image[index] ?? 255;
      const green = image[index + 1] ?? 255;
      const blue = image[index + 2] ?? 255;
      const alpha = image[index + 3] ?? 0;
      if (alpha > 0 && (Math.abs(red - 247) > 8 || Math.abs(green - 249) > 8 || Math.abs(blue - 250) > 8)) nonBackgroundPixels += 1;
    }
    return nonBackgroundPixels;
  })).toBeGreaterThan(5);

  await expect(view).toContainText("Top total-effect forecast");
  await page.getByRole("button", { name: "Direct edges", exact: true }).click();
  await expect(view).toContainText("Top direct G_hat edges");
  await page.getByRole("button", { name: "Full graph", exact: true }).click();
  await expect(view).toContainText("All released nonzero G_hat edges");
  await page.getByRole("button", { name: "Total effects", exact: true }).click();

  await page.getByLabel("Search gene").fill("HSPA9");
  await page.getByLabel("Gene search results").getByRole("button").filter({ hasText: "HSPA9" }).first().click();
  await expect(page.getByLabel("Selected gene")).toContainText("HSPA9");
  await expect(view).toContainText("610");
  await page.getByLabel("Intervention delta in standard deviations").fill("-1");
  await expect(view).toContainText("do(HSPA9 += -1.0 SD)");

  await page.getByRole("button", { name: "Back to workbench" }).click();
  await expect(page.getByLabel("Editable causal graph")).toBeVisible();
});

test("loads the Ota gene-program-trait reconstruction from the pro catalog", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  await loadExample(page, "Gene programs to traits");

  await expect(page.getByLabel("Examples", { exact: true })).toContainText("Gene programs to traits");
  await expect(page.locator("text.node-label").filter({ hasText: "CRISPRi" })).toBeVisible();
  await expect(page.locator("text.node-label").filter({ hasText: "heme" })).toBeVisible();
  await expect(page.locator("text.node-label").filter({ hasText: "MCH" })).toBeVisible();
  await expect(page.locator("text.node-label").filter({ hasText: "LoF gamma" })).toBeVisible();
  await expect(page.locator("text.node-label").filter({ hasText: "concordant" })).toBeVisible();


});

test("loads the What If treatment feedback g-method output", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  await loadExample(page, "treatment-confounder feedback");

  await expect(page.getByLabel("Examples", { exact: true })).toContainText("treatment-confounder feedback");
  await expect(page.locator("text.node-label").filter({ hasText: "treatment A0" })).toBeVisible();
  await expect(page.locator("text.node-label").filter({ hasText: "risk L1" })).toBeVisible();
  const output = page.locator(".adjusted-output-column");
  await expect(output).toContainText("G-method comparison");
  await expect(output.getByRole("table", { name: "Method estimates", exact: true })).toBeVisible();
  await output.getByRole("button", { name: "Simulated do() benchmark", exact: true }).click();
  await expect(output).toContainText("always treat");
  await expect(output).toContainText("never treat");
  await expect(output).toContainText("Simulated do() benchmark");
  await expect(output).toContainText("Additive g-estimation");
});

test("loads advanced What If examples with shared outputs", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");

  await loadExample(page, "censoring as a time-varying treatment");
  let output = page.locator(".adjusted-output-column");
  await expect(output).toContainText("Treatment and censoring weights");
  await expect(output).toContainText("Stabilized IPW/IPCW");
  await expect(output).toContainText("always treat");

  await loadExample(page, "dynamic strategies and the g-formula");
  output = page.locator(".adjusted-output-column");
  await expect(output).toContainText("Dynamic g-formula");
  await expect(output).toContainText("treat when risk is high");
  await expect(output).toContainText("Sequential strategy g-formula");
  await expect(output).toContainText("Rule support by visit");

  await loadExample(page, "NHEFS smoking cessation and mortality");
  output = page.locator(".adjusted-output-column");
  await expect(output).toContainText("Mortality survival contrast");
  await expect(output).toContainText("Survival curves by strategy");
  await expect(output).toContainText("Risk difference");

  await loadExample(page, "What If: structural nested survival time");
  output = page.locator(".adjusted-output-column");
  await expect(output).toContainText("Structural nested survival time");
  await expect(output).toContainText("Failure-time contrast");
  await expect(output).toContainText("Observed-death survival by strategy");
});

test("What If dynamic output stays stable while dragging nodes", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  await loadExample(page, "dynamic strategies and the g-formula");

  const output = page.locator(".adjusted-output-column");
  await expect(output).toContainText("Sequential strategy g-formula");
  await expect(output).toContainText("Rule support by visit");
  const metricText = await output.locator(".completed-metric-grid").textContent();
  const node = page.locator(".react-flow__node").filter({ hasText: "risk L1" }).first();
  await expect(node).toBeVisible();
  const box = await node.boundingBox();
  if (!box) throw new Error("missing draggable dynamic node");

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 72, box.y + box.height / 2 + 44, { steps: 8 });
  await page.mouse.up();

  await expect(output).toContainText("Sequential strategy g-formula");
  await expect(output).toContainText("Rule support by visit");
  expect(await output.locator(".completed-metric-grid").textContent()).toBe(metricText);
});

test("pro layout keeps editors left and outputs right", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  const editorBox = await page.locator(".editor-column").boundingBox();
  const canvasBox = await page.locator(".canvas-shell").boundingBox();
  const adjustedBox = await page.locator(".adjusted-output-column").boundingBox();
  if (!editorBox || !canvasBox || !adjustedBox) throw new Error("missing pro layout bounds");
  expect(editorBox.x + editorBox.width).toBeLessThanOrEqual(canvasBox.x + 1);
  expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(adjustedBox.x + 1);
});

test("pro practitioner modules live in a bottom drawer", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  const drawer = page.locator(".practitioner-modules-drawer");

  await expect(drawer.locator("> details > summary")).toContainText("Practitioner modules");
  await drawer.locator("> details > summary").click();
  await expect(drawer).toContainText("Design modules");
  await expect(drawer).toContainText("Instrumental variables");
});

test("pro snapshot actions download open and share documents", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as unknown as { __nudagittyCopiedText: string }).__nudagittyCopiedText = text;
        }
      }
    });
  });
  await page.goto("/examples/tutoring-scores");
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Compact link" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Full link" })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.nudagitty\.json$/);
  const downloadPath = await download.path();
  if (!downloadPath) throw new Error("missing snapshot download path");
  const snapshot = JSON.parse(await fs.readFile(downloadPath, "utf8")) as { kind: string; document: import("@nudagitty/core").ModelDocument };
  expect(snapshot.kind).toBe("nudagitty.snapshot");
  expect(snapshot.document?.graph?.nodes?.length ?? 0).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Compact link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const exampleLink = await page.evaluate(() => (window as unknown as { __nudagittyCopiedText: string }).__nudagittyCopiedText);
  expect(exampleLink).toContain("/examples/tutoring-scores");

  const document = structuredClone(snapshot.document);
  document.title = "Opened snapshot";
  document.graph.nodes[0]!.label = "opened need";
  await page.setInputFiles("input[aria-label='Open Nudagitty snapshot']", {
    name: "opened.nudagitty.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      kind: "nudagitty.snapshot",
      version: 1,
      savedAt: new Date().toISOString(),
      activeExampleId: null,
      document
    }))
  });
  await expect.poll(async () => page.evaluate(() => {
    const stored = JSON.parse(window.localStorage.getItem("nudagitty.workspace.v1") ?? "{}");
    return stored.document?.title;
  })).toBe("Opened snapshot");
  await expect(page.getByLabel("Examples", { exact: true })).toContainText("Workspace");

  await page.getByRole("button", { name: "Compact link" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nudagittyCopiedText: string }).__nudagittyCopiedText)).toContain("#c=");
  const compactLink = await page.evaluate(() => (window as unknown as { __nudagittyCopiedText: string }).__nudagittyCopiedText);
  expect(compactLink).toContain("#c=");
  await page.getByRole("button", { name: "Full link" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nudagittyCopiedText: string }).__nudagittyCopiedText)).toContain("#doc=");
  const fullLink = await page.evaluate(() => (window as unknown as { __nudagittyCopiedText: string }).__nudagittyCopiedText);
  expect(fullLink).toContain("#doc=");
  expect(fullLink.length).toBeGreaterThan(compactLink.length);

  await page.evaluate(() => window.localStorage.setItem("nudagitty.document.v2", JSON.stringify({
    schemaVersion: 2,
    id: "local-draft",
    title: "Wrong local draft",
    updatedAt: new Date().toISOString(),
    graph: { nodes: [], edges: [] },
    simulation: { seed: 1, sampleSize: 100, nodes: {}, edges: {}, overrides: {}, selections: {} },
    metadata: { longitudinal: { timePoints: [], variables: {}, treatmentStrategies: [], estimands: [], censoring: [], survivalOutputs: [] }, sources: [] }
  })));
  await page.goto(compactLink);
  await expect(page.locator("text.node-label").filter({ hasText: "opened need" })).toBeVisible();
  await expect(page.getByLabel("Examples", { exact: true })).toContainText("Workspace");
  await page.evaluate(() => window.localStorage.setItem("nudagitty.document.v2", JSON.stringify({
    schemaVersion: 2,
    id: "local-draft",
    title: "Wrong local draft",
    updatedAt: new Date().toISOString(),
    graph: { nodes: [], edges: [] },
    simulation: { seed: 1, sampleSize: 100, nodes: {}, edges: {}, overrides: {}, selections: {} },
    metadata: { longitudinal: { timePoints: [], variables: {}, treatmentStrategies: [], estimands: [], censoring: [], survivalOutputs: [] }, sources: [] }
  })));
  await page.goto(fullLink);
  await expect(page.locator("text.node-label").filter({ hasText: "opened need" })).toBeVisible();
  await expect(page.getByLabel("Examples", { exact: true })).toContainText("Workspace");
});

test("pro presentation mode hides editing and export chrome", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");

  await page.getByRole("button", { name: "Presentation" }).click();

  await expect(page.locator(".app-shell")).toHaveClass(/presentation-mode/);
  await expect(page.getByRole("button", { name: "Variable" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Connect" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Compact link" })).toHaveCount(0);
  await expect(page.locator(".editor-column")).toHaveCount(0);
  await expect(page.locator(".advanced-drawer")).toHaveCount(0);
  await expect(page.locator(".adjusted-output-column")).toBeVisible();
  await expect(page.getByLabel("Examples", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Presentation" }).click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/presentation-mode/);
  await expect(page.locator(".editor-column")).toBeVisible();
});

test("worker fallback clears pending output if a worker never replies", async ({ page }) => {
  await page.route(/(?:analysis|sim)\.worker/, route => route.fulfill({ contentType: "text/javascript", body: "self.onmessage = () => {};" }));
  await page.goto("/examples/simpson-severity");
  await page.getByLabel("Model distribution context").selectOption("scenario");
  await page.getByRole("button", { name: "Fit View", exact: true }).click();
  await page.locator('.react-flow__node[data-id="Severity"]').click();
  const editor = page.getByLabel("Variable Severity");
  await editor.getByLabel("Response law").selectOption("student_t");
  await expect(page.locator(".canvas-computation-status")).toContainText(/updating/i);
  await expect(page.locator(".canvas-computation-status")).toHaveCount(0, { timeout: 8000 });
  const plot = page.locator('.react-flow__node[data-id="Severity"] .node-distribution-plot');
  await expect(plot).toBeVisible();
  await expect(plot.locator("title")).toContainText("Current scenario");
  expect(Number(await plot.locator(".node-distribution-graphic").getAttribute("data-model-sd"))).toBeGreaterThan(1);
});

test("example menu stays open while moving from trigger into choices", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  const trigger = page.getByLabel("Examples", { exact: true });
  await trigger.click();
  const choice = page.locator(".example-menu-popover").getByRole("menuitem").first();
  await expect(choice).toBeVisible();

  const triggerBox = await trigger.boundingBox();
  const choiceBox = await choice.boundingBox();
  if (!triggerBox || !choiceBox) throw new Error("missing example menu bounds");
  await page.mouse.move(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2);
  await page.mouse.move(choiceBox.x + 24, choiceBox.y + choiceBox.height / 2, { steps: 16 });

  await expect(choice).toBeVisible();
});

test("Simpson output renders the raw reversal and adjusted estimates", async ({ page }) => {
  await page.goto("/examples/simpson-severity");
  const question = page.getByLabel("Analysis question");
  await question.getByRole("button", { name: "Adjust", exact: true }).click();
  await question.getByRole("button", { name: "Severity", exact: true }).click();
  const output = page.locator(".adjusted-output-column");
  await expect(output.getByRole("row").filter({ hasText: "Observed regimen contrast" })).toContainText("-47.2 pp");
  await expect(output.getByRole("row").filter({ hasText: "Simulated do() benchmark" })).toContainText("+10.0 pp");
  await expect(output.getByRole("row").filter({ hasText: "Standardized by Severity" })).toContainText("+3.67 pp");
  await output.getByRole("button", { name: "Observed regimen contrast", exact: true }).click();
  await expect(output.locator(".category-outcome-observation").first()).toBeVisible();
  await expect(output.locator(".category-outcome-ci").first()).toBeVisible();
});

test("a pair plan can bin one continuous control without changing the variable model", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");
  await loadExample(page, "Simpson's paradox: treatment by severity");
  const question = page.getByLabel("Analysis question");
  await question.getByRole("button", { name: "Adjust", exact: true }).click();
  await question.getByRole("button", { name: "Severity", exact: true }).click();
  const representation = question.locator(".analysis-covariate-representation");
  await representation.locator("summary").click();
  await representation.getByRole("button", { name: "Bins", exact: true }).click();
  await expect(representation.locator("input[type=number]")).toHaveCount(3);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const downloadPath = await (await downloadPromise).path();
  const document = JSON.parse(await fs.readFile(downloadPath!, "utf8")).document;
  expect(document.graph.nodes.find((node: { id: string }) => node.id === "Severity").variable.valueType).toBe("continuous");
  expect(JSON.stringify(document.analysis)).toContain('"cutpoints"');
  await expect(page.getByRole("table", { name: "Method estimates", exact: true })).toBeVisible();
});

test("canvas background drag pans the desktop viewport", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");

  const canvas = page.locator(".graph-canvas");
  const before = await flowViewportTransform(page);
  const nodeCount = await page.locator(".node").count();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  await page.mouse.move(box.x + box.width - 72, box.y + box.height - 72);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 152, box.y + box.height - 122, { steps: 6 });
  await page.mouse.up();

  await expect.poll(() => flowViewportTransform(page)).not.toBe(before);
  await expect(page.locator(".node")).toHaveCount(nodeCount);
});

test("edges follow a node while it is being dragged", async ({ page }) => {
  await page.goto("/examples/tutoring-scores");

  const node = page.locator(".react-flow__node").filter({ hasText: "academic need" }).first();
  const edgePaths = page.locator(".edge-line");
  await expect(node).toBeVisible();
  await expect(edgePaths.first()).toHaveAttribute("d", /./);
  const before = await edgePaths.evaluateAll((paths) => paths.map((path) => path.getAttribute("d") ?? ""));
  const box = await node.boundingBox();
  if (!box) throw new Error("missing draggable node");

  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + 58, { steps: 8 });

  await expect.poll(async () => {
    const current = await edgePaths.evaluateAll((paths) => paths.map((path) => path.getAttribute("d") ?? ""));
    return current.some((path, index) => path !== before[index]);
  }).toBe(true);
  await page.mouse.up();
});

test("mobile touch drag over the canvas scrolls the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/examples/tutoring-scores");

  await touchDrag(page, ".graph-canvas", -320);

  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
});

test("mobile touch drag over output modules scrolls the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/examples/tutoring-scores");

  await page.locator(".adjusted-output-column").scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await touchDrag(page, ".adjusted-output-column", 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(before - 100);
});

test("mobile layout avoids horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/examples/tutoring-scores");
  await expect(page.getByLabel("Editable causal graph")).toBeVisible();
  await expect(page.getByLabel("Examples", { exact: true })).toBeVisible();
  const width = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
  expect(width.content).toBeLessThanOrEqual(width.viewport + 1);
  await expect(page.locator(".adjusted-output-column")).toBeVisible();
  await expect(page.locator(".editor-column")).toBeVisible();
});

test("mobile pro examples menu uses categorized catalog", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/examples/tutoring-scores");

  await page.getByLabel("Examples", { exact: true }).click();
  const menu = page.locator(".example-menu-popover");
  await expect(menu).toBeVisible();
  const domains = menu.locator(".example-domain-list");
  await expect(domains).toBeVisible();
  await expect(domains.getByRole("button", { name: "Classic DAG patterns" })).toHaveClass(/active/);
  await expect(menu.getByRole("menuitem").filter({ hasText: "Does the ICU make patients die?" })).toBeVisible();
  const beforeScroll = await menu.locator(".example-choice-list").evaluate((element) => ({
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight
  }));
  expect(beforeScroll.scrollHeight).toBeGreaterThan(beforeScroll.clientHeight + 200);
  await touchDrag(page, ".example-choice-list", -360);
  await expect.poll(() => menu.locator(".example-choice-list").evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  await domains.getByRole("button", { name: "ML / data science" }).click();
  await expect(domains.getByRole("button", { name: "ML / data science" })).toHaveClass(/active/);
  await expect(menu).toContainText("Assumption declaration, graph refutation, discovery hypotheses, and treatment heterogeneity.");
  await expect(menu.getByRole("menuitem").filter({ hasText: "Gene programs to traits" })).toBeVisible();

  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    scrollY: window.scrollY
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
  expect(metrics.scrollY).toBe(0);
});
