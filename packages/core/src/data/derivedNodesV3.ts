import { datasetFingerprint } from "../fit/datasetAccess";
import type { CovariateDataset } from "./dataset";
import { edgeId, normalizeNodeMechanism, normalizeVariableModel } from "../graph";
import { describeDatasetAsset, documentDatasetAssets } from "../resolution/datasetAssets";
import { resolveDgp } from "../resolution/resolveDgp";
import type { ColumnDerivation, GraphDocumentV3 } from "../resolution/schemaV3";
import { ZERO_NOISE } from "../simulation/specEditing";
import {
  findPointMassColumn,
  pointMassColumnName,
  withCategoryDummies,
  withPointMassIndicator
} from "./pointMass";

/** Schema-v3 derived-column command. It updates data lineage, attachment, source, and graph atomically. */
export function addPointMassIndicatorV3(input: GraphDocumentV3, nodeId: string, at = 0): GraphDocumentV3 {
  const attachment = input.data.attachments.find((item) => item.nodeId === nodeId);
  const node = input.graph.nodes.find((item) => item.id === nodeId);
  const descriptor = attachment ? input.data.datasets[attachment.datasetId] : undefined;
  const base = descriptor ? documentDatasetAssets(input).resolve(descriptor.id)?.dataset : undefined;
  if (!attachment || !node || !descriptor || !base) return input;
  const existing = findPointMassColumn(base, attachment.column, at);
  const column = existing ?? pointMassColumnName(attachment.column, at);
  const dataset = existing ? base : withPointMassIndicator(base, attachment.column, { at, name: column });
  const id = `${nodeId}_is_zero`;
  if (input.graph.nodes.some((item) => item.id === id) || !dataset.columns.includes(column)) return input;
  return addDerivedBinaryNodes(input, nodeId, descriptor.id, dataset, [{
    id,
    label: `no ${node.label.toLowerCase()}`,
    column,
    derivation: existing ? null : {
      id: `derivation:point-mass:${encodeURIComponent(id)}`,
      kind: "point_mass_indicator",
      datasetId: descriptor.id,
      sourceNodeId: nodeId,
      sourceColumn: attachment.column,
      nodeId: id,
      outputColumn: column,
      at
    }
  }]);
}

/** Schema-v3 categorical-indicator command; all k-1 nodes are one transaction. */
export function addCategoryDummiesV3(input: GraphDocumentV3, nodeId: string): GraphDocumentV3 {
  const attachment = input.data.attachments.find((item) => item.nodeId === nodeId);
  const node = input.graph.nodes.find((item) => item.id === nodeId);
  const descriptor = attachment ? input.data.datasets[attachment.datasetId] : undefined;
  const base = descriptor ? documentDatasetAssets(input).resolve(descriptor.id)?.dataset : undefined;
  if (!attachment || !node || !descriptor || !base) return input;
  const variable = normalizeVariableModel(node.variable);
  const labels = Object.fromEntries(variable.categories.map((label, index) => [index, label.replace(/\W+/g, "_").toLowerCase()]));
  const built = withCategoryDummies(base, attachment.column, { labels });
  if (!built) return input;
  const reference = variable.categories[built.reference] ?? String(built.reference);
  return addDerivedBinaryNodes(input, nodeId, descriptor.id, built.dataset, built.levels.map((level) => {
    const id = `${nodeId}_is_${level.value}`;
    return {
      id,
      label: `${variable.categories[level.value] ?? level.value} (vs ${reference})`,
      column: level.column,
      derivation: {
        id: `derivation:category:${encodeURIComponent(id)}`,
        kind: "category_indicator" as const,
        datasetId: descriptor.id,
        sourceNodeId: nodeId,
        sourceColumn: attachment.column,
        nodeId: id,
        outputColumn: level.column,
        level: level.value
      }
    };
  }));
}

interface DerivedNodeSpec {
  id: string;
  label: string;
  column: string;
  derivation: ColumnDerivation | null;
}

function addDerivedBinaryNodes(
  input: GraphDocumentV3,
  sourceNodeId: string,
  datasetId: string,
  dataset: CovariateDataset,
  additions: DerivedNodeSpec[]
): GraphDocumentV3 {
  const sourceNode = input.graph.nodes.find((node) => node.id === sourceNodeId);
  if (!sourceNode || additions.length === 0 || additions.some((item) => input.graph.nodes.some((node) => node.id === item.id))) return input;
  const document = structuredClone(input);
  const identity = describeDatasetAsset(datasetId, dataset);
  document.data.datasets[datasetId] = {
    ...document.data.datasets[datasetId]!,
    data: structuredClone(dataset),
    fingerprint: identity.fingerprint,
    rowOrderFingerprint: identity.rowOrderFingerprint,
    columnFingerprints: identity.columnFingerprints
  };
  const sourceBlock = Object.values(document.dgp.empiricalBlocks).find((block) =>
    block.members.some((member) => member.nodeId === sourceNodeId));
  const blockId = sourceBlock?.id ?? `empirical:derived:${encodeURIComponent(sourceNodeId)}`;
  const block = sourceBlock ?? {
    id: blockId,
    datasetId,
    sourceFingerprint: null,
    members: [],
    sampling: "independent_rows" as const
  };
  document.dgp.empiricalBlocks[blockId] = block;

  additions.forEach((addition, index) => {
    const attachmentId = `attachment:derived:${encodeURIComponent(addition.id)}`;
    const node = {
      id: addition.id,
      label: addition.label,
      position: { x: sourceNode.position.x, y: sourceNode.position.y + 90 + index * 70 },
      roles: { ...sourceNode.roles, exposure: false, outcome: false },
      variable: normalizeVariableModel({ ...sourceNode.variable, valueType: "binary", categories: [], unit: "" })
    };
    document.graph.nodes.push(node);
    document.scenario.nodeViews[addition.id] = { ...node.variable.simulation };
    document.data.attachments.push({ id: attachmentId, nodeId: addition.id, datasetId, column: addition.column });
    if (addition.derivation) document.data.derivations.push(addition.derivation);
    document.dgp.nodeSources[addition.id] = { kind: "empirical", blockId };
    document.dgp.nodeEquations[addition.id] = {
      nodeId: addition.id,
      template: { ...normalizeNodeMechanism(undefined), combiner: "additive", intercept: 0, noise: ZERO_NOISE }
    };
    document.dgp.parameters.push({
      ref: { kind: "node_intercept", nodeId: addition.id },
      authority: { kind: "authored", value: 0 }
    });
    block.members.push({ nodeId: addition.id, column: addition.column, attachmentId });
    if (block.sourceNodeId) {
      const relationId = edgeId(block.sourceNodeId, addition.id, "directed");
      document.graph.edges.push({ id: relationId, source: block.sourceNodeId, target: addition.id, kind: "directed" });
      document.dgp.edgeRealizations[relationId] = {
        kind: "source_relation",
        edgeId: relationId,
        blockKind: "empirical",
        blockId
      };
    }
  });
  const memberColumns = block.members.map((member) => member.column);
  const indices = memberColumns.map((column) => dataset.columns.indexOf(column));
  block.sourceFingerprint = datasetFingerprint({
    name: "__empirical_source__",
    source: "schema-v3 selected columns",
    columns: memberColumns,
    rows: dataset.rows.map((row) => indices.map((index) => row[index] ?? Number.NaN)),
    covariates: []
  });
  const resolution = resolveDgp(document, undefined, input.materialization, { mode: "recompute" });
  document.materialization = resolution.materialization;
  document.updatedAt = new Date().toISOString();
  return document;
}
