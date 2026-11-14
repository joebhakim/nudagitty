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
      await expect(node.locator(".node-base")).toHaveCSS("fill", "rgb(246, 247, 248)");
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
  if (await page.locator(".node-causal-section").getAttribute("open") === null) await page.locator(".node-causal-section > summary").click();
  await page.getByRole("checkbox", { name: "outcome", exact: true }).check();
  await expect(a.locator("rect.node-base")).toHaveCount(1);
  await expect(b.locator("circle.node-base")).toHaveCount(1);
  await expect(a.locator(".node-base")).toHaveCSS("fill", "rgb(246, 247, 248)");
  await page.getByRole("checkbox", { name: "outcome", exact: true }).uncheck();
  await neutralReadings();
  await page.reload();
  await neutralReadings();
});

test("selection-driven model editing, joint fit, marginal replacement, and undo", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto("/examples/two-thermometers");
  const editor = page.getByRole("complementary", { name: "Editor", exact: true });
  const clickNode = async (id: string, multi = false) => page.locator(`.react-flow__node[data-id="${id}"]`).click({ modifiers: multi ? ["Shift"] : [] });
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document);
  await clickNode("thermometer_A");
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("normal");
  const before = await snapshot();
  await expect(editor.getByRole("button", { name: "Fit thermometer A", exact: true })).toBeDisabled();
  await expect(editor.locator(".fit-issue")).toContainText("temperature");
  await editor.getByRole("button", { name: "Use marginal model", exact: true }).click();
  await expect(editor.getByLabel("thermometer_A model equation")).toContainText("mean = μ; SD = σ");
  await editor.getByRole("button", { name: "Fit thermometer A", exact: true }).click();
  const results = page.getByRole("region", { name: "Model fit results" });
  await expect(results.locator(".fit-estimates tbody tr")).toHaveCount(2);
  expect((await snapshot()).graph).toEqual(before.graph);
  expect((await snapshot()).data).toEqual(before.data);
  await page.reload();
  await clickNode("thermometer_A");
  await expect(editor.getByRole("button", { name: "Use parents", exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Use parents", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Fit thermometer A", exact: true })).toBeDisabled();
  await editor.getByRole("button", { name: "Add to selection", exact: true }).click();
  await expect(editor.getByLabel("Selected variables").locator("code")).toHaveText(["thermometer A", "room temperature"]);
  await editor.getByLabel("temperature distribution", { exact: true }).selectOption("normal");
  await clickNode("thermometer_B");
  await editor.getByLabel("thermometer_B distribution", { exact: true }).selectOption("normal");
  for (const id of ["thermometer_A", "thermometer_B"]) {
    await clickNode(id);
    await editor.locator(`[data-parameter-id="sem:${id}:intercept"] > summary select`).selectOption("fixed");
    await editor.locator(".model-parent > summary").click();
    const beta = editor.locator('.model-parent .sem-parameter');
    await beta.locator(":scope > summary select").selectOption("fixed");
    await beta.locator(":scope > summary > span").first().click();
    await beta.getByRole("spinbutton").fill("1");
    await beta.getByRole("spinbutton").press("Tab");
  }
  await clickNode("temperature");
  await clickNode("thermometer_A", true);
  await clickNode("thermometer_B", true);
  await expect(editor.locator(".model-node-card")).toHaveCount(3);
  await expect(editor.getByRole("button", { name: "Fit room temperature, thermometer A, thermometer B", exact: true })).toBeEnabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await editor.getByRole("button", { name: "Fit room temperature, thermometer A, thermometer B", exact: true }).click();
  await expect(results.locator(".fit-estimates tbody tr")).toHaveCount(4);
  const estimate = async (name: string) => Number(await results.locator(".fit-estimates tr").filter({ has: page.getByRole("cell", { name, exact: true }) }).locator("td").nth(1).innerText());
  expect(await estimate("room temperature · Mean")).toBeCloseTo(19.7743, 3);
  expect(await estimate("room temperature · SD")).toBeCloseTo(1.81145, 3);
  expect(await estimate("thermometer A · Residual SD")).toBeCloseTo(0.69220, 3);
  expect(await estimate("thermometer B · Residual SD")).toBeCloseTo(1.31930, 3);
  await results.getByText("Inferred values · 160 rows", { exact: true }).click();
  await expect(results.locator(".measurement-latent-table tbody tr")).toHaveCount(160);
  const joint = await snapshot();
  expect(joint.data).toEqual(before.data);
  expect(joint.referenceDgp).toEqual(before.referenceDgp);

  // Selection alone leaves every fitted specification intact.
  await clickNode("thermometer_A");
  expect((await snapshot()).dgp).toEqual(joint.dgp);
  await expect(editor.getByRole("button", { name: "Fit thermometer A", exact: true })).toBeDisabled();
  await editor.getByRole("button", { name: "Use marginal model", exact: true }).click();
  await expect(results.getByText("Needs refit", { exact: false }).first()).toBeVisible();
  await expect(results.locator(".measurement-latent-estimates")).toHaveCount(0);
  const changed = await snapshot();
  expect(changed.graph).toEqual(joint.graph);
  expect(changed.dgp.statisticalModel.relations).toEqual(joint.dgp.statisticalModel.relations);
  expect(changed.dgp.statisticalModel.factors["factor:thermometer_B"]).toEqual(joint.dgp.statisticalModel.factors["factor:thermometer_B"]);
  expect(changed.scenario.runBindings).toHaveLength(0);
  await editor.locator(`[data-parameter-id="sem:thermometer_A:intercept"] > summary select`).selectOption("estimate");
  await editor.getByRole("button", { name: "Fit thermometer A", exact: true }).click();
  await expect(results.locator(".fit-estimates tbody tr")).toHaveCount(2);
  expect((await snapshot()).data).toEqual(before.data);
  // Undo the marginal fit, intercept edit, and conditioning change.
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  expect((await snapshot()).dgp).toEqual(joint.dgp);
  expect((await snapshot()).scenario.runBindings).toEqual(joint.scenario.runBindings);
  await expect(results.locator(".fit-estimates tbody tr")).toHaveCount(4);
  await expect(results.getByText("Inferred values · 160 rows", { exact: true })).toBeVisible();
  await page.reload();
  expect((await snapshot()).data).toEqual(before.data);
});

test("generator edits and selected generation keep analyst choices and old data", async ({ page }) => {
  await page.goto("/examples/two-thermometers-comparison");
  const editor = page.getByRole("complementary", { name: "Editor", exact: true });
  for (const [i, id] of ["temperature", "thermometer_A", "thermometer_B"].entries()) {
    await page.locator(`.react-flow__node[data-id="${id}"]`).click({ modifiers: i ? ["Shift"] : [] });
  }
  await editor.getByRole("button", { name: "Fit room temperature, thermometer A, thermometer B", exact: true }).click();
  const results = page.getByRole("region", { name: "Model fit results" });
  await expect(results.locator(".fit-estimates tbody tr")).toHaveCount(4);
  await expect(results.getByText("Inferred values · 160 rows", { exact: true })).toBeVisible();
  await page.locator('.react-flow__node[data-id="thermometer_B"]').click();
  await editor.getByRole("button", { name: "Generator", exact: true }).click();
  const sd = editor.locator('[data-parameter-id="sem:thermometer_B:sd"]');
  await sd.locator("summary").click();
  await sd.getByRole("spinbutton").fill("2");
  await sd.getByRole("spinbutton").press("Tab");
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document);
  const before = await snapshot();
  await editor.locator(".generator-sample-controls > summary").click();
  await editor.getByLabel("Rows", { exact: true }).fill("23");
  await expect(editor.locator(".generator-sample-controls")).toContainText("Also simulate: room temperature");
  await editor.getByRole("button", { name: "Generate new table" }).click();
  const after = await snapshot();
  const datasetId = after.referenceDgp.sample.datasetId;
  expect(after.data.datasets[datasetId].data.columns).toEqual(["thermometer_B"]);
  expect(after.data.datasets[datasetId].data.rows).toHaveLength(23);
  for (const [id, data] of Object.entries(before.data.datasets)) expect(after.data.datasets[id]).toEqual(data);
  expect(after.dgp).toEqual(before.dgp);
  expect(after.referenceDgp.dgp).toEqual(before.referenceDgp.dgp);
});

test("imported marginals and observed-parent fits use the same editor and preserve independent fits", async ({ page }) => {
  await page.goto("/workbench");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Import data (CSV → nodes)" }).click();
  await page.locator(".import-builtin-row").filter({ hasText: "Two thermometers" }).click();
  const editor = page.getByRole("complementary", { name: "Editor", exact: true });
  const a = page.locator('.react-flow__node[data-id="thermometer_A"]');
  const b = page.locator('.react-flow__node[data-id="thermometer_B"]');
  await a.click();
  await editor.getByLabel("thermometer_A distribution", { exact: true }).selectOption("normal");
  await editor.getByRole("button", { name: "Fit thermometer A", exact: true }).click();
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem("nudagitty.workspace.v1")!).document);
  await expect.poll(async () => (await snapshot()).scenario.runBindings.length).toBe(1);
  const fittedA = await snapshot();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await a.click();
  await b.click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await editor.getByLabel("thermometer_B distribution", { exact: true }).selectOption("normal");
  await expect(editor.locator(".graph-inference-controls")).toContainText("Inputs: thermometer_A");
  await editor.getByRole("button", { name: "Fit thermometer B", exact: true }).click();
  await expect.poll(async () => (await snapshot()).scenario.runBindings.length).toBe(2);
  const conditional = await snapshot();
  expect(conditional.scenario.runBindings[0]).toEqual(fittedA.scenario.runBindings[0]);
  expect(conditional.data).toEqual(fittedA.data);
  await editor.getByRole("button", { name: "Use marginal model", exact: true }).click();
  await editor.getByRole("button", { name: "Fit thermometer B", exact: true }).click();
  await expect.poll(async () => (await snapshot()).scenario.runBindings.length).toBe(2);
  const marginal = await snapshot();
  expect(marginal.graph).toEqual(conditional.graph);
  expect(marginal.scenario.runBindings[0]).toEqual(fittedA.scenario.runBindings[0]);
  await editor.getByRole("button", { name: "Use parents", exact: true }).click();
  await editor.getByRole("button", { name: "Fit thermometer B", exact: true }).click();
  await expect.poll(async () => (await snapshot()).scenario.runBindings.length).toBe(2);
  expect((await snapshot()).dgp).toEqual(conditional.dgp);
  expect((await snapshot()).scenario.runBindings[1].point).toEqual(conditional.scenario.runBindings[1].point);
  await a.click();
  await b.click({ modifiers: ["Shift"] });
  await expect(editor.locator(".graph-inference-controls")).toContainText("2 separate fits");
  await editor.getByRole("button", { name: "Fit thermometer A, thermometer B", exact: true }).click();
  const results = page.getByRole("region", { name: "Model fit results" });
  await expect(results.locator(".fit-result-card")).toHaveCount(2);
  await expect.poll(async () => (await snapshot()).scenario.runBindings.map((b: { runId: string }) => b.runId).join(",")).not.toBe(conditional.scenario.runBindings.map((b: { runId: string }) => b.runId).join(","));
  expect((await snapshot()).data).toEqual(fittedA.data);
});
