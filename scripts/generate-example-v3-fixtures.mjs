import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";

const root = process.cwd();
const server = await createServer({ root, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
try {
  const [{ EXAMPLES, legacyExampleDocument }, { migrateGraphDocumentV2 }, { resolveDgp }, { DATASETS }, { describeDatasetAsset }] = await Promise.all([
    server.ssrLoadModule("/packages/core/src/examples/index.ts"),
    server.ssrLoadModule("/packages/core/src/compatibility/migrateV2.ts"),
    server.ssrLoadModule("/packages/core/src/resolution/resolveDgp.ts"),
    server.ssrLoadModule("/packages/core/src/data/registry.ts"),
    server.ssrLoadModule("/packages/core/src/data/assets.ts")
  ]);
  const fixtures = {};
  for (const example of EXAMPLES) {
    // These workshop checkpoints are authored natively, not migrated from v2.
    if (["synthetic-cars", "two-thermometers"].includes(example.id)) continue;
    const legacy = legacyExampleDocument(example.id);
    if (!legacy) throw new Error(`Example ${example.id} did not build.`);
    const document = migrateGraphDocumentV2(legacy).document;
    document.id = `example:${example.id}`;
    document.updatedAt = "1970-01-01T00:00:00.000Z";
    if (example.id === "fit-joint-perturb") upgradeFitJointExample(document, DATASETS, describeDatasetAsset);
    if (example.id === "wip-support-rhc") orderSupportQuestions(document);
    if ([
      "wip-literature-lalonde-1986",
      "wip-literature-card-krueger",
      "wip-literature-nhefs-ch12",
      "wip-support-rhc"
    ].includes(example.id)) upgradeObservedReplay(document);
    // Migration already characterized the current materialization. Only a generator upgrade that explicitly
    // detaches it (currently fit-joint-perturb) needs a scientific recompute; validation preserves v2 parity.
    const mode = document.materialization.status === "unresolved" ? "recompute" : "validate";
    const resolution = resolveDgp(document, undefined, document.materialization, { mode });
    document.materialization = resolution.materialization;
    if (!resolution.execution.ok) throw new Error(`Example ${example.id} did not resolve.`);
    fixtures[example.id] = document;
  }
  const destination = resolve(root, "packages/core/src/examples/generated-v3.json");
  await writeFile(destination, `${JSON.stringify(fixtures)}\n`, "utf8");
  process.stdout.write(`wrote ${Object.keys(fixtures).length} schema-v3 example fixtures to ${destination}\n`);
} finally {
  await server.close();
}

function orderSupportQuestions(document) {
  const outcomes = ["Death_30d", "Days_alive_30d", "Death_180d"];
  document.analysis.questionSpace = {
    exposureCandidates: ["RHC_24h"],
    outcomeCandidates: outcomes
  };
  const planByOutcome = new Map(document.analysis.plans.map((plan) => [plan.outcome, plan]));
  document.analysis.plans = outcomes.flatMap((outcome) => {
    const plan = planByOutcome.get(outcome);
    return plan ? [plan] : [];
  });
}

function upgradeObservedReplay(document) {
  const sourceNodeId = "Row_source";
  const sourceEdgeIds = new Set(document.graph.edges
    .filter((edge) => edge.source === sourceNodeId)
    .map((edge) => edge.id));

  // In schema v2, a synthetic row-index node was needed to make multiple table lookups choose the
  // same patient. Schema v3's joint empirical block owns that invariant directly. Keeping the old
  // node would falsely make file-row identity a latent causal common cause and greatly expand
  // causal path searches, so the shipped fixture drops only that compatibility plumbing.
  document.graph.nodes = document.graph.nodes.filter((node) => node.id !== sourceNodeId);
  document.graph.edges = document.graph.edges.filter((edge) => !sourceEdgeIds.has(edge.id));
  delete document.dgp.nodeSources[sourceNodeId];
  delete document.dgp.nodeEquations[sourceNodeId];
  for (const edgeId of sourceEdgeIds) delete document.dgp.edgeRealizations[edgeId];
  for (const block of Object.values(document.dgp.empiricalBlocks)) {
    if (block.sourceNodeId === sourceNodeId) delete block.sourceNodeId;
  }
  document.dgp.parameters = document.dgp.parameters.filter(({ ref }) =>
    ref.nodeId !== sourceNodeId && !sourceEdgeIds.has(ref.edgeId));
  delete document.scenario.nodeViews[sourceNodeId];
  document.data.attachments = document.data.attachments.map(({ legacyLookupEdgeId, ...attachment }) =>
    legacyLookupEdgeId && sourceEdgeIds.has(legacyLookupEdgeId) ? attachment : { ...attachment, ...(legacyLookupEdgeId ? { legacyLookupEdgeId } : {}) });
  document.materialization = { status: "unresolved", parameters: [], artifacts: [], fits: {}, constraints: {} };
}

function upgradeFitJointExample(document, datasets, describeDatasetAsset) {
  const dataset = datasets["lalonde-obs"];
  const block = document.dgp.copulaBlocks[0];
  if (!dataset || !block || block.authority.kind !== "fitted") return;
  const fitId = block.authority.fitId;
  const datasetId = "dataset:lalonde-obs";
  const identity = describeDatasetAsset(datasetId, dataset);
  document.data.datasets[datasetId] = {
    id: datasetId,
    name: "lalonde-obs",
    legacyName: "lalonde-obs",
    storage: "builtin",
    fingerprint: identity.fingerprint,
    rowOrderFingerprint: identity.rowOrderFingerprint,
    columnFingerprints: identity.columnFingerprints
  };
  const members = [
    { nodeId: "Age", column: "age", attachmentId: "attachment:fit-joint:age" },
    { nodeId: "Education", column: "education", attachmentId: "attachment:fit-joint:education" }
  ];
  document.data.attachments.push(...members.map((member) => ({
    id: member.attachmentId,
    nodeId: member.nodeId,
    datasetId,
    column: member.column
  })));
  document.dgp.fits = document.dgp.fits.filter((fit) => fit.id !== fitId);
  document.dgp.fits.push({
    kind: "copula",
    id: fitId,
    blockId: block.id,
    datasetId,
    members: members.map(({ nodeId, attachmentId }) => ({ nodeId, attachmentId })),
    algorithm: { kind: "gaussian_vine", pairwiseCap: 1500 }
  });
  document.materialization = { status: "unresolved", parameters: [], artifacts: [], fits: {}, constraints: {} };
}
