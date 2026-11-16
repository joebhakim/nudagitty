import type { EquationFitFamily, ParameterRef } from "../model/types";
import { parameterRefKey } from "../model/types";
import { edgeBaseline, edgeBasis, edgeContribution, interactionContribution } from "../simulation/interpreter";
import type { EdgeMechanism, NodeMechanism } from "../simulation/types";
import { applyLink, type FitLink } from "./links";
import { fitLinearModel } from "./regression";
import { gammaMultiplierMoments } from "./gammaMoments";

export interface EquationFitPredictor {
  nodeId: string;
  column: number;
  edges: Array<{ edgeId: string; mechanism: EdgeMechanism }>;
}

export interface EquationFitKernelInput {
  nodeId: string;
  family: EquationFitFamily;
  rows: readonly number[][];
  outcomeColumn: number;
  mechanism: NodeMechanism;
  predictors: EquationFitPredictor[];
  /** Observed columns required only to evaluate authored interaction offsets. */
  interactionColumns: Readonly<Record<string, number>>;
  outputs: readonly ParameterRef[];
}

export type EquationFitKernelResult =
  | { ok: true; assignments: Map<string, number>; residualSd: number }
  | { ok: false; diagnostic: string };

/**
 * Pure equation solver. It receives resolved rows, forms, fixed values, and exact output slots; it knows
 * nothing about documents, pin strings, lookup edges, caches, or mutation.
 */
export function solveEquationFit(input: EquationFitKernelInput): EquationFitKernelResult {
  const outputs = new Set(input.outputs.map(parameterRefKey));
  const fitIntercept = outputs.has(parameterRefKey({ kind: "node_intercept", nodeId: input.nodeId }));
  const { link, binary, intensiveOnly } = familyFacts(input.family);
  const fittedEdges: Array<{
    edgeId: string;
    nodeId: string;
    column: number;
    basis: (value: number) => number;
    baseline: number;
  }> = [];
  const fixedEdges: Array<{ column: number; mechanism: EdgeMechanism }> = [];

  for (const predictor of input.predictors) {
    for (const edge of predictor.edges) {
      const ref: ParameterRef = { kind: "edge_coefficient", edgeId: edge.edgeId };
      if (outputs.has(parameterRefKey(ref))) {
        const basis = edgeBasis(edge.mechanism);
        if (!basis) return { ok: false, diagnostic: `Edge ${edge.edgeId} has no coefficient basis supported by equation fitting.` };
        fittedEdges.push({
          edgeId: edge.edgeId,
          nodeId: predictor.nodeId,
          column: predictor.column,
          basis,
          baseline: edgeBaseline(edge.mechanism)
        });
      } else {
        fixedEdges.push({ column: predictor.column, mechanism: edge.mechanism });
      }
    }
  }

  const interactionIds = new Set<string>();
  for (const interaction of input.mechanism.interactions) {
    if (interaction.kind === "product") {
      interactionIds.add(interaction.left);
      interactionIds.add(interaction.right);
    } else {
      interactionIds.add(interaction.source);
      interactionIds.add(interaction.gate);
    }
  }
  for (const id of interactionIds) {
    if (!Number.isInteger(input.interactionColumns[id]) || (input.interactionColumns[id] ?? -1) < 0) {
      return { ok: false, diagnostic: `Interaction modifier ${id} has no observed column in the fit dataset.` };
    }
  }

  const yRaw = input.rows.map((row) => {
    const value = row[input.outcomeColumn] ?? Number.NaN;
    return binary ? value : applyLink(value, link);
  });
  const offsetRaw = input.rows.map((row) => {
    let offset = fitIntercept ? 0 : input.mechanism.intercept;
    for (const fixed of fixedEdges) offset += edgeContribution(row[fixed.column] ?? 0, fixed.mechanism);
    for (const fitted of fittedEdges) offset += fitted.baseline;
    if (interactionIds.size > 0) {
      const values: Record<string, number> = {};
      for (const id of interactionIds) values[id] = row[input.interactionColumns[id]!] ?? 0;
      offset += interactionContribution(values, input.mechanism);
    }
    return offset;
  });
  const xRaw = input.rows.map((row) => fittedEdges.map((edge) => edge.basis(row[edge.column] ?? 0)));
  const keep: number[] = [];
  for (let index = 0; index < yRaw.length; index += 1) {
    const outcome = input.rows[index]?.[input.outcomeColumn] ?? Number.NaN;
    if (intensiveOnly && outcome <= 0) continue;
    if (Number.isFinite(yRaw[index]) && Number.isFinite(offsetRaw[index]) && xRaw[index]!.every(Number.isFinite)) {
      keep.push(index);
    }
  }
  if (keep.length < 4) return { ok: false, diagnostic: "The fit has fewer than four usable observed rows." };

  const y = keep.map((index) => yRaw[index]!);
  const offset = keep.map((index) => offsetRaw[index]!);
  const x = keep.map((index) => xRaw[index]!);
  const regression = fitLinearModel(y, x, offset, fitIntercept, binary, { centerPredictors: fitIntercept });
  if (!regression) return { ok: false, diagnostic: "The equation fit design is singular or unsupported." };

  let intercept = fitIntercept ? regression.intercept : input.mechanism.intercept;
  if (link === "log" && fitIntercept) {
    const currentSd = outputNoise(input, "sd") ? regression.residualSd
      : input.mechanism.noise.kind === "normal" ? input.mechanism.noise.sd : 0;
    const half = (currentSd * currentSd) / 2;
    let generated = 0;
    let target = 0;
    for (let index = 0; index < x.length; index += 1) {
      let eta = regression.intercept + offset[index]!;
      for (let column = 0; column < fittedEdges.length; column += 1) {
        eta += (regression.coefs[column] ?? 0) * x[index]![column]!;
      }
      generated += Math.exp(eta + half);
      target += Math.exp(y[index]!);
    }
    if (generated > 1e-9 && target > 1e-9) intercept = regression.intercept + Math.log(target / generated);
  }

  const assignments = new Map<string, number>();
  if (fitIntercept) assignments.set(parameterRefKey({ kind: "node_intercept", nodeId: input.nodeId }), intercept);
  fittedEdges.forEach((edge, index) => {
    assignments.set(parameterRefKey({ kind: "edge_coefficient", edgeId: edge.edgeId }), regression.coefs[index] ?? 0);
  });

  if (outputNoise(input, "sd")) {
    assignments.set(parameterRefKey({ kind: "node_response", nodeId: input.nodeId, parameter: "sd" }), regression.residualSd);
  }
  if (outputNoise(input, "shape") || outputNoise(input, "scale")) {
    let mean = 0;
    for (let index = 0; index < x.length; index += 1) {
      let eta = (fitIntercept ? regression.intercept : 0) + offset[index]!;
      for (let column = 0; column < fittedEdges.length; column += 1) {
        eta += (regression.coefs[column] ?? 0) * x[index]![column]!;
      }
      mean += eta;
    }
    mean /= Math.max(1, x.length);
    const moments = gammaMultiplierMoments(mean, regression.residualSd);
    if (!moments) return { ok: false, diagnostic: "Gamma moment fitting requires a positive fitted mean and positive residual SD yielding finite shape and scale. No bounds or variance floor were applied." };
    if (outputNoise(input, "shape")) {
      assignments.set(parameterRefKey({ kind: "node_response", nodeId: input.nodeId, parameter: "shape" }), moments.shape);
    }
    if (outputNoise(input, "scale")) {
      assignments.set(parameterRefKey({ kind: "node_response", nodeId: input.nodeId, parameter: "multiplierScale" }), moments.scale);
    }
  }

  const gateOutputs = input.outputs.filter((ref) => ref.kind === "gate_intercept" || ref.kind === "gate_coefficient");
  if (gateOutputs.length > 0) {
    const responseGate = input.mechanism.response?.kind === "two_part" ? input.mechanism.response.gate : input.mechanism.gate ?? null;
    if (!responseGate) return { ok: false, diagnostic: "The fit requests gate outputs from a node with no gate." };
    const gatePredictors = gateOutputs.flatMap((ref) => {
      if (ref.kind !== "gate_coefficient") return [];
      const predictor = input.predictors.find((candidate) => candidate.nodeId === ref.sourceId);
      const edge = predictor?.edges[0];
      const basis = edge ? edgeBasis(edge.mechanism) : null;
      return predictor && basis ? [{ ref, predictor, basis }] : [];
    });
    if (gatePredictors.length !== gateOutputs.filter((ref) => ref.kind === "gate_coefficient").length) {
      return { ok: false, diagnostic: "At least one fitted gate coefficient has no compatible observed predictor." };
    }
    const fittedGateSources = new Set(gatePredictors.map((item) => item.ref.sourceId));
    const fixedGatePredictors = Object.entries(responseGate.coefficients).flatMap(([sourceId, coefficient]) => {
      if (fittedGateSources.has(sourceId)) return [];
      const predictor = input.predictors.find((candidate) => candidate.nodeId === sourceId);
      const edge = predictor?.edges[0];
      const basis = edge ? edgeBasis(edge.mechanism) : null;
      return predictor && basis ? [{ sourceId, coefficient, predictor, basis }] : [];
    });
    const expectedFixedGateCount = Object.keys(responseGate.coefficients)
      .filter((sourceId) => !fittedGateSources.has(sourceId)).length;
    if (fixedGatePredictors.length !== expectedFixedGateCount) {
      return { ok: false, diagnostic: "At least one fixed gate coefficient has no compatible observed predictor." };
    }
    const gateInterceptRef: ParameterRef = { kind: "gate_intercept", nodeId: input.nodeId };
    const fitGateIntercept = outputs.has(parameterRefKey(gateInterceptRef));
    const gateX = input.rows.map((row) => gatePredictors.map((item) => item.basis(row[item.predictor.column] ?? 0)));
    const gateOffset = input.rows.map((row) => {
      let value = fitGateIntercept ? 0 : responseGate.intercept;
      for (const item of fixedGatePredictors) value += item.coefficient * item.basis(row[item.predictor.column] ?? 0);
      return value;
    });
    const gateKeep = gateX.map((row, index) => {
      const outcome = input.rows[index]?.[input.outcomeColumn] ?? Number.NaN;
      return Number.isFinite(outcome) && Number.isFinite(gateOffset[index]) && row.every(Number.isFinite) ? index : -1;
    }).filter((index) => index >= 0);
    const gate = fitLinearModel(
      gateKeep.map((index) => ((input.rows[index]![input.outcomeColumn] ?? 0) > 0 ? 1 : 0)),
      gateKeep.map((index) => gateX[index]!),
      gateKeep.map((index) => gateOffset[index]!),
      fitGateIntercept,
      true,
      { centerPredictors: fitGateIntercept }
    );
    if (!gate) return { ok: false, diagnostic: "The extensive-margin fit is singular or unsupported." };
    if (fitGateIntercept) assignments.set(parameterRefKey(gateInterceptRef), gate.intercept);
    gatePredictors.forEach((item, index) => assignments.set(parameterRefKey(item.ref), gate.coefs[index] ?? 0));
  }

  const missing = input.outputs.filter((ref) => !assignments.has(parameterRefKey(ref)));
  if (missing.length > 0) {
    return { ok: false, diagnostic: `The solver did not produce ${missing.map(parameterRefKey).join(", ")}.` };
  }
  return { ok: true, assignments, residualSd: regression.residualSd };
}

function familyFacts(family: EquationFitFamily): { link: FitLink; binary: boolean; intensiveOnly: boolean } {
  if (family === "binary_logit") return { link: "identity", binary: true, intensiveOnly: false };
  if (family === "positive_log" || family === "two_part_log") {
    return { link: "log", binary: false, intensiveOnly: family === "two_part_log" };
  }
  if (family === "proportion_logit") return { link: "logit", binary: false, intensiveOnly: false };
  return { link: "identity", binary: false, intensiveOnly: family === "two_part_identity" };
}

function outputNoise(input: EquationFitKernelInput, parameter: "sd" | "shape" | "scale"): boolean {
  return input.outputs.some((ref) =>
    ref.kind === "node_response" && ref.nodeId === input.nodeId && (ref.parameter === parameter || (parameter === "scale" && ref.parameter === "multiplierScale")));
}
