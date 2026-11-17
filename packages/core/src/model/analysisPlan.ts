import { normalizeEstimandQuery, type EstimandQuery } from "./estimand";
import type { ModelVariableRef, OutcomeModelSpec } from "../fit/outcomeModel";
import {
  compatibleOutcomeResponses,
  createDefaultOutcomeModelSpec,
  legacyOutcomeModelSpec,
  reconcileOutcomeModelSpec
} from "../fit/outcomeModel";
import { normalizeVariableModel } from "../graph/index";
import type { OutcomeLearnerId } from "../longitudinal/estimation/learners";
import type { CovariateBasis } from "../longitudinal/types";
import type { GraphModel } from "../graph/types";

export interface AnalysisQuestion {
  treatments: string[];
  outcome: string;
}

export interface AnalysisQuestionCandidates {
  exposureCandidates: string[];
  outcomeCandidates: string[];
}

export type AnalysisCovariateEncoding =
  | { kind: "native" }
  | { kind: "bins"; cutpoints: number[] };

export interface AnalysisCovariateSpec {
  nodeId: string;
  encoding: AnalysisCovariateEncoding;
}

export type AnalysisView =
  | { kind: "crude" }
  | { kind: "stratified"; by: AnalysisCovariateSpec[] }
  | { kind: "adjusted"; covariates: AnalysisCovariateSpec[] }
  | { kind: "instrumental"; instrument: string };

export interface AnalysisPlan extends AnalysisQuestion {
  quantity?: EstimandQuery;
  /** Explicitly choose a live finite synthetic study; absence preserves saved-example behavior. */
  sampleSource?: "recorded" | "live";
  studyRows?: number;
  /** Absent on saved documents means the explicitly labeled legacy analysis specification. */
  modelSource?: "canvas" | "legacy";
  ipwNormalization?: "hajek" | "horvitz_thompson";
  outcomeModelSpec: OutcomeModelSpec;
  /** Added count per binary probability-table outcome. Omitted/zero means no smoothing. */
  propensityPseudocount?: number;
  view: AnalysisView;
}

export interface AnalysisIntent {
  questionSpace: AnalysisQuestionCandidates;
  /** One normalized plan per atomic question; missing persisted entries receive a complete crude default. */
  plans: AnalysisPlan[];
}

export interface AnalysisIntentDiagnostic {
  code:
    | "duplicate_plan"
    | "duplicate_treatment"
    | "endpoint_overlap"
    | "invalid_bins"
    | "latent_control"
    | "latent_endpoint"
    | "missing_node"
    | "noncandidate_question";
  message: string;
  planKey?: string;
  nodeId?: string;
}

export function analysisQuestionKey(question: AnalysisQuestion): string {
  return JSON.stringify([question.treatments, question.outcome]);
}

export function analysisQuestions(intent: AnalysisIntent): AnalysisQuestion[] {
  const questions: AnalysisQuestion[] = [];
  for (const exposure of intent.questionSpace.exposureCandidates) {
    for (const outcome of intent.questionSpace.outcomeCandidates) {
      if (exposure === outcome) continue;
      questions.push({ treatments: [exposure], outcome });
    }
  }
  return questions;
}

export function defaultAnalysisQuestion(intent: AnalysisIntent): AnalysisQuestion | null {
  return analysisQuestions(intent)[0] ?? null;
}

export function analysisPlanForQuestion(intent: AnalysisIntent, question: AnalysisQuestion, graph: GraphModel): AnalysisPlan {
  const key = analysisQuestionKey(question);
  return intent.plans.find((plan) => analysisQuestionKey(plan) === key)
    ?? createDefaultAnalysisPlan(graph, question);
}

export function withAnalysisPlan(intent: AnalysisIntent, plan: AnalysisPlan): AnalysisIntent {
  const key = analysisQuestionKey(plan);
  const plans = intent.plans.filter((candidate) => analysisQuestionKey(candidate) !== key);
  plans.push(clonePlan(plan));
  return { ...intent, plans };
}

export function withQuestionMembership(
  intent: AnalysisIntent,
  nodeId: string,
  kind: "exposure" | "outcome",
  included: boolean
): AnalysisIntent {
  const field = kind === "exposure" ? "exposureCandidates" : "outcomeCandidates";
  const current = intent.questionSpace[field];
  const next = included
    ? unique([...current, nodeId])
    : current.filter((id) => id !== nodeId);
  const questionSpace = { ...intent.questionSpace, [field]: next };
  const validKeys = new Set(analysisQuestions({ questionSpace, plans: [] }).map(analysisQuestionKey));
  return {
    questionSpace,
    plans: intent.plans.filter((plan) => validKeys.has(analysisQuestionKey(plan)))
  };
}

export function renameAnalysisNode(intent: AnalysisIntent, oldId: string, newId: string): AnalysisIntent {
  const rename = (id: string) => id === oldId ? newId : id;
  return {
    questionSpace: {
      exposureCandidates: unique(intent.questionSpace.exposureCandidates.map(rename)),
      outcomeCandidates: unique(intent.questionSpace.outcomeCandidates.map(rename))
    },
    plans: intent.plans.map((plan) => ({
      ...plan,
      treatments: plan.treatments.map(rename),
      outcome: rename(plan.outcome),
      quantity: plan.quantity ? { ...plan.quantity, condition: plan.quantity.condition ? { ...plan.quantity.condition, nodeId: rename(plan.quantity.condition.nodeId) } : undefined,
        policy: plan.quantity.policy ? { ...plan.quantity.policy, nodeId: rename(plan.quantity.policy.nodeId) } : undefined } : undefined,
      outcomeModelSpec: renameOutcomeModelNode(plan.outcomeModelSpec, oldId, newId),
      view: renameViewNode(plan.view, oldId, newId)
    }))
  };
}

export function analysisIntentFromLegacyGraph(graph: GraphModel): AnalysisIntent {
  const questionSpace: AnalysisQuestionCandidates = {
    exposureCandidates: graph.nodes.filter((node) => node.roles.exposure && !node.roles.latent).map((node) => node.id),
    outcomeCandidates: graph.nodes.filter((node) => node.roles.outcome && !node.roles.latent).map((node) => node.id)
  };
  const intent: AnalysisIntent = { questionSpace, plans: [] };
  const adjusted = graph.nodes.filter((node) => node.roles.adjusted && !node.roles.latent);
  const instrument = graph.nodes.find((node) => node.roles.instrument && !node.roles.latent);
  for (const question of analysisQuestions(intent)) {
    const controls = adjusted
      .filter((node) => !question.treatments.includes(node.id) && node.id !== question.outcome)
      .map((node) => ({
        nodeId: node.id,
        encoding: node.variable.adjustment.method === "bins"
          ? { kind: "bins" as const, cutpoints: [...node.variable.adjustment.cutpoints] }
          : { kind: "native" as const }
      }));
    const standardize = adjusted.every((node) => node.variable.adjustment.standardize !== false);
    const view: AnalysisView = controls.length > 0
      ? standardize
        ? { kind: "adjusted", covariates: controls }
        : { kind: "stratified", by: controls }
      : instrument && !question.treatments.includes(instrument.id) && instrument.id !== question.outcome
        ? { kind: "instrumental", instrument: instrument.id }
        : { kind: "crude" };
    intent.plans.push({ ...createDefaultAnalysisPlan(graph, question, view), modelSource: "legacy" });
  }
  return intent;
}

export function normalizeAnalysisIntent(raw: unknown, graph: GraphModel): AnalysisIntent {
  if (!raw || typeof raw !== "object") return analysisIntentFromLegacyGraph(graph);
  const input = raw as Partial<AnalysisIntent>;
  const ids = new Set(graph.nodes.map((node) => node.id));
  const observedIds = new Set(graph.nodes.filter((node) => !node.roles.latent).map((node) => node.id));
  const questionSpace: AnalysisQuestionCandidates = {
    exposureCandidates: normalizeIds(input.questionSpace?.exposureCandidates, observedIds),
    outcomeCandidates: normalizeIds(input.questionSpace?.outcomeCandidates, observedIds)
  };
  const validQuestions = new Set(analysisQuestions({ questionSpace, plans: [] }).map(analysisQuestionKey));
  const normalizedPlans = Array.isArray(input.plans)
    ? input.plans.flatMap((candidate) => {
      const plan = normalizePlan(candidate, graph);
      return plan && validQuestions.has(analysisQuestionKey(plan)) ? [plan] : [];
    })
    : [];
  const deduplicated = new Map(normalizedPlans.map((plan) => [analysisQuestionKey(plan), plan]));
  const plans = analysisQuestions({ questionSpace, plans: [] }).map((question) => deduplicated.get(analysisQuestionKey(question)) ?? createDefaultAnalysisPlan(graph, question));
  return { questionSpace, plans };
}

export function validateAnalysisIntent(intent: AnalysisIntent, graph: GraphModel): AnalysisIntentDiagnostic[] {
  const diagnostics: AnalysisIntentDiagnostic[] = [];
  const ids = new Set(graph.nodes.map((node) => node.id));
  const validQuestions = new Set(analysisQuestions(intent).map(analysisQuestionKey));
  const seenPlans = new Set<string>();
  for (const id of [...intent.questionSpace.exposureCandidates, ...intent.questionSpace.outcomeCandidates]) {
    const node = graph.nodes.find((candidate) => candidate.id === id);
    if (!ids.has(id)) diagnostics.push({ code: "missing_node", nodeId: id, message: `Question space references missing node ${id}.` });
    else if (node?.roles.latent) diagnostics.push({ code: "latent_endpoint", nodeId: id, message: `Latent node ${id} cannot be an empirical question endpoint.` });
  }
  for (const plan of intent.plans) {
    const key = analysisQuestionKey(plan);
    if (seenPlans.has(key)) diagnostics.push({ code: "duplicate_plan", planKey: key, message: `Question ${key} has more than one analysis plan.` });
    seenPlans.add(key);
    if (!validQuestions.has(key)) diagnostics.push({ code: "noncandidate_question", planKey: key, message: `Question ${key} is outside the declared question space.` });
    if (new Set(plan.treatments).size !== plan.treatments.length) diagnostics.push({ code: "duplicate_treatment", planKey: key, message: `Question ${key} repeats a treatment node.` });
    if (plan.treatments.includes(plan.outcome)) diagnostics.push({ code: "endpoint_overlap", nodeId: plan.outcome, planKey: key, message: `Outcome ${plan.outcome} cannot also be its own treatment.` });
    for (const id of [...plan.treatments, plan.outcome]) {
      if (!ids.has(id)) diagnostics.push({ code: "missing_node", nodeId: id, planKey: key, message: `Question ${key} references missing node ${id}.` });
    }
    for (const covariate of viewCovariates(plan.view)) {
      const node = graph.nodes.find((candidate) => candidate.id === covariate.nodeId);
      if (!node) diagnostics.push({ code: "missing_node", nodeId: covariate.nodeId, planKey: key, message: `Analysis control ${covariate.nodeId} does not exist.` });
      else if (node.roles.latent) diagnostics.push({ code: "latent_control", nodeId: node.id, planKey: key, message: `Latent node ${node.id} cannot be used as an empirical control.` });
      if (plan.treatments.includes(covariate.nodeId) || covariate.nodeId === plan.outcome) diagnostics.push({ code: "endpoint_overlap", nodeId: covariate.nodeId, planKey: key, message: `Endpoint ${covariate.nodeId} cannot control its own analysis.` });
      if (covariate.encoding.kind === "bins" && !validCutpoints(covariate.encoding.cutpoints)) diagnostics.push({ code: "invalid_bins", nodeId: covariate.nodeId, planKey: key, message: `Bin cutpoints for ${covariate.nodeId} must be finite and strictly increasing.` });
    }
    if (plan.view.kind === "instrumental") {
      const instrument = plan.view.instrument;
      const node = graph.nodes.find((candidate) => candidate.id === instrument);
      if (!node) diagnostics.push({ code: "missing_node", nodeId: instrument, planKey: key, message: `Instrument ${instrument} does not exist.` });
      else if (node.roles.latent) diagnostics.push({ code: "latent_control", nodeId: node.id, planKey: key, message: `Latent node ${node.id} cannot be an empirical instrument.` });
      if (plan.treatments.includes(instrument) || instrument === plan.outcome) diagnostics.push({ code: "endpoint_overlap", nodeId: instrument, planKey: key, message: `Instrument ${instrument} must be distinct from treatment and outcome.` });
    }
  }
  return diagnostics;
}

export function analysisViewCovariateIds(view: AnalysisView): string[] {
  return viewCovariates(view).map((item) => item.nodeId);
}

/**
 * Compatibility projection for graph-era consumers. Canonical authoring state lives in AnalysisIntent;
 * this is the only place where it is mirrored into legacy node flags.
 */
export function projectAnalysisIntentToGraph(
  graph: GraphModel,
  intent: AnalysisIntent,
  question: AnalysisQuestion,
  selectedNodeIds: readonly string[] = []
): GraphModel {
  const plan = analysisPlanForQuestion(intent, question, graph);
  const covariates = new Map(viewCovariates(plan.view).map((item) => [item.nodeId, item]));
  const controls = new Set(covariates.keys());
  const selected = new Set(selectedNodeIds);
  const exposures = new Set(question.treatments);
  const outcomes = new Set([question.outcome]);
  const instrument = plan.view.kind === "instrumental" ? plan.view.instrument : null;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const covariate = covariates.get(node.id);
      return {
        ...node,
        roles: {
          ...node.roles,
          exposure: exposures.has(node.id),
          outcome: outcomes.has(node.id),
          adjusted: controls.has(node.id),
          selected: selected.has(node.id),
          instrument: instrument === node.id
        },
        variable: covariate ? {
          ...node.variable,
          adjustment: {
            ...node.variable.adjustment,
            method: covariate.encoding.kind === "bins" ? "bins" as const : "none" as const,
            cutpoints: covariate.encoding.kind === "bins" ? [...covariate.encoding.cutpoints] : [],
            standardize: plan.view.kind === "adjusted"
          }
        } : node.variable
      };
    })
  };
}

/** V3 authoring graphs persist structure/observability only; analysis decoration is projected on read. */
export function stripLegacyAnalysisRoles(graph: GraphModel): GraphModel {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      roles: {
        ...node.roles,
        exposure: false,
        outcome: false,
        adjusted: false,
        selected: false,
        instrument: false
      }
    }))
  };
}

/** Lossy DAG-text projection: endpoint pools are representable, pair plans are not. */
export function projectQuestionSpaceToGraph(graph: GraphModel, intent: AnalysisIntent): GraphModel {
  const exposures = new Set(intent.questionSpace.exposureCandidates);
  const outcomes = new Set(intent.questionSpace.outcomeCandidates);
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      roles: {
        ...node.roles,
        exposure: exposures.has(node.id),
        outcome: outcomes.has(node.id)
      }
    }))
  };
}

function normalizePlan(raw: unknown, graph: GraphModel): AnalysisPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Partial<AnalysisPlan>;
  const ids = new Set(graph.nodes.map((node) => node.id));
  const treatments = normalizeIds(input.treatments, ids);
  if (treatments.length === 0 || typeof input.outcome !== "string" || !ids.has(input.outcome)) return null;
  const question = { treatments, outcome: input.outcome };
  const view = normalizeView(input.view, graph, question);
  if (!view) return null;
  const legacyEstimator = input.view && typeof input.view === "object" && input.view.kind === "adjusted"
    ? (input.view as { estimator?: unknown }).estimator
    : undefined;
  const covariates = viewCovariates(view);
  return {
    ...question,
    quantity: normalizeEstimandQuery(input.quantity),
    sampleSource: input.sampleSource === "live" ? "live" : input.sampleSource === "recorded" ? "recorded" : undefined,
    studyRows: Number.isInteger(input.studyRows) && input.studyRows! > 0 ? input.studyRows : undefined,
    modelSource: input.modelSource === "canvas" ? "canvas" : "legacy",
    ipwNormalization: input.ipwNormalization === "horvitz_thompson" ? "horvitz_thompson" : "hajek",
    outcomeModelSpec: reconcileAnalysisOutcomeModel(input.outcomeModelSpec ?? legacyEstimator, graph, question, covariates),
    propensityPseudocount: typeof input.propensityPseudocount === "number" && Number.isFinite(input.propensityPseudocount) && input.propensityPseudocount >= 0
      ? input.propensityPseudocount : 0,
    view
  };
}

function normalizeView(raw: unknown, graph: GraphModel, question: AnalysisQuestion): AnalysisView | null {
  if (!raw || typeof raw !== "object") return { kind: "crude" };
  const input = raw as Partial<AnalysisView> & Record<string, unknown>;
  if (input.kind === "crude") return { kind: "crude" };
  if (input.kind === "instrumental" && typeof input.instrument === "string") return { kind: "instrumental", instrument: input.instrument };
  if (input.kind === "stratified") return { kind: "stratified", by: normalizeCovariates(input.by, graph, question) };
  if (input.kind === "adjusted") {
    const covariates = normalizeCovariates(input.covariates, graph, question);
    return { kind: "adjusted", covariates };
  }
  return null;
}

function normalizeCovariates(raw: unknown, graph: GraphModel, question: AnalysisQuestion): AnalysisCovariateSpec[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set(graph.nodes.filter((node) => !node.roles.latent).map((node) => node.id));
  const blocked = new Set([...question.treatments, question.outcome]);
  const result = new Map<string, AnalysisCovariateSpec>();
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Partial<AnalysisCovariateSpec>;
    if (typeof item.nodeId !== "string" || !ids.has(item.nodeId) || blocked.has(item.nodeId)) continue;
    const encoding = item.encoding && typeof item.encoding === "object" && item.encoding.kind === "bins"
      ? { kind: "bins" as const, cutpoints: validCutpoints(item.encoding.cutpoints) ? [...item.encoding.cutpoints] : [] }
      : { kind: "native" as const };
    result.set(item.nodeId, { nodeId: item.nodeId, encoding });
  }
  return [...result.values()];
}

function viewCovariates(view: AnalysisView): AnalysisCovariateSpec[] {
  if (view.kind === "stratified") return view.by;
  if (view.kind === "adjusted") return view.covariates;
  return [];
}

function renameViewNode(view: AnalysisView, oldId: string, newId: string): AnalysisView {
  const renameCovariate = (item: AnalysisCovariateSpec): AnalysisCovariateSpec => ({
    ...item,
    nodeId: item.nodeId === oldId ? newId : item.nodeId
  });
  if (view.kind === "stratified") return { ...view, by: view.by.map(renameCovariate) };
  if (view.kind === "adjusted") return {
    ...view,
    covariates: view.covariates.map(renameCovariate)
  };
  if (view.kind === "instrumental") return { ...view, instrument: view.instrument === oldId ? newId : view.instrument };
  return view;
}

function normalizeIds(raw: unknown, allowed: ReadonlySet<string>): string[] {
  return unique(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && allowed.has(id)) : []);
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function validCutpoints(raw: unknown): raw is number[] {
  return Array.isArray(raw) && raw.every((value) => typeof value === "number" && Number.isFinite(value)) && raw.every((value, index) => index === 0 || value > raw[index - 1]!);
}

function clonePlan(plan: AnalysisPlan): AnalysisPlan {
  return structuredClone(plan);
}

export function createDefaultAnalysisPlan(graph: GraphModel, question: AnalysisQuestion, view: AnalysisView = { kind: "crude" }): AnalysisPlan {
  const covariates = viewCovariates(view);
  return {
    ...question,
    treatments: [...question.treatments],
    modelSource: "canvas",
    propensityPseudocount: 0,
    outcomeModelSpec: createDefaultOutcomeModelSpec(graph, {
      exposure: question.treatments[0]!,
      outcome: question.outcome,
      treatments: question.treatments,
      covariates: covariates.map((item) => item.nodeId)
    }),
    view
  };
}

export function reconcileAnalysisOutcomeModel(raw: unknown, graph: GraphModel, question: AnalysisQuestion, covariates: AnalysisCovariateSpec[]): OutcomeModelSpec {
  const defaults = createDefaultAnalysisPlan(graph, question, { kind: "adjusted", covariates }).outcomeModelSpec;
  if (!raw || typeof raw !== "object") return defaults;
  const input = raw as {
    outcomeModelSpec?: unknown;
    covariateBasis?: unknown;
    outcomeModel?: unknown;
  };
  const outcomeNode = graph.nodes.find((node) => node.id === question.outcome);
  const allowedResponses = compatibleOutcomeResponses(outcomeNode ? normalizeVariableModel(outcomeNode.variable).valueType : "continuous");
  if (isOutcomeModelSpec(input.outcomeModelSpec)) {
    return reconcileOutcomeModelSpec(input.outcomeModelSpec, defaults, allowedResponses);
  }
  if (isOutcomeModelSpec(raw)) {
    return reconcileOutcomeModelSpec(raw, defaults, allowedResponses);
  }
  const covariateBasis: CovariateBasis = input.covariateBasis === "quadratic" || input.covariateBasis === "cubic" ? input.covariateBasis : "linear";
  const outcomeModel = typeof input.outcomeModel === "string" ? input.outcomeModel as OutcomeLearnerId : "ols";
  const legacy = legacyOutcomeModelSpec({
    outcomeModel,
    covariateBasis,
    binaryOutcome: outcomeNode ? normalizeVariableModel(outcomeNode.variable).valueType === "binary" : false,
    treatments: question.treatments,
    covariates: covariates.map((item) => item.nodeId),
    outcome: question.outcome
  });
  return reconcileOutcomeModelSpec({
      ...legacy,
      terms: defaults.terms.map((term) => {
        const legacyTerm = legacy.terms.find((candidate) => candidate.predictor.id === term.predictor.id);
        return term.role === "adjustment" && legacyTerm ? { ...term, basis: legacyTerm.basis } : term;
      })
    }, defaults, allowedResponses);
}

function isOutcomeModelSpec(value: unknown): value is OutcomeModelSpec {
  if (!value || typeof value !== "object") return false;
  const spec = value as Partial<OutcomeModelSpec>;
  return spec.version === 1 && spec.engine === "parametric" && Array.isArray(spec.terms) && Array.isArray(spec.modifiers)
    && typeof spec.exposure?.id === "string" && typeof spec.outcome?.id === "string";
}

function renameRef(ref: ModelVariableRef, oldId: string, newId: string): ModelVariableRef {
  return ref.kind === "node" && ref.id === oldId ? { ...ref, id: newId } : ref;
}

function renameOutcomeModelNode(spec: OutcomeModelSpec, oldId: string, newId: string): OutcomeModelSpec {
  return {
    ...spec,
    exposure: renameRef(spec.exposure, oldId, newId),
    outcome: renameRef(spec.outcome, oldId, newId),
    terms: spec.terms.map((term) => ({
      ...term,
      predictor: renameRef(term.predictor, oldId, newId),
      target: renameRef(term.target, oldId, newId)
    })),
    modifiers: spec.modifiers.map((modifier) => ({
      ...modifier,
      modifier: renameRef(modifier.modifier, oldId, newId),
      modifies: {
        predictor: renameRef(modifier.modifies.predictor, oldId, newId),
        target: renameRef(modifier.modifies.target, oldId, newId)
      }
    }))
  };
}
