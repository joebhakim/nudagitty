import type { EdgeMechanism, GraphDocument, ImposedEffect, NodeDistribution, NodeGate, NodeMechanism } from "./types";
import { cloneDocument, normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel, reconcileSimulationSpec } from "./graph";
import { setLinearCoefficient, setNode, ZERO_NOISE } from "./simulation/specEditing";
import { datasetRows, registerRuntimeDataset } from "./datasets";
import { edgeBaseline, edgeBasis, edgeContribution, interactionContribution, softplusMean } from "./simulation/interpreter";
import { drawnDataParents, fittableDgp, nodeColumn } from "./fit/dataBinding";
import { edgeKey, interceptKey, noiseKey, pinKeyElement, pinKeys } from "./fit/keys";
import { applyLink, linkForValueType } from "./fit/links";
import type { FitLink } from "./fit/links";
import type { NodeDataMode } from "./fit/provenance";
import { fitLinearModel } from "./fit/regression";
import { imposedEffectEdge } from "./imposedEffect/query";
import { imposedEffectContext } from "./imposedEffect/solver";
import { suggestImposedShare } from "./imposedEffect/estimation";
import { authorNumber, pinNodeEquation, withoutNodePins } from "./fit/stateTransitions";
import { reconcilePins } from "./fit/reconcile";

// Compatibility facade: existing callers keep importing these leaves from fitDgp/index.
export { fittableDgp, nodeColumn, pinKeyElement, pinKeys, applyLink, linkForValueType };
export { addCategoryDummies, addPointMassIndicator, categoryIndicatorCandidate, pointMassCandidate } from "./data/derivedNodes";
export { distanceCorrelation, residualDiagnostics } from "./fit/diagnostics";
export { edgeProvenance, nodeDataMode, nodeGenerates, nodeProvenance } from "./fit/provenance";
export { gateCoefficientState, imposableEffect, imposedEffectEdge } from "./imposedEffect/query";
export { imposedEffectContext } from "./imposedEffect/solver";
export { dataImpliedEffect, suggestImposedShare } from "./imposedEffect/estimation";
export { authorNumber, pinNodeEquation, syncGenerativeState, unlearnNumber, unpinForNode, unpinKey, unpinNumber } from "./fit/stateTransitions";
export { reconcilePins } from "./fit/reconcile";
export type { FitLink, NodeDataMode };
export type { DcorTest, GateCheck, NormalityCheck, ResidualDiagnostic, ResidualParentCheck } from "./fit/diagnostics";
export type { Provenance } from "./fit/provenance";
export type { GateNumberState } from "./imposedEffect/query";
export type { ImposedEffectContext, ImposedEffectSolution } from "./imposedEffect/solver";
export type { DataImpliedEffect, ShareSuggestion } from "./imposedEffect/estimation";

/**
 * Re-author the imposed effect's STORY (how much of it runs through the extensive margin) or its TARGET.
 * You never set γ/δ — reconcilePins derives them. The share is clamped to what the data can deliver.
 */
export function setImposedEffect(input: GraphDocument, patch: Partial<ImposedEffect>): GraphDocument {
  const current = input.metadata.imposedEffect;
  if (!current) return input;
  const next = { ...current, ...patch };
  if (next.target === current.target && next.extensiveShare === current.extensiveShare) return input;
  const document = cloneDocument(input);
  document.metadata.imposedEffect = next;
  return document;
}

// ---------- creating an imposed effect ----------
//
// WHY you impose rather than fit. Fitting the exposure→outcome edge is a multiple regression on all the
// pinned parents, so its coefficient is the ADJUSTED association — which, under exchangeability given those
// parents, IS the outcome-regression estimate of the causal effect. That sounds like the right thing to do,
// and it is exactly the wrong thing to do HERE, because it makes the benchmark CIRCULAR: the DGP's "truth"
// becomes the estimator's answer, so outcome regression scores 100% by construction and you conclude
// "adjustment works" having merely assumed it. For a benchmark that can FAIL, the truth has to come from
// OUTSIDE the estimation — e.g. LaLonde's actual randomised experiment (+$1,794). That is what imposing is.
//
// (On lalonde-obs the adjusted coefficient is −0.413 on the log scale — a 34% DROP — when the experimental
// truth is +3%. That is not a bug in the fit: it is the LaLonde finding. Adjustment cannot rescue PSID
// controls, and an example that fitted this edge would quietly hide precisely that.)

/**
 * Declare the causal effect this DGP carries. You give the ESTIMAND (a number in the outcome's own units);
 * reconcilePins derives whatever coefficients encode it. Two side-effects are load-bearing:
 *
 *  1. the outcome is switched from READING its data column to GENERATING (a node replaying data ignores its
 *     equation entirely, so an "imposed" effect on it would be invisible); and
 *  2. the effect edge is marked AUTHORED — a PINNED edge means "learn the effect from data", which is the
 *     circularity above, and applyImposed deliberately stands down when it sees one.
 */
export function imposeEffect(input: GraphDocument, spec: { exposure: string; outcome: string; target: number; extensiveShare?: number }): GraphDocument {
  const edge = input.graph.edges.find((e) => e.source === spec.exposure && e.target === spec.outcome && e.kind === "directed");
  if (!edge || !Number.isFinite(spec.target)) return input;

  let document = input;
  const col = nodeColumn(document, spec.outcome);
  if (col?.enabled && drawnDataParents(document, spec.outcome).length > 0) document = pinNodeEquation(document, spec.outcome);
  document = authorNumber(document, edgeKey(edge.id));

  const doc = cloneDocument(document);
  doc.metadata.imposedEffect = { target: spec.target, exposure: spec.exposure, outcome: spec.outcome };
  if (spec.extensiveShare !== undefined) {
    doc.metadata.imposedEffect.extensiveShare = spec.extensiveShare;
    return doc;
  }

  // No split given ⇒ ask the data for one. This needs the FITTED state (the confounder η's), which only
  // exists after a reconcile — hence the extra pass. Idempotent, so the caller reconciling again is free.
  const fitted = reconcilePins(doc).document;
  const suggestion = suggestImposedShare(fitted, spec.exposure, spec.outcome, spec.target);
  if (suggestion.basis === "none") return doc;               // additive/log — there is no split to pick
  const out = cloneDocument(fitted);
  out.metadata.imposedEffect = { ...out.metadata.imposedEffect!, extensiveShare: suggestion.share };
  return out;
}

/** Stop imposing. The coefficients keep their last derived values, but they are now yours (authored). */
export function clearImposedEffect(input: GraphDocument): GraphDocument {
  if (!input.metadata.imposedEffect) return input;
  const document = cloneDocument(input);
  delete document.metadata.imposedEffect;
  return document;
}

/** Switch a data node between reading its column, generating from a fitted model, or generating from an
 *  authored equation you control. "author"/"fit" disable its table_lookup so the equation drives it. */
export function setNodeDataMode(input: GraphDocument, nodeId: string, mode: NodeDataMode): GraphDocument {
  const col = nodeColumn(input, nodeId);
  if (!col) return input;
  if (mode === "fit") return reconcilePins(pinNodeEquation(input, nodeId)).document;
  const document = cloneDocument(input);
  withoutNodePins(document, nodeId);
  document.simulation.edges[col.lookupEdgeId] = { ...normalizeEdgeMechanism(document.simulation.edges[col.lookupEdgeId]), enabled: mode === "read" };
  return document;
}

/** Pin ONE number to a data fit (the node switches to generate if it was reading). Reconciles. */
export function pinNumber(input: GraphDocument, key: string): GraphDocument {
  const el = pinKeyElement(key);
  if (!el) return input;
  const nodeId = el.kind === "node" ? el.id : input.graph.edges.find((e) => e.id === el.id)?.target;
  if (!nodeId) return input;
  const document = cloneDocument(input);
  const col = nodeColumn(document, nodeId);
  if (col?.enabled) document.simulation.edges[col.lookupEdgeId] = { ...normalizeEdgeMechanism(document.simulation.edges[col.lookupEdgeId]), enabled: false };
  document.metadata.authored = document.metadata.authored.filter((k) => k !== key);
  if (!document.metadata.pins.includes(key)) document.metadata.pins = [...document.metadata.pins, key];
  return reconcilePins(document).document;
}

// "Learn the whole DGP" — pin every endogenous node (a data column with drawn data-parents), then reconcile.
export function fitDgpFromData(input: GraphDocument): GraphDocument {
  let document = input;
  for (const node of input.graph.nodes) {
    const col = nodeColumn(document, node.id);
    if (col?.enabled && drawnDataParents(document, node.id).length > 0) document = pinNodeEquation(document, node.id);
  }
  return reconcilePins(document).document;
}
