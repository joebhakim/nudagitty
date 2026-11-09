import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test("fresh IHDP import shows the question prompt, then the observed comparison", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "IHDP" }).click();
  await expect(page.getByText("Choose a question", { exact: true })).toBeInViewport();
  await page.locator('.react-flow__node[data-id="treatment"] .node-label').click();
  await page.locator("summary").filter({ hasText: /^Causal question$/ }).click();
  await page.getByRole("checkbox", { name: "exposure", exact: true }).check();
  await page.locator('.react-flow__node[data-id="y_factual"] .node-label').click();
  await page.getByRole("checkbox", { name: "outcome", exact: true }).check();
  const methods = page.getByRole("table", { name: "Method estimates", exact: true });
  await expect(methods.locator('[data-method="naive"]')).toContainText("+4.02");
  await expect(page.locator(".adjustment-methods-panel > header")).toContainText("747 rows");
  await expect(methods.locator('[data-method="naive"]')).toBeInViewport();

  // The fully adjusted state must fit the sidebar, including at a generous desktop size.
  const { addEdge, applyDgpCommand, createDefaultAnalysisPlan } = await import("../../../packages/core/src/index");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!));
  const controls = Array.from({ length: 25 }, (_, index) => `x${index + 1}`);
  let graph = addEdge(saved.document.graph, "treatment", "y_factual", "directed");
  for (const id of controls) graph = addEdge(addEdge(graph, id, "treatment", "directed"), id, "y_factual", "directed");
  const updated = applyDgpCommand(saved.document, { kind: "replace_graph", graph });
  if (!updated.ok) throw new Error(updated.conflict.message);
  updated.document.analysis.plans = [createDefaultAnalysisPlan(graph, { treatments: ["treatment"], outcome: "y_factual" }, {
    kind: "adjusted", covariates: controls.map(nodeId => ({ nodeId, encoding: { kind: "native" } }))
  })];
  saved.document = updated.document;
  await page.evaluate(value => localStorage.setItem("nudagitty.workspace.v1", JSON.stringify(value)), saved);
  await page.setViewportSize({ width: 1920, height: 1200 });
  await page.reload();
  const choices = page.locator(".analysis-covariate-grid");
  await expect(choices.getByRole("button", { pressed: true })).toHaveCount(25);
  await expect(page.locator(".analysis-control-heading")).toContainText("25 selected");
  const picker = page.locator(".analysis-control-picker");
  const sidebar = page.locator(".outputs-panel");
  const bounds = (await sidebar.boundingBox())!;
  const question = (await page.locator(".analysis-question-editor").boundingBox())!;
  expect(question.x + question.width).toBeLessThanOrEqual(bounds.x + bounds.width);
  expect((await picker.boundingBox())!.height).toBeLessThan(300);
  await sidebar.screenshot({ path: test.info().outputPath("ihdp-sidebar-compact.png") });
  await expect(methods.locator("[data-method]")).toHaveCount(8);
  for (const row of await methods.locator("[data-method]").all()) await expect(row).toBeInViewport();
  await expect(page.getByLabel("Primary method", { exact: true })).toHaveCount(0);
  await expect(methods.locator('[data-method="outcome_regression"]')).toContainText("+3.93");

  // Retain both selection and representation editing without an inner scroll area.
  await choices.getByRole("button", { name: "x25", exact: true }).click();
  await expect(page.locator(".analysis-control-heading")).toContainText("24 selected");
  await choices.getByRole("button", { name: "x25", exact: true }).click();
  await page.getByLabel("x1 representation", { exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Bins", exact: true })).toBeInViewport();
  await page.getByLabel("x1 representation", { exact: true }).first().click();
  const ols = methods.getByRole("button", { name: "Outcome regression · OLS", exact: true });
  await ols.click();
  await expect(ols).toHaveAttribute("aria-expanded", "true");
  const editor = methods.locator(".outcome-model-editor");
  if ((await editor.getAttribute("open")) === null) await editor.locator("summary").click();
  await expect(editor.getByLabel("Response model for y_factual", { exact: true })).toHaveValue("gaussian_identity");
  await expect(methods.locator(".method-arm-means")).toContainText("Treated");
  await ols.click();

  // An unavailable oracle remains discoverable but must not show fake arm means or a plot.
  const oracle = methods.locator('[data-method="g_formula"]');
  await expect(oracle).toContainText("Unavailable");
  await oracle.getByRole("button").click();
  const detail = methods.locator(".method-detail-body");
  await expect(detail).toContainText("outcome is REPLAYING its data column");
  await expect(detail.locator(".method-arm-means, .effect-facet")).toHaveCount(0);
  await oracle.getByRole("button").click();
  await page.locator(".output-assessment > summary").click();
  await expect(page.locator(".output-assessment")).toContainText("Estimand");
  await page.locator(".output-assessment > summary").click();

  // Full, ordinary variable names must wrap instead of being abbreviated or overflowing.
  const labels = ["baseline blood pressure", "number of prior admissions", "household income", "years of education"];
  saved.document.graph.nodes.forEach((node: { id: string; label: string }) => {
    const index = controls.indexOf(node.id);
    if (index >= 0 && index < labels.length) node.label = labels[index]!;
  });
  await page.evaluate(value => localStorage.setItem("nudagitty.workspace.v1", JSON.stringify(value)), saved);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.reload();
  for (const label of labels) await expect(choices.getByRole("button", { name: label, exact: true })).toBeInViewport();
  const narrowBounds = (await sidebar.boundingBox())!;
  const narrowQuestion = (await page.locator(".analysis-question-editor").boundingBox())!;
  expect(narrowQuestion.x + narrowQuestion.width).toBeLessThanOrEqual(narrowBounds.x + narrowBounds.width);
  expect(await picker.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await sidebar.screenshot({ path: test.info().outputPath("ihdp-sidebar-long-names.png") });
});

test("multi-selects IHDP node bodies with modifier-drag and keeps the selection for group actions", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "IHDP" }).click();
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  await node("x1").locator(".node-label").click();
  const viewport = page.locator(".react-flow__viewport");
  const frame = (await page.locator(".flow-canvas-frame").boundingBox())!;
  const blank = { x: frame.x + frame.width - 8, y: frame.y + 8 };
  const modifiers = ["Shift", "Control", "Meta"] as const;
  for (const modifier of modifiers) {
    await page.mouse.click(blank.x, blank.y);
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
    const before = await viewport.getAttribute("style");
    const a = (await node("x1").locator(".node-base").boundingBox())!;
    const b = (await node("x2").locator(".node-base").boundingBox())!;
    // Enclose just the circles, excluding their histograms. Start in the SVG's transparent padding.
    const corners = [{ x: a.x - 4, y: a.y - 4 }, { x: b.x + b.width + 4, y: b.y + b.height + 4 }];
    if (modifier === "Control") corners.reverse();
    await page.keyboard.down(modifier);
    await page.mouse.move(corners[0]!.x, corners[0]!.y);
    await page.mouse.down();
    await page.mouse.move(corners[1]!.x, corners[1]!.y, { steps: 12 });
    await expect(page.locator(".canvas-marquee")).toBeVisible();
    await page.mouse.up();
    await page.keyboard.up(modifier);
    await expect(page.locator(".canvas-marquee")).toHaveCount(0);
    await expect(node("x1")).toHaveClass(/selected/);
    await expect(node("x2")).toHaveClass(/selected/);
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
    await expect(page.getByRole("toolbar", { name: "Selected variables" })).toContainText("2 selected");
    await expect(viewport).toHaveAttribute("style", before!);
    // The release-click suppression must not eat the next real click or break modifier toggling.
    await node("x1").locator(".node-label").click({ modifiers: [modifier] });
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
    await node("x1").locator(".node-label").click({ modifiers: [modifier] });
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  }
  await page.getByRole("button", { name: "→ Wire to a target…" }).click();
  await node("x3").locator(".node-label").click();
  await expect(page.locator('.react-flow__edge[data-id="directed:x1->x3"]')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge[data-id="directed:x2->x3"]')).toHaveCount(1);
  await expect(page.getByRole("toolbar", { name: "Selected variables" })).toHaveCount(0);
  // Unmodified dragging still pans the canvas.
  const beforePan = await viewport.getAttribute("style");
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x - 40, blank.y + 30, { steps: 8 });
  await page.mouse.up();
  await expect(viewport).not.toHaveAttribute("style", beforePan!);
});

test("imports a readable grid and opens observed data without moving the canvas", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  const names = Array.from({ length: 12 }, (_, index) => `column_${index + 1}`);
  const csv = [names.join(","), ...[0, 1, 2].map(row => names.map((_, index) => row * 100 + index + 1).join(","))].join("\n");
  await page.locator(".import-textarea").fill(csv);
  await page.locator(".import-go").click();
  await expect(page.locator(".dataset-satellite")).toHaveCount(12);
  const positions = await page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
    return doc.graph.nodes.filter((node: { roles: { latent: boolean } }) => !node.roles.latent).map((node: { position: { x: number; y: number } }) => node.position);
  });
  expect(new Set(positions.map((position: { x: number }) => position.x)).size).toBeGreaterThan(1);
  expect(new Set(positions.map((position: { y: number }) => position.y)).size).toBeGreaterThan(1);
  for (let a = 0; a < positions.length; a++) for (let b = a + 1; b < positions.length; b++) {
    expect(Math.abs(positions[a].x - positions[b].x) >= 210 || Math.abs(positions[a].y - positions[b].y) >= 210).toBe(true);
  }
  const viewport = page.locator(".react-flow__viewport");
  await expect.poll(async () => Number((await viewport.getAttribute("style"))?.match(/scale\(([^)]+)\)/)?.[1])).toBeGreaterThanOrEqual(0.7);
  await page.locator(".react-flow__controls-zoomout").click();
  await page.waitForTimeout(250); // React Flow animates the explicit zoom control.
  const transform = await viewport.getAttribute("style");
  await page.getByRole("button", { name: "Dataset 1: user-data, column column_1", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Data table", exact: true });
  await expect(dialog).toContainText("Observed data · user-data");
  await expect(dialog).toContainText("12 variables × 3 rows");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
  await expect(dialog.locator("tbody tr").nth(1).locator("td").nth(1)).toHaveText("101");
  await expect(dialog.locator("th.data-column-selected")).toContainText("column_1");
  await page.getByRole("button", { name: "Close data table" }).click();
  await expect(viewport).toHaveAttribute("style", transform!);
  await page.locator('.react-flow__node[data-id="column_1"] .node-label').click();
  await expect(viewport).toHaveAttribute("style", transform!);
});


test("the model toolbar wraps instead of overflowing", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto("/");

  const topbar = page.locator(".topbar");
  const actions = page.getByLabel("Model actions");
  await expect(actions).toBeVisible();

  const layout = await actions.evaluate((element) => {
    const children = Array.from(element.children) as HTMLElement[];
    return {
      actionFits: element.scrollWidth <= element.clientWidth,
      topbarFits: element.parentElement!.scrollWidth <= element.parentElement!.clientWidth,
      rows: new Set(children.filter((child) => child.offsetParent !== null).map((child) => child.offsetTop)).size
    };
  });
  expect(layout.actionFits).toBe(true);
  expect(layout.topbarFits).toBe(true);
  expect(layout.rows).toBeGreaterThan(1);
  await expect(topbar).toBeVisible();
});

test("a hand-built arrow is immediate, editable, and reversible", async ({ page }) => {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  const pane = page.locator(".react-flow__pane");
  const box = await pane.boundingBox();
  if (!box) throw new Error("missing graph canvas");
  await page.getByRole("button", { name: "Variable", exact: true }).click();
  await pane.click({ position: { x: Math.round(box.width * 0.32), y: Math.round(box.height * 0.45) } });
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.getByRole("button", { name: "Variable", exact: true }).click();
  await pane.click({ position: { x: Math.max(10, Math.round(box.width - 80)), y: Math.max(10, Math.round(box.height - 80)) } });

  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(2);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await nodes.nth(0).click({ force: true });
  await nodes.nth(1).click({ force: true });
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Choose relation meaning" })).toHaveCount(0);
  const connection = page.locator(".connection-editor");
  await expect(connection.locator(".sem-form > summary")).toBeVisible();
  await expect(connection.locator(".sem-parameter > summary")).toHaveText("β1");
  await expect(connection.getByRole("group", { name: "Arrow meaning" })).toBeVisible();

  // Drawing and installing the default mechanism are one undo operation.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator(".react-flow__edge .edge-hit").dispatchEvent("pointerdown");
  await connection.locator(".sem-parameter > summary").click();
  await connection.getByRole("spinbutton", { name: / β$/ }).fill("3");
  await connection.getByRole("button", { name: "Apply parameters", exact: true }).click();
  await connection.getByRole("button", { name: "Statistical", exact: true }).click();
  const storedMeaning = () => page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document;
    const id = doc.graph.edges[0].id;
    return { kind: doc.dgp.edgeRealizations[id].kind, causal: Boolean(doc.metadata.causal.edgeAssertions[id]) };
  });
  await expect.poll(storedMeaning).toEqual({ kind: "equation", causal: false });

  // Connecting the same nodes again selects the arrow without resetting its meaning.
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await nodes.nth(0).click({ force: true });
  await nodes.nth(1).click({ force: true });
  await expect(connection.getByRole("button", { name: "Statistical", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(connection.locator(".sem-parameter > summary")).toHaveText("β3");
  await connection.getByRole("button", { name: "Causal", exact: true }).click();
  await expect.poll(storedMeaning).toEqual({ kind: "equation", causal: true });
  await expect(connection.locator(".sem-parameter > summary")).toHaveText("β3");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(connection.getByRole("button", { name: "Statistical", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(connection.locator(".sem-parameter > summary")).toHaveText("β3");
  await connection.getByRole("button", { name: "Causal", exact: true }).click();
  await page.reload();
  await page.locator(".react-flow__edge .edge-hit").dispatchEvent("pointerdown");
  await expect(connection.locator(".sem-parameter > summary")).toHaveText("β3");
  await expect(connection.getByRole("button", { name: "Causal", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await nodes.nth(1).click({ force: true });
  const editor = page.locator(".editor-column");
  await expect(editor.getByLabel("Response law")).toBeVisible();
  await editor.locator(".node-data-details > summary").click();
  const distribution = editor.getByRole("region", { name: "Observed and model", exact: true });
  await expect(distribution).toBeVisible();
  await expect(distribution.locator(".node-observation-summary")).toContainText("No observed column attached");
  await expect(distribution.locator(".node-distribution-graphic")).toHaveAttribute("data-model-mean", /\d/);
});

test("generation controls use one response-law equation for every outcome family", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Count outcome: a care program and ER visits");
  await page.locator("text.node-label").filter({ hasText: "ER visits (count)" }).click({ force: true });

  const editor = page.getByLabel("Variable Visits");
  const law = editor.getByLabel("Response law");
  await expect(law).toHaveValue("poisson");
  await expect(law.locator("option:checked")).toContainText("Poisson(mean = exp(η))");
  await expect(editor.locator(".response-stochasticity, .response-rule-trigger")).toHaveCount(0);

  await law.selectOption("normal");
  await expect(law).toHaveValue("normal");
  await expect(editor.locator(".eq-parameter")).toContainText("σ =");
  await expect(editor.locator(".eq-parameter")).toContainText("standard deviation");
  await expect(editor).not.toContainText("ε");

  await law.selectOption("two_part_gamma");
  await expect(law).toHaveValue("two_part_gamma");
  await expect(editor).toContainText("η_gate");
  await expect(editor.locator(".eq-parameter").filter({ hasText: "amount shape" })).toContainText("k =");
  await expect(editor.locator(".eq-parameter").filter({ hasText: "amount Gamma scale" })).toContainText("m =");
});

test("provenance labels distinguish node attachment from edge authority", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Provenance", exact: true }).click();
  const legend = page.getByRole("region", { name: "Provenance overlay" });
  await expect(legend).toContainText("Node observation");
  await expect(legend).toContainText("observed column");
  await expect(legend).toContainText("Edge parameter");
  await expect(legend).toContainText("fitted");
});

async function loadExample(page: Page, title: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Examples").click();
  await page.locator(".example-domain-list").getByRole("button", { name: "Classic DAG patterns" }).click();
  await page.getByRole("menuitem").filter({ has: page.getByText(title, { exact: true }) }).click();
  const closeGlossary = page.getByRole("button", { name: "Close glossary" });
  if (await closeGlossary.isVisible().catch(() => false)) await closeGlossary.click();
  await expect(page.getByLabel("Examples")).toContainText(title);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}
