import type { EdgeMechanism, NodeMechanism } from "../simulation/types";
import type { ImposedEffectFamily } from "./query";
import { edgeBasis, edgeContribution, interactionContribution, softplusMean } from "../simulation/interpreter";

export interface ImposedEffectSolution {
  gamma: number;
  delta: number;
  extensiveShare: number;
  clamped: boolean;
  extensive: number;
  intensive: number;
}

export interface ImposedEffectContext {
  family: ImposedEffectFamily;
  identityAmount: boolean;
  exposure: string;
  outcome: string;
  edgeId: string;
  target: number;
  c0: number;
  amax: number;
  s: (gamma: number) => number;
  maxExtensiveShare: number;
  deltaFloor: number;
  deltaFor: (gamma: number) => number;
  decompose: (gamma: number, delta: number) => { extensive: number; intensive: number; ate: number };
  solve: (share: number) => ImposedEffectSolution;
  heterogeneous: boolean;
}

export interface ImposedEffectKernelInput {
  family: ImposedEffectFamily;
  exposure: string;
  outcome: string;
  edgeId: string;
  target: number;
  mechanism: NodeMechanism;
  parents: Array<{ sourceId: string; mechanism: EdgeMechanism }>;
  /** Resolved observed rows keyed by graph node ID. Required only by nonlinear or heterogeneous effects. */
  observations: ReadonlyArray<Readonly<Record<string, number>>>;
}

export type ImposedEffectKernelResult =
  | { ok: true; context: ImposedEffectContext }
  | { ok: false; diagnostic: string };

export const sigmoid01 = (x: number): number => 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, x))));

/** Pure estimand-to-parameter solver with no document, attachment, registry, or mutation dependencies. */
export function buildImposedEffectContext(input: ImposedEffectKernelInput): ImposedEffectKernelResult {
  const { family, exposure, outcome, edgeId, target, mechanism } = input;
  if (!Number.isFinite(target)) return { ok: false, diagnostic: "The imposed-effect target is not finite." };

  const interactionIds = new Set<string>();
  for (const interaction of mechanism.interactions) {
    if (interaction.kind === "product") {
      interactionIds.add(interaction.left);
      interactionIds.add(interaction.right);
    } else {
      interactionIds.add(interaction.source);
      interactionIds.add(interaction.gate);
    }
  }
  interactionIds.delete(exposure);
  if (interactionIds.size > 0 && input.observations.length === 0) {
    return { ok: false, diagnostic: "The imposed effect needs observed modifier values that are unavailable." };
  }
  for (const id of interactionIds) {
    if (input.observations.some((row) => !Number.isFinite(row[id]))) {
      return { ok: false, diagnostic: `The imposed effect cannot resolve modifier ${id}.` };
    }
  }
  const shiftRows = input.observations.length > 0 ? input.observations : interactionIds.size === 0 ? [{}] : [];
  const shifts = mechanism.interactions.length === 0 ? [] : shiftRows.map((row) =>
    interactionContribution({ ...row, [exposure]: 1 }, mechanism) -
    interactionContribution({ ...row, [exposure]: 0 }, mechanism));
  const heterogeneous = shifts.some((value) => value !== 0);
  const shiftAt = (index: number) => shifts[index] ?? 0;
  const meanShift = shifts.length > 0 ? shifts.reduce((sum, value) => sum + value, 0) / shifts.length : 0;

  if (family === "additive") {
    const delta = target - meanShift;
    const solve = (): ImposedEffectSolution => ({
      gamma: 0,
      delta,
      extensiveShare: 0,
      clamped: false,
      extensive: 0,
      intensive: target
    });
    return {
      ok: true,
      context: {
        family,
        identityAmount: false,
        exposure,
        outcome,
        edgeId,
        target,
        c0: 0,
        amax: 0,
        s: () => 0,
        maxExtensiveShare: 0,
        deltaFloor: -Infinity,
        deltaFor: () => delta,
        decompose: () => ({ extensive: 0, intensive: target, ate: target }),
        solve,
        heterogeneous
      }
    };
  }

  if (input.observations.length < 4) {
    return { ok: false, diagnostic: "The nonlinear imposed effect has fewer than four usable observed rows." };
  }
  const twoPart = mechanism.response?.kind === "two_part" ? mechanism.response : null;
  const identityAmount = twoPart ? twoPart.amount.kind === "gamma_softplus" : mechanism.combiner === "positive_softplus";
  const sd = twoPart?.amount.kind === "lognormal"
    ? twoPart.amount.logSd
    : mechanism.noise.kind === "normal" ? mechanism.noise.sd : 0;
  const halfVariance = (sd * sd) / 2;
  const gate = twoPart?.gate ?? mechanism.gate;
  const etaGate: number[] = [];
  const etaAmount: number[] = [];
  const amount: number[] = [];
  const confounders = input.parents.filter((parent) => parent.sourceId !== exposure);
  for (const row of input.observations) {
    let gatePredictor = gate?.intercept ?? 0;
    let amountPredictor = mechanism.intercept;
    for (const parent of confounders) {
      const value = row[parent.sourceId] ?? 0;
      amountPredictor += edgeContribution(value, parent.mechanism);
      const basis = edgeBasis(parent.mechanism);
      gatePredictor += (gate?.coefficients[parent.sourceId] ?? 0) * (basis ? basis(value) : value);
    }
    etaGate.push(gatePredictor);
    etaAmount.push(amountPredictor);
    amount.push(identityAmount
      ? softplusMean(amountPredictor, mechanism.intercept)
      : Math.exp(amountPredictor + halfVariance));
  }
  const count = input.observations.length;
  const meanAmount = amount.reduce((sum, value) => sum + value, 0) / count;
  const modifiedMeanAmount = heterogeneous
    ? amount.reduce((sum, value, index) => sum + value * Math.exp(shiftAt(index)), 0) / count
    : meanAmount;
  const amountAt = (index: number, delta: number) => identityAmount
    ? softplusMean(etaAmount[index]! + delta + shiftAt(index), mechanism.intercept)
    : amount[index]! * Math.exp(delta + shiftAt(index));

  if (family === "log") {
    const delta = Math.log(Math.max(1e-9, meanAmount + target) / Math.max(1e-9, modifiedMeanAmount));
    const solve = (): ImposedEffectSolution => ({
      gamma: 0,
      delta,
      extensiveShare: 0,
      clamped: false,
      extensive: 0,
      intensive: target
    });
    return {
      ok: true,
      context: {
        family,
        identityAmount: false,
        exposure,
        outcome,
        edgeId,
        target,
        c0: meanAmount,
        amax: meanAmount,
        s: () => meanAmount,
        maxExtensiveShare: 0,
        deltaFloor: -Infinity,
        deltaFor: () => delta,
        decompose: () => ({ extensive: 0, intensive: target, ate: target }),
        solve,
        heterogeneous
      }
    };
  }

  const reach = (gamma: number) => etaGate.reduce(
    (sum, value, index) => sum + sigmoid01(value + gamma) * amount[index]!, 0) / count;
  const modifiedReach = heterogeneous
    ? (gamma: number) => etaGate.reduce(
      (sum, value, index) => sum + sigmoid01(value + gamma) * amount[index]! * Math.exp(shiftAt(index)), 0) / count
    : reach;
  const c0 = reach(0);
  const amax = meanAmount;
  const maxExtensiveShare = target > 0 ? Math.min(1, Math.max(0, amax - c0) / target) : 0;
  const decompose = (gamma: number, delta: number) => {
    let extensive = 0;
    let intensive = 0;
    let ate = 0;
    for (let index = 0; index < count; index += 1) {
      const p0 = sigmoid01(etaGate[index]!);
      const p1 = sigmoid01(etaGate[index]! + gamma);
      const a0 = amount[index]!;
      const a1 = amountAt(index, delta);
      extensive += (p1 - p0) * a0;
      intensive += p1 * (a1 - a0);
      ate += p1 * a1 - p0 * a0;
    }
    return { extensive: extensive / count, intensive: intensive / count, ate: ate / count };
  };
  const deltaFor = (gamma: number) => {
    if (!identityAmount) return Math.log((c0 + target) / Math.max(1e-9, modifiedReach(gamma)));
    let low = -Math.abs(mechanism.intercept) - Math.abs(target);
    let high = Math.abs(mechanism.intercept) + Math.abs(target) * 4;
    for (let iteration = 0; iteration < 90; iteration += 1) {
      const middle = (low + high) / 2;
      if (decompose(gamma, middle).ate < target) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  };
  const deltaFloor = identityAmount
    ? deltaFor(40)
    : Math.log((c0 + target) / Math.max(1e-9, modifiedMeanAmount));
  const solve = (requestedShare: number): ImposedEffectSolution => {
    const wanted = Math.max(0, Math.min(1, requestedShare));
    const share = Math.min(wanted, maxExtensiveShare);
    const gamma = share <= 0 ? 0 : bisectMonotone(reach, c0 + share * target, 0, 8);
    const delta = deltaFor(gamma);
    const parts = decompose(gamma, delta);
    return {
      gamma,
      delta,
      extensiveShare: share,
      clamped: share < wanted - 1e-9,
      extensive: parts.extensive,
      intensive: parts.intensive
    };
  };
  return {
    ok: true,
    context: {
      family,
      identityAmount,
      exposure,
      outcome,
      edgeId,
      target,
      c0,
      amax,
      s: reach,
      maxExtensiveShare,
      deltaFloor,
      deltaFor,
      decompose,
      solve,
      heterogeneous
    }
  };
}

function bisectMonotone(f: (value: number) => number, target: number, low: number, high: number): number {
  let a = low;
  let b = high;
  for (let iteration = 0; iteration < 80 && f(b) < target; iteration += 1) b *= 2;
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const middle = (a + b) / 2;
    if (f(middle) < target) a = middle;
    else b = middle;
  }
  return (a + b) / 2;
}
