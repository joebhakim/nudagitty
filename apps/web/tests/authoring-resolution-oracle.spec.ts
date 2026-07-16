import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// B4 is an executable browser acceptance pass over the authoring/resolution boundary. It deliberately
// inspects the persisted schema-v3 document as well as the visible controls: the UI and the intent must
// move together, while fitting remains an explicit operation.
//
//   npm run oracle:authoring
//   PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium npm run oracle:authoring

const OUTPUT = path.join(process.cwd(), "screenshots", "b4");
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const observations: Array<Record<string, unknown>> = [];

test.use({ launchOptions: executablePath ? { executablePath } : {} });
test.beforeAll(() => mkdirSync(OUTPUT, { recursive: true }));
test.afterAll(() => {
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(OUTPUT, "report.json"), `${JSON.stringify({
    commit,
    recordedAt: new Date().toISOString(),
    observations
  }, null, 2)}\n`);
});

test("attachment and generation source remain separate axes", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Job training → earnings (recover the RCT)");
  await selectNode(page, "earnings '78");
  const editor = page.getByLabel("Variable Earnings_78");
  const source = editor.getByRole("group", { name: "Earnings_78 generation source" });
  const observed = source.getByRole("button", { name: /Observed rows/ });
  const equation = source.getByRole("button", { name: /Equation/ });

  await expect(observed).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toContainText("marginal = observed column");
  const initial = await storedDocument(page);
  const attachment = initial.data.attachments.find((item: StoredAttachment) => item.nodeId === "Earnings_78");
  expect(attachment).toBeTruthy();
  expect(initial.dgp.nodeSources.Earnings_78.kind).toBe("empirical");

  await equation.click();
  await waitForStored(page, (document) => document.dgp.nodeSources.Earnings_78?.kind === "equation");
  await expect(equation).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toContainText("modeled on parents");
  const generated = await storedDocument(page);
  expect(generated.data.attachments.find((item: StoredAttachment) => item.nodeId === "Earnings_78")).toEqual(attachment);
  await editor.screenshot({ path: shot("attached-equation-source.png"), animations: "disabled" });

  await observed.click();
  await waitForStored(page, (document) => document.dgp.nodeSources.Earnings_78?.kind === "empirical");
  await expect(observed).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toContainText("marginal = observed column");
  const replayed = await storedDocument(page);
  expect(replayed.data.attachments.find((item: StoredAttachment) => item.nodeId === "Earnings_78")).toEqual(attachment);
  expect(replayed.dgp.nodeEquations.Earnings_78).toEqual(initial.dgp.nodeEquations.Earnings_78);
  await editor.screenshot({ path: shot("attached-observed-source.png"), animations: "disabled" });

  observations.push({
    case: "separate attachment/source axes",
    example: "Job training → earnings (recover the RCT)",
    result: "pass",
    details: "Observed attachment and dormant equation survive both source switches; only nodeSources changes."
  });
});

test("manual ownership, history, and two-part constraint remain explicit", async ({ page }) => {
  test.setTimeout(150_000);
  await loadExample(page, "Job training → earnings (two-part DGP, recover +$1,794)");
  await selectNode(page, "earnings '78");
  const editor = page.getByLabel("Variable Earnings_78");
  await expect(editor.getByRole("button", { name: /Equation/ })).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toContainText("Residual check");
  const before = await storedDocument(page);
  const fittedBefore = authorityMap(before, "fitted");
  const derivedBefore = authorityMap(before, "derived");
  expect(fittedBefore.size).toBeGreaterThan(2);
  expect(derivedBefore.size).toBeGreaterThan(0);

  const fittedCells = editor.locator("button.eq-num.st-fitted");
  const fittedCellCount = await fittedCells.count();
  let authored = false;
  for (let index = 0; index < fittedCellCount; index += 1) {
    await fittedCells.nth(index).click();
    const authoredChoice = editor.locator(".eq-pop .eq-pop-state.st-authored");
    if (await authoredChoice.count()) {
      await authoredChoice.click();
      authored = true;
      break;
    }
    await fittedCells.nth(index).click();
  }
  expect(authored).toBe(true);
  await waitForStored(page, (document) => authorityMap(document, "authored").size > authorityMap(before, "authored").size);
  const edited = await storedDocument(page);
  const newlyAuthored = [...authorityMap(edited, "authored")].filter((key) => !authorityMap(before, "authored").has(key));
  expect(newlyAuthored).toHaveLength(1);
  expect(authorityMap(edited, "fitted").size).toBe(fittedBefore.size - 1);
  expect(authorityMap(edited, "derived")).toEqual(derivedBefore);

  await page.getByRole("button", { name: "Undo" }).click();
  await waitForStored(page, (document) => authorityMap(document, "fitted").size === fittedBefore.size);
  await page.getByRole("button", { name: "Redo" }).click();
  await waitForStored(page, (document) => authorityMap(document, "authored").has(newlyAuthored[0]!));

  // Open the authored exposure → outcome constraint via its equation term and move along the fixed-ATE
  // contour. The story and derived values change; the target does not.
  await editor.getByRole("button", { name: "in program", exact: true }).last().click();
  const connection = page.getByLabel("Connection In_program to Earnings_78");
  await expect(connection).toContainText("Imposed effect");
  const constraintBefore = (await storedDocument(page)).dgp.constraints[0];
  const share = connection.getByLabel("from more people working");
  const max = Number(await share.getAttribute("max"));
  const currentShare = Number(constraintBefore.extensiveShare ?? 0);
  const nextShare = currentShare > max / 2 ? max / 4 : max * 3 / 4;
  await share.fill(String(nextShare));
  await waitForStored(page, (document) => document.dgp.constraints[0]?.extensiveShare !== constraintBefore.extensiveShare);
  const constrained = await storedDocument(page);
  expect(constrained.dgp.constraints[0].target).toBe(constraintBefore.target);
  expect(authorityMap(constrained, "derived")).toEqual(derivedBefore);
  await connection.screenshot({ path: shot("two-part-imposed-constraint.png"), animations: "disabled" });

  observations.push({
    case: "mixed ownership + constraint + history",
    example: "Job training → earnings (two-part DGP, recover +$1,794)",
    result: "pass",
    newlyAuthored,
    target: constrained.dgp.constraints[0].target,
    details: "One fitted slot becomes authored, undo/redo round-trips it, and a share change preserves the imposed target and derived ownership."
  });
});

test("changing a fitted basis stales and explicit refit preserves the form", async ({ page }) => {
  test.setTimeout(150_000);
  await loadExample(page, "Job training → earnings (fitted DGP, recover +$1,794)");
  await selectNode(page, "earnings '78");
  const variable = page.getByLabel("Variable Earnings_78");
  await variable.getByRole("button", { name: "age", exact: true }).click();
  const edge = page.getByLabel("Connection Age to Earnings_78");
  const picker = edge.getByLabel("function Age to Earnings_78");
  await picker.click();
  await page.getByRole("option", { name: "log-linear", exact: true }).click();
  await edge.getByRole("button", { name: "Commit & simulate" }).click();

  const fitId = (await storedDocument(page)).dgp.fits.find((fit: StoredFit) => fit.kind === "equation" && fit.nodeId === "Earnings_78").id;
  await waitForStored(page, (document) => document.materialization.fits[fitId]?.status === "stale");
  const stale = await storedDocument(page);
  const edgeId = "directed:Age->Earnings_78";
  expect(stale.dgp.edgeRealizations[edgeId].template.kind).toBe("log_linear");
  expect(parameterAuthority(stale, `edge:${edgeId}:coefficient`).kind).toBe("fitted");

  await selectNode(page, "earnings '78");
  await expect(variable.getByRole("button", { name: "Refit with current graph →" })).toBeVisible();
  await variable.getByRole("button", { name: "Refit with current graph →" }).click();
  await waitForStored(page, (document) => document.materialization.fits[fitId]?.status === "current");
  const refitted = await storedDocument(page);
  expect(refitted.dgp.edgeRealizations[edgeId].template.kind).toBe("log_linear");
  expect(parameterAuthority(refitted, `edge:${edgeId}:coefficient`).kind).toBe("fitted");
  await page.locator(`.react-flow__edge[data-id="${edgeId}"] .edge-hit`).dispatchEvent("pointerdown");
  const refittedEdge = page.getByLabel("Connection Age to Earnings_78");
  await expect(refittedEdge.getByLabel("function Age to Earnings_78")).toContainText("log-linear");
  await refittedEdge.screenshot({ path: shot("stale-refitted-log-linear.png"), animations: "disabled" });

  observations.push({
    case: "fit staleness + mechanism form",
    example: "Job training → earnings (fitted DGP, recover +$1,794)",
    result: "pass",
    fitId,
    form: "log_linear",
    details: "Changing the authored basis retains fitted scale ownership, reports stale, and explicit refit preserves the form."
  });
});

test("new structural edge is visible but blocks simulation until parameterized", async ({ page }) => {
  test.setTimeout(120_000);
  await loadExample(page, "Does tutoring hurt test scores (unadjusted)");
  const before = await storedDocument(page);
  await page.getByRole("button", { name: "Variable" }).click();
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await waitForStored(page, (document) => document.graph.nodes.length === before.graph.nodes.length + 1);
  const added = (await storedDocument(page)).graph.nodes.find((node: StoredNode) =>
    !before.graph.nodes.some((old: StoredNode) => old.id === node.id));
  expect(added).toBeTruthy();

  await page.getByRole("button", { name: "Connect" }).click();
  await graphNode(page, "Tutoring").click();
  await page.locator(`.react-flow__node[data-id="${added.id}"]`).click();
  const edgeId = `directed:Tutoring->${added.id}`;
  await waitForStored(page, (document) => document.graph.edges.some((edge: StoredEdge) => edge.id === edgeId));
  const unresolved = await storedDocument(page);
  expect(unresolved.graph.edges.some((edge: StoredEdge) => edge.id === edgeId)).toBe(true);
  expect(parameterAuthority(unresolved, `edge:${edgeId}:coefficient`).kind).toBe("unset");

  const advanced = page.locator("details").filter({ has: page.getByText("Advanced diagnostics and artifacts", { exact: true }) });
  await advanced.locator("summary").click();
  await expect(advanced).toContainText("simulation blocked");
  await expect(advanced).toContainText("Simulation disabled because the DGP is unresolved.");
  await advanced.screenshot({ path: shot("unresolved-edge.png"), animations: "disabled" });

  observations.push({
    case: "unresolved structural edge",
    example: "Does tutoring hurt test scores (unadjusted) + new variable",
    result: "pass",
    edgeId,
    details: "The edge remains in the graph with unset authority while simulation reports an explicit blocked state."
  });
});

function shot(name: string): string {
  return path.join(OUTPUT, name);
}

async function loadExample(page: Page, title: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Examples").click();
  const domain = title.startsWith("Job training") ? "Simulation design / DGMs" : "Classic DAG patterns";
  const domainButton = page.locator(".example-domain-list").getByRole("button", { name: domain });
  if (await domainButton.count()) await domainButton.click();
  await page.getByRole("menuitem").filter({ has: page.getByText(title, { exact: true }) }).click();
  const closeGlossary = page.getByRole("button", { name: "Close glossary" });
  if (await closeGlossary.isVisible().catch(() => false)) await closeGlossary.click();
  await expect(page.getByLabel("Examples")).toContainText(title);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  // Configurators intentionally give some documents a shorter scientific title than the catalog/menu
  // title. The visible example selection is authoritative; wait only for the schema-v3 state to persist.
  await waitForStored(page, (document) => document.schemaVersion === 3 && document.graph?.nodes?.length > 0);
}

async function selectNode(page: Page, label: string): Promise<void> {
  await page.locator("text.node-label").filter({ hasText: label }).click({ force: true });
}

function graphNode(page: Page, label: string) {
  return page.locator(".react-flow__node").filter({ hasText: label }).first();
}

async function storedDocument(page: Page): Promise<StoredDocument> {
  return page.evaluate(() => JSON.parse(window.localStorage.getItem("nudagitty.document.v3") ?? "{}"));
}

async function waitForStored(page: Page, predicate: (document: StoredDocument) => boolean): Promise<void> {
  await expect.poll(async () => predicate(await storedDocument(page)), { timeout: 15_000 }).toBe(true);
}

function refKey(ref: Record<string, string>): string {
  if (ref.kind === "edge_coefficient") return `edge:${ref.edgeId}:coefficient`;
  if (ref.kind === "node_intercept") return `node:${ref.nodeId}:intercept`;
  if (ref.kind === "node_noise") return `node:${ref.nodeId}:noise:${ref.parameter}`;
  if (ref.kind === "gate_intercept") return `node:${ref.nodeId}:gate:intercept`;
  if (ref.kind === "gate_coefficient") return `node:${ref.nodeId}:gate:${ref.sourceId}`;
  return JSON.stringify(ref);
}

function authorityMap(document: StoredDocument, kind: string): Set<string> {
  return new Set(document.dgp.parameters
    .filter((parameter: StoredParameter) => parameter.authority.kind === kind)
    .map((parameter: StoredParameter) => refKey(parameter.ref)));
}

function parameterAuthority(document: StoredDocument, key: string): Record<string, unknown> {
  return document.dgp.parameters.find((parameter: StoredParameter) => refKey(parameter.ref) === key)?.authority ?? {};
}

type StoredAttachment = { nodeId: string; [key: string]: unknown };
type StoredFit = { kind: string; nodeId?: string; id: string };
type StoredNode = { id: string };
type StoredEdge = { id: string };
type StoredParameter = { ref: Record<string, string>; authority: { kind: string } };
type StoredDocument = Record<string, any>;
