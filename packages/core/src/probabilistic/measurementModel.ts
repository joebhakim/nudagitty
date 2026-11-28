import type { ModelDocument, StatisticalModelIntent } from "../model/types";
import { materializeStatisticalModel } from "../model/statisticalModel";
import { datasetFor } from "./graphDocument";
import type { ParameterSpec } from "./types";

/** A deliberately small setup flow: two continuous readings of one latent common cause. */
export function measurementModelCandidate(document: ModelDocument) {
  const sources = new Set(Object.values(document.dgp.empiricalBlocks).map(block => block.sourceNodeId));
  const nodes = document.graph.nodes.filter(node => !sources.has(node.id) && (
    document.data.attachments.some(a => a.nodeId === node.id) ||
    document.graph.edges.some(e => e.source === node.id || e.target === node.id)
  ));
  const latent = nodes.filter(node => node.roles.latent && !document.data.attachments.some(a => a.nodeId === node.id));
  const readings = nodes.filter(node => document.data.attachments.some(a => a.nodeId === node.id));
  if (nodes.length !== 3 || latent.length !== 1 || readings.length !== 2 || nodes.some(node => node.variable.valueType !== "continuous")) return null;
  const edges = document.graph.edges.filter(edge => !sources.has(edge.source));
  if (edges.length !== 2 || readings.some(node => !edges.some(edge => edge.kind === "directed" && edge.source === latent[0]!.id && edge.target === node.id && document.dgp.edgeRealizations[edge.id]?.kind === "equation"))) return null;
  const attachments = readings.map(node => document.data.attachments.find(a => a.nodeId === node.id)!);
  if (attachments[0]!.datasetId !== attachments[1]!.datasetId) return null;
  const dataset = datasetFor(document, attachments[0]!.datasetId);
  if (!dataset) return null;
  const columns = attachments.map(a => dataset.columns.indexOf(a.column));
  if (new Set(columns).size !== 2 || columns.some(c => c < 0)) return null;
  const rows = dataset.rows.map(row => columns.map(c => row[c]!)).filter(row => row.every(Number.isFinite));
  if (rows.length < 3) return null;
  const modeled = new Set(Object.values(document.dgp.statisticalModel?.factors ?? {}).map(f => f.nodeId));
  const unmodeled = nodes.filter(node => !modeled.has(node.id));
  return { latent: latent[0]!, readings, edges, attachments, rows, unmodeled };
}

/** Explicitly accepted calibration assumptions, with data-based optimizer starts only. */
export function calibratedMeasurementModel(document: ModelDocument, options: { replaceExisting?: boolean } = {}): StatisticalModelIntent {
  const candidate = measurementModelCandidate(document);
  if (!candidate) throw new Error("Choose two continuous readings of one latent common cause, paired in one table.");
  const existing = Object.values(document.dgp.statisticalModel?.factors ?? {});
  if (existing.length && !options.replaceExisting) throw new Error("Probability laws already exist. Edit them rather than replacing them with a preset.");
  const nodeIds = new Set([candidate.latent, ...candidate.readings].map(node => node.id));
  if (existing.some(f => !nodeIds.has(f.nodeId))) throw new Error("Other variables have probability laws. Configure the measurement models individually to preserve those laws.");
  const { latent, readings, edges, attachments, rows } = candidate;
  const means = [0, 1].map(j => rows.reduce((sum, row) => sum + row[j]!, 0) / rows.length);
  const variances = means.map((mean, j) => rows.reduce((sum, row) => sum + (row[j]! - mean) ** 2, 0) / rows.length);
  const covariance = rows.reduce((sum, row) => sum + (row[0]! - means[0]!) * (row[1]! - means[1]!), 0) / rows.length;
  const floor = Math.max(1e-4, Math.max(...variances) * 0.01);
  const shared = Math.max(floor, Math.min(covariance, Math.min(...variances) - floor));
  const parameter = (parameterId: string) => ({ kind: "parameter" as const, parameterId });
  const parameters: ParameterSpec[] = [];
  const factors: StatisticalModelIntent["factors"] = {};
  const relations: NonNullable<StatisticalModelIntent["relations"]> = {};
  const plateId = `plate:${attachments[0]!.datasetId}`;
  for (const [index, node] of [latent, ...readings].entries()) {
    const intercept = `sem:${node.id}:intercept`, sd = `sem:${node.id}:sd`;
    parameters.push({ id: intercept, label: `${node.label} ${index === 0 ? "mean" : "offset"}`, domain: { kind: "real" }, ...(index === 0 ? { initial: (means[0]! + means[1]!) / 2 } : { fixed: 0 }) });
    parameters.push({ id: sd, label: `${node.label} ${index === 0 ? "SD" : "noise SD"}`, domain: { kind: "positive" }, initial: Math.sqrt(index === 0 ? shared : Math.max(floor, variances[index - 1]! - shared)) });
    const edge = edges.find(e => e.target === node.id);
    const factorId = `factor:${node.id}`;
    factors[factorId] = { id: factorId, nodeId: node.id, plateId,
      form: { kind: "linear_response", family: "normal", interceptParameterId: intercept, scaleParameterId: sd },
      distribution: { family: "normal", location: parameter(intercept), scale: parameter(sd) },
      conditionalOn: edge ? [latent.id] : [], relationIds: edge ? [edge.id] : [],
      description: index === 0 ? "Normal population variation across independent occasions." : "Calibrated measurement: unit sensitivity, zero offset, independent Normal error."
    };
    if (edge) {
      const coefficient = `sem:${edge.id}:coefficient`;
      parameters.push({ id: coefficient, label: `${node.label} sensitivity`, domain: { kind: "real" }, fixed: 1 });
      relations[edge.id] = { edgeId: edge.id, factorId, sourceNodeId: latent.id, targetNodeId: node.id, target: "linear_predictor", basis: { kind: "linear", center: 0 }, coefficientParameterIds: [coefficient] };
    }
  }
  return materializeStatisticalModel({ schemaVersion: 2, parameters, factors, relations, plates: [{ id: plateId, kind: "iid_rows", datasetId: attachments[0]!.datasetId }] });
}
