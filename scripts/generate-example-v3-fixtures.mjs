import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";

const root = process.cwd();
const server = await createServer({ root, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
try {
  const [{ EXAMPLES, exampleDocument }, { migrateGraphDocumentV2 }, { resolveDgp }, { DATASETS }, { describeDatasetAsset }] = await Promise.all([
    server.ssrLoadModule("/packages/core/src/examples.ts"),
    server.ssrLoadModule("/packages/core/src/resolution/migrateV2.ts"),
    server.ssrLoadModule("/packages/core/src/resolution/resolveDgp.ts"),
    server.ssrLoadModule("/packages/core/src/datasets.ts"),
    server.ssrLoadModule("/packages/core/src/resolution/datasetAssets.ts")
  ]);
  const fixtures = {};
  for (const example of EXAMPLES) {
    const legacy = exampleDocument(example.id);
    if (!legacy) throw new Error(`Example ${example.id} did not build.`);
    const document = migrateGraphDocumentV2(legacy).document;
    document.id = `example:${example.id}`;
    document.updatedAt = "1970-01-01T00:00:00.000Z";
    if (example.id === "fit-joint-perturb") upgradeFitJointExample(document, DATASETS, describeDatasetAsset);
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
