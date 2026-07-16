import { createGraphDocument } from "../graph";
import { exampleDocument } from "../examples";
import { DATASETS } from "../datasets";
import type { GraphModel } from "../types";
import { hydrateGraphDocumentV3 } from "./lifecycleV3";
import { migrateGraphDocumentV2 } from "./migrateV2";
import { resolveDgp } from "./resolveDgp";
import { describeDatasetAsset } from "./datasetAssets";
import type { GraphDocumentV3 } from "./schemaV3";

export function exampleDocumentV3(id: string): GraphDocumentV3 | null {
  const legacy = exampleDocument(id);
  if (!legacy) return null;
  const migrated = migrateGraphDocumentV2(legacy).document;
  if (id === "fit-joint-perturb") upgradeFitJointExample(migrated);
  const resolution = resolveDgp(migrated, undefined, migrated.materialization, { mode: "recompute" });
  migrated.materialization = resolution.materialization;
  if (!resolution.execution.ok) throw new Error(`Example ${id} does not carry an executable materialization.`);
  return migrated;
}

function upgradeFitJointExample(document: GraphDocumentV3): void {
  const dataset = DATASETS["lalonde-obs"];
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

export function createGraphDocumentV3(graph?: Partial<GraphModel>, title = "Untitled model"): GraphDocumentV3 {
  const migrated = migrateGraphDocumentV2(createGraphDocument(graph, title)).document;
  const hydrated = hydrateGraphDocumentV3(migrated);
  if (!hydrated) throw new Error("Failed to construct schema-v3 document.");
  return hydrated.document;
}
