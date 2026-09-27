// Compatibility facade: existing callers keep importing these modules from fitDgp/index.
export { fitDgpFromData, pinNumber, setNodeDataMode } from "../fit/commands";
export { fittableDgp, nodeColumn } from "../fit/dataBinding";
export { distanceCorrelation, residualDiagnostics } from "../fit/diagnostics";
export { pinKeyElement, pinKeys } from "../fit/keys";
export { applyLink, linkForValueType } from "../fit/links";
export { documentProvenance, edgeProvenance, nodeDataMode, nodeGenerates, nodeProvenance } from "../fit/provenance";
export { reconcilePins } from "../fit/reconcile";
export { authorNumber, pinNodeEquation, syncGenerativeState, unlearnNumber, unpinForNode, unpinKey, unpinNumber } from "../fit/stateTransitions";
export { clearImposedEffect, imposeEffect, setImposedEffect } from "../imposedEffect/authoring";
export { dataImpliedEffect, suggestImposedShare } from "../imposedEffect/estimation";
export { gateCoefficientState, imposableEffect, imposedEffectEdge } from "../imposedEffect/query";
export { imposedEffectContext } from "../imposedEffect/solver";
export { dataImpliedEffectV3, imposableEffectV3, imposedEffectContextV3, imposedEffectEdgeV3, suggestImposedShareV3 } from "../imposedEffect/v3";
export { addCategoryDummies, addPointMassIndicator, categoryIndicatorCandidate, pointMassCandidate } from "./derivedNodes";

export type { DcorTest, GateCheck, NormalityCheck, ResidualDiagnostic, ResidualParentCheck } from "../fit/diagnostics";
export type { FitLink } from "../fit/links";
export type { DocumentProvenance, NodeDataMode, Provenance } from "../fit/provenance";
export type { DataImpliedEffect, ShareSuggestion } from "../imposedEffect/estimation";
export type { GateNumberState } from "../imposedEffect/query";
export type { ImposedEffectContext, ImposedEffectSolution } from "../imposedEffect/solver";
