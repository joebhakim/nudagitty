import { legacyObservedData, type DocumentObservedData } from "../compatibility/observedData";
import type { DatasetAccess } from "../data/identity";
import { selectedColumnSignature } from "../data/observedData";
import { cloneDocument, normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel } from "../graph/index";
import { edgeBaseline, edgeBasis, edgeContribution, interactionContribution } from "../simulation/interpreter";
import { ZERO_NOISE } from "../simulation/specEditing";
import type { EdgeMechanism, NodeDistribution, NodeGate, NodeMechanism } from "../simulation/types";
import type { LegacyGraphDocument } from "../compatibility/types";
import { drawnDataParents } from "./dataBinding";
import { edgeKey, interceptKey, noiseKey } from "./keys";
import { applyLink, linkForValueType } from "./links";
import { fitLinearModel } from "./regression";

export interface FittedEdgeCoefficient {
  edgeId: string;
  coefficient: number;
}

export interface FitSolution {
  signature: string;
  edgeCoefficients: FittedEdgeCoefficient[];
  intercept: number;
  noise: NodeDistribution;
  combiner: NodeMechanism["combiner"];
  residualSd: number;
}

export interface GateFitSolution {
  signature: string;
  intercept: number;
  /** Only fitted parent coefficients. Applying the patch preserves authored gate coefficients. */
  coefficients: Record<string, number>;
}

export interface FitPolicy {
  datasets: DatasetAccess;
  cachedFit?: FitSolution;
  cachedGate?: GateFitSolution;
}

export interface FitPatch {
  nodeId: string;
  fitSignature: string;
  gateSignature: string | null;
  edgeCoefficients: FittedEdgeCoefficient[];
  intercept: number;
  noise: NodeDistribution;
  combiner: NodeMechanism["combiner"];
  gate: NodeGate | null | undefined;
  changedKeys: string[];
  cache: { fit: FitSolution; gate?: GateFitSolution };
}

function readCoefficient(mechanism: EdgeMechanism): number {
  return mechanism.kind === "linear" || mechanism.kind === "log_linear" || mechanism.kind === "power_law"
    ? mechanism.coefficient
    : 0;
}

function fitFormSignature(mechanism: EdgeMechanism): string {
  if (mechanism.kind === "linear" || mechanism.kind === "log_linear" || mechanism.kind === "power_law") {
    return JSON.stringify({ ...mechanism, coefficient: 0 });
  }
  return JSON.stringify(mechanism);
}

function interactionOffsets(
  document: LegacyGraphDocument,
  mechanism: NodeMechanism,
  rows: number[][],
  observed: DocumentObservedData,
  datasetId: string
): number[] {
  const zero = rows.map(() => 0);
  if (mechanism.interactions.length === 0) return zero;
  const ids = new Set<string>();
  for (const interaction of mechanism.interactions) {
    if (interaction.kind === "product") { ids.add(interaction.left); ids.add(interaction.right); }
    else { ids.add(interaction.source); ids.add(interaction.gate); }
  }
  const columns: Array<[string, number]> = [];
  for (const id of ids) {
    const column = observed.column(id);
    if (!column || column.datasetId !== datasetId || column.dataColumn < 0) return zero;
    columns.push([id, column.dataColumn]);
  }
  return rows.map((row) => {
    const values: Record<string, number> = {};
    for (const [id, column] of columns) values[id] = row[column] ?? 0;
    return interactionContribution(values, mechanism);
  });
}

interface FitDesign {
  rows: number[][];
  y: number[];
  offset: number[];
  x: number[][];
  xRaw: number[][];
  fitEdges: Array<{
    edgeId: string;
    source: string;
    dataColumn: number;
    basis: (value: number) => number;
    baseline: number;
  }>;
}

/**
 * Compute one fitted equation without mutating the document. Cache entries contain solved values, not a
 * permission to skip comparison with the current document, so a cache hit can repair tampered output.
 */
export function fitPinnedNode(document: LegacyGraphDocument, nodeId: string, policy: FitPolicy): FitPatch | null {
  const pinSet = new Set(document.metadata.pins ?? []);
  const authoredSet = new Set(document.metadata.authored ?? []);
  const node = document.graph.nodes.find((candidate) => candidate.id === nodeId);
  const observed = legacyObservedData(document, policy.datasets);
  const column = observed.column(nodeId);
  if (!node || !column) return null;
  const resolved = observed.resolve(column);
  const rows = resolved?.dataset.rows ?? [];
  if (rows.length < 4 || !resolved || column.dataColumn < 0) return null;

  const drawn = drawnDataParents(document, nodeId, observed);
  const pinnedEdges = drawn.filter((edge) => pinSet.has(edgeKey(edge.id)));
  const authoredEdges = drawn.filter((edge) => authoredSet.has(edgeKey(edge.id)));
  const fitIntercept = pinSet.has(interceptKey(nodeId));
  const valueType = normalizeVariableModel(node.variable).valueType;
  const isBinary = valueType === "binary";
  const fitNoise = !isBinary && pinSet.has(noiseKey(nodeId));
  if (pinnedEdges.length === 0 && !fitIntercept && !fitNoise) return null;

  const mechanism = normalizeNodeMechanism(document.simulation.nodes[nodeId]);
  const { link, combiner: linkCombiner } = linkForValueType(valueType, mechanism.combiner);
  const intensiveOnly = valueType === "semicontinuous" && link === "identity";
  const pinnedFacts = pinnedEdges.flatMap((edge) => {
    const parent = observed.column(edge.source);
    if (!parent || parent.datasetId !== column.datasetId || parent.dataColumn < 0) return [];
    const edgeMechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    return [{ edge, parent, mechanism: edgeMechanism }];
  });
  const authoredFacts = authoredEdges.flatMap((edge) => {
    const parent = observed.column(edge.source);
    if (!parent || parent.datasetId !== column.datasetId || parent.dataColumn < 0) return [];
    const edgeMechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    return [{ edge, parent, mechanism: edgeMechanism }];
  });

  const fitSignature = [
    `D${column.datasetId}`,
    `Y${selectedColumnSignature(column)}:${isBinary ? "binary" : link}`,
    fitIntercept ? "Pi" : `Ai${mechanism.intercept}`,
    fitNoise ? "Pn" : `An${mechanism.noise.kind === "normal" ? mechanism.noise.sd : 1}`,
    mechanism.interactions.length ? `X${JSON.stringify(mechanism.interactions)}` : "X-",
    ...pinnedFacts.map(({ edge, parent, mechanism: edgeMechanism }) =>
      `P${edge.id}:${edge.source}:${selectedColumnSignature(parent)}:${fitFormSignature(edgeMechanism)}`).sort(),
    ...authoredFacts.map(({ edge, parent, mechanism: edgeMechanism }) =>
      `A${edge.id}:${edge.source}:${selectedColumnSignature(parent)}:${JSON.stringify(edgeMechanism)}`).sort()
  ].join("|");
  const gateSignature = valueType === "semicontinuous"
    ? [
        `D${column.datasetId}`,
        `Y${selectedColumnSignature(column)}`,
        ...pinnedFacts.map(({ edge, parent, mechanism: edgeMechanism }) =>
          `P${edge.id}:${edge.source}:${selectedColumnSignature(parent)}:${fitFormSignature(edgeMechanism)}`).sort()
      ].join("|")
    : null;

  let design: FitDesign | null = null;
  const buildDesign = (): FitDesign => {
    if (design) return design;
    const authoredColumns = authoredFacts.map(({ parent, mechanism: edgeMechanism }) => ({
      mechanism: edgeMechanism,
      dataColumn: parent.dataColumn
    }));
    const fitEdges: FitDesign["fitEdges"] = [];
    const offsetPinned: Array<{ mechanism: EdgeMechanism; dataColumn: number }> = [];
    for (const fact of pinnedFacts) {
      const basis = edgeBasis(fact.mechanism);
      if (basis) {
        fitEdges.push({
          edgeId: fact.edge.id,
          source: fact.edge.source,
          dataColumn: fact.parent.dataColumn,
          basis,
          baseline: edgeBaseline(fact.mechanism)
        });
      } else {
        offsetPinned.push({ mechanism: fact.mechanism, dataColumn: fact.parent.dataColumn });
      }
    }
    const baseOffset = fitIntercept ? 0 : mechanism.intercept;
    const interactionOffset = interactionOffsets(document, mechanism, rows, observed, column.datasetId);
    const yRaw = rows.map((row) => isBinary ? (row[column.dataColumn] ?? 0) : applyLink(row[column.dataColumn] ?? 0, link));
    const offsetRaw = rows.map((row, index) => {
      let value = baseOffset + interactionOffset[index]!;
      for (const authored of authoredColumns) value += edgeContribution(row[authored.dataColumn] ?? 0, authored.mechanism);
      for (const fixed of offsetPinned) value += edgeContribution(row[fixed.dataColumn] ?? 0, fixed.mechanism);
      for (const fitted of fitEdges) value += fitted.baseline;
      return value;
    });
    const xRaw = rows.map((row) => fitEdges.map((fitted) => fitted.basis(row[fitted.dataColumn] ?? 0)));
    const keep: number[] = [];
    for (let i = 0; i < yRaw.length; i += 1) {
      if (intensiveOnly && (rows[i]![column.dataColumn] ?? 0) <= 0) continue;
      if (Number.isFinite(yRaw[i]) && Number.isFinite(offsetRaw[i]) && xRaw[i]!.every(Number.isFinite)) keep.push(i);
    }
    design = {
      rows,
      y: keep.map((index) => yRaw[index]!),
      offset: keep.map((index) => offsetRaw[index]!),
      x: keep.map((index) => xRaw[index]!),
      xRaw,
      fitEdges
    };
    return design;
  };

  let fit = policy.cachedFit?.signature === fitSignature ? policy.cachedFit : undefined;
  if (!fit) {
    const current = buildDesign();
    const regression = fitLinearModel(current.y, current.x, current.offset, fitIntercept, isBinary);
    if (!regression) return null;
    let intercept = fitIntercept ? regression.intercept : mechanism.intercept;
    const currentSd = mechanism.noise.kind === "normal" ? mechanism.noise.sd : 1;
    let noise: NodeDistribution = isBinary
      ? ZERO_NOISE
      : { kind: "normal", mean: 0, sd: fitNoise ? regression.residualSd : currentSd };
    if (intensiveOnly) {
      let mean = 0;
      for (let i = 0; i < current.x.length; i += 1) {
        let eta = (fitIntercept ? regression.intercept : mechanism.intercept) + current.offset[i]!;
        for (let j = 0; j < current.fitEdges.length; j += 1) eta += (regression.coefs[j] ?? 0) * current.x[i]![j]!;
        mean += eta;
      }
      mean /= Math.max(1, current.x.length);
      const cv = regression.residualSd / Math.max(1e-9, Math.abs(mean));
      const shape = Math.min(200, Math.max(0.2, 1 / Math.max(1e-6, cv * cv)));
      noise = { kind: "gamma", shape, scale: 1 / shape };
    }
    if (link === "log" && !intensiveOnly && fitIntercept) {
      const sd = noise.kind === "normal" ? noise.sd : 0;
      const half = (sd * sd) / 2;
      let generated = 0;
      let target = 0;
      for (let i = 0; i < current.x.length; i += 1) {
        let eta = regression.intercept + current.offset[i]!;
        for (let j = 0; j < current.fitEdges.length; j += 1) eta += (regression.coefs[j] ?? 0) * current.x[i]![j]!;
        generated += Math.exp(eta + half);
        target += Math.exp(current.y[i]!);
      }
      if (generated > 1e-9 && target > 1e-9) intercept = regression.intercept + Math.log(target / generated);
    }
    fit = {
      signature: fitSignature,
      edgeCoefficients: current.fitEdges.map((fitted, index) => ({ edgeId: fitted.edgeId, coefficient: regression.coefs[index] ?? 0 })),
      intercept,
      noise,
      combiner: isBinary ? "bernoulli_logit" : linkCombiner,
      residualSd: regression.residualSd
    };
  }

  let gateFit = gateSignature && policy.cachedGate?.signature === gateSignature ? policy.cachedGate : undefined;
  if (gateSignature && !gateFit) {
    const current = buildDesign();
    const keep: number[] = [];
    for (let i = 0; i < current.xRaw.length; i += 1) if (current.xRaw[i]!.every(Number.isFinite)) keep.push(i);
    const regression = fitLinearModel(
      keep.map((index) => ((rows[index]![column.dataColumn] ?? 0) > 0 ? 1 : 0)),
      keep.map((index) => current.xRaw[index]!),
      keep.map(() => 0),
      true,
      true
    );
    if (regression) {
      gateFit = {
        signature: gateSignature,
        intercept: regression.intercept,
        coefficients: Object.fromEntries(current.fitEdges.map((fitted, index) => [fitted.source, regression.coefs[index] ?? 0]))
      };
    }
  }

  let gate = mechanism.gate;
  if (gateFit) {
    gate = {
      intercept: gateFit.intercept,
      coefficients: { ...(mechanism.gate?.coefficients ?? {}), ...gateFit.coefficients }
    };
  }
  const changedKeys: string[] = [];
  for (const fitted of fit.edgeCoefficients) {
    const before = readCoefficient(normalizeEdgeMechanism(document.simulation.edges[fitted.edgeId]));
    if (Math.abs(before - fitted.coefficient) > 1e-9) changedKeys.push(edgeKey(fitted.edgeId));
  }
  if (fitIntercept && Math.abs(mechanism.intercept - fit.intercept) > 1e-9) changedKeys.push(interceptKey(nodeId));
  if (fitNoise && !sameValue(mechanism.noise, fit.noise)) changedKeys.push(noiseKey(nodeId));

  return {
    nodeId,
    fitSignature,
    gateSignature,
    edgeCoefficients: fit.edgeCoefficients,
    intercept: fit.intercept,
    noise: fit.noise,
    combiner: fit.combiner,
    gate,
    changedKeys,
    cache: { fit, ...(gateFit ? { gate: gateFit } : {}) }
  };
}

function writeFittedCoefficient(document: LegacyGraphDocument, edgeId: string, coefficient: number): void {
  const mechanism = normalizeEdgeMechanism(document.simulation.edges[edgeId]);
  if (mechanism.kind === "linear" || mechanism.kind === "log_linear" || mechanism.kind === "power_law") {
    document.simulation.edges[edgeId] = { ...mechanism, coefficient };
  }
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** The sole mutation point for fitted-equation patches. Clones lazily and preserves no-op identity. */
export function applyFitPatches(input: LegacyGraphDocument, patches: readonly FitPatch[]): { document: LegacyGraphDocument; changed: string[] } {
  let document = input;
  const ensureClone = () => { if (document === input) document = cloneDocument(input); };
  const changed: string[] = [];
  for (const patch of patches) {
    for (const fitted of patch.edgeCoefficients) {
      const before = readCoefficient(normalizeEdgeMechanism(document.simulation.edges[fitted.edgeId]));
      if (before === fitted.coefficient) continue;
      ensureClone();
      writeFittedCoefficient(document, fitted.edgeId, fitted.coefficient);
    }
    const current = normalizeNodeMechanism(document.simulation.nodes[patch.nodeId]);
    const desired = normalizeNodeMechanism({
      ...current,
      intercept: patch.intercept,
      combiner: patch.combiner,
      noise: patch.noise,
      gate: patch.gate
    });
    if (!sameValue(current, desired)) {
      ensureClone();
      document.simulation.nodes[patch.nodeId] = desired;
    }
    changed.push(...patch.changedKeys);
  }
  return { document, changed: [...new Set(changed)] };
}
