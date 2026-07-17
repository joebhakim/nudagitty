import type { GraphModel } from "./types";
import type { CovariateBasis } from "./longitudinal/types";
import type { OutcomeLearnerId } from "./longitudinal/estimation/learners";

export interface AnalysisQuestion {
  treatments: string[];
  outcome: string;
}

export interface AnalysisQuestionSpace {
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

export interface AnalysisEstimatorSpec {
  covariateBasis: CovariateBasis;
  outcomeModel: OutcomeLearnerId;
}

export type AnalysisView =
  | { kind: "crude" }
  | { kind: "stratified"; by: AnalysisCovariateSpec[] }
  | { kind: "adjusted"; covariates: AnalysisCovariateSpec[]; estimator: AnalysisEstimatorSpec }
  | { kind: "instrumental"; instrument: string };

export interface AnalysisPlan extends AnalysisQuestion {
  view: AnalysisView;
}

export interface AnalysisIntent {
  questionSpace: AnalysisQuestionSpace;
  /** Sparse overrides. A question without a stored plan uses the crude view. */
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

const DEFAULT_ESTIMATOR: AnalysisEstimatorSpec = {
  covariateBasis: "linear",
  outcomeModel: "ols"
};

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

export function defaultAnalysisQuestion(intent: AnalysisIntent, graph: GraphModel): AnalysisQuestion | null {
  return analysisQuestions(intent)[0]
    ?? fallbackQuestion(graph);
}

export function analysisPlanForQuestion(intent: AnalysisIntent, question: AnalysisQuestion): AnalysisPlan {
  const key = analysisQuestionKey(question);
  return intent.plans.find((plan) => analysisQuestionKey(plan) === key)
    ?? { ...question, treatments: [...question.treatments], view: { kind: "crude" } };
}

export function withAnalysisPlan(intent: AnalysisIntent, plan: AnalysisPlan): AnalysisIntent {
  const key = analysisQuestionKey(plan);
  const plans = intent.plans.filter((candidate) => analysisQuestionKey(candidate) !== key);
  if (plan.view.kind !== "crude") plans.push(clonePlan(plan));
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
      treatments: plan.treatments.map(rename),
      outcome: rename(plan.outcome),
      view: renameViewNode(plan.view, oldId, newId)
    }))
  };
}

export function analysisIntentFromLegacyGraph(graph: GraphModel): AnalysisIntent {
  const questionSpace: AnalysisQuestionSpace = {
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
        ? { kind: "adjusted", covariates: controls, estimator: { ...DEFAULT_ESTIMATOR } }
        : { kind: "stratified", by: controls }
      : instrument && !question.treatments.includes(instrument.id) && instrument.id !== question.outcome
        ? { kind: "instrumental", instrument: instrument.id }
        : { kind: "crude" };
    if (view.kind !== "crude") intent.plans.push({ ...question, treatments: [...question.treatments], view });
  }
  return intent;
}

export function normalizeAnalysisIntent(raw: unknown, graph: GraphModel): AnalysisIntent {
  if (!raw || typeof raw !== "object") return analysisIntentFromLegacyGraph(graph);
  const input = raw as Partial<AnalysisIntent>;
  const ids = new Set(graph.nodes.map((node) => node.id));
  const observedIds = new Set(graph.nodes.filter((node) => !node.roles.latent).map((node) => node.id));
  const questionSpace: AnalysisQuestionSpace = {
    exposureCandidates: normalizeIds(input.questionSpace?.exposureCandidates, observedIds),
    outcomeCandidates: normalizeIds(input.questionSpace?.outcomeCandidates, observedIds)
  };
  const validQuestions = new Set(analysisQuestions({ questionSpace, plans: [] }).map(analysisQuestionKey));
  const plans = Array.isArray(input.plans)
    ? input.plans.flatMap((candidate) => {
      const plan = normalizePlan(candidate, graph);
      return plan && validQuestions.has(analysisQuestionKey(plan)) && plan.view.kind !== "crude" ? [plan] : [];
    })
    : [];
  const deduplicated = new Map(plans.map((plan) => [analysisQuestionKey(plan), plan]));
  return { questionSpace, plans: [...deduplicated.values()] };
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
  const plan = analysisPlanForQuestion(intent, question);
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
  return view ? { ...question, view } : null;
}

function normalizeView(raw: unknown, graph: GraphModel, question: AnalysisQuestion): AnalysisView | null {
  if (!raw || typeof raw !== "object") return { kind: "crude" };
  const input = raw as Partial<AnalysisView> & Record<string, unknown>;
  if (input.kind === "crude") return { kind: "crude" };
  if (input.kind === "instrumental" && typeof input.instrument === "string") return { kind: "instrumental", instrument: input.instrument };
  if (input.kind === "stratified") return { kind: "stratified", by: normalizeCovariates(input.by, graph, question) };
  if (input.kind === "adjusted") {
    const estimatorInput = input.estimator && typeof input.estimator === "object" ? input.estimator as Partial<AnalysisEstimatorSpec> : {};
    const covariateBasis = estimatorInput.covariateBasis === "quadratic" || estimatorInput.covariateBasis === "cubic" ? estimatorInput.covariateBasis : "linear";
    const outcomeModel = typeof estimatorInput.outcomeModel === "string" ? estimatorInput.outcomeModel as OutcomeLearnerId : "ols";
    return { kind: "adjusted", covariates: normalizeCovariates(input.covariates, graph, question), estimator: { covariateBasis, outcomeModel } };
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
  if (view.kind === "adjusted") return { ...view, covariates: view.covariates.map(renameCovariate) };
  if (view.kind === "instrumental") return { ...view, instrument: view.instrument === oldId ? newId : view.instrument };
  return view;
}

function fallbackQuestion(graph: GraphModel): AnalysisQuestion | null {
  const ids = graph.nodes.map((node) => node.id);
  if (ids.length < 2 || !ids[0] || !ids[1]) return null;
  return { treatments: [ids[0]], outcome: ids[1] };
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
