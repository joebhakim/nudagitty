import { normalizeVariableModel } from "../graph/index";
import type { OutcomeLearnerId } from "../longitudinal/estimation/learners";
import type { CovariateBasis, LongitudinalCohort } from "../longitudinal/types";
import { quantileSorted } from "../stats/index";
import { dot, solveNormalEquations } from "../stats/linalg";
import { sigmoid } from "../stats/links";
import { weightedMean } from "../stats/moments";
import type { GraphModel, VariableValueType } from "../graph/types";

export type ModelVariableRef = { kind: "node"; id: string } | { kind: "group"; id: string };

export type OutcomeBasisSpec =
  | { kind: "categorical" }
  | { kind: "linear" }
  | { kind: "quadratic" }
  /** Decoder-only legacy basis; new editors use splines instead. */
  | { kind: "cubic" }
  | {
      kind: "restricted_cubic_spline";
      degreesOfFreedom: number;
      knots: { kind: "quantiles"; probabilities: number[] };
    };

export type OutcomeResponseSpec =
  | { family: "unsupported"; reason: string }
  | { family: "gaussian"; link: "identity" }
  | { family: "bernoulli"; link: "logit" }
  | { family: "poisson"; link: "log" }
  | { family: "gamma"; link: "log" }
  | { family: "two_part"; gateLink: "logit"; amountLink: "identity" | "log" };

export interface OutcomeTermSpec {
  predictor: ModelVariableRef;
  target: ModelVariableRef;
  role: "exposure" | "adjustment";
  basis: OutcomeBasisSpec;
}

export interface OutcomeModifierSpec {
  modifier: ModelVariableRef;
  modifies: { predictor: ModelVariableRef; target: ModelVariableRef };
  basis: OutcomeBasisSpec;
}

export interface OutcomeModelSpec {
  version: 1;
  exposure: ModelVariableRef;
  outcome: ModelVariableRef;
  response: OutcomeResponseSpec;
  terms: OutcomeTermSpec[];
  modifiers: OutcomeModifierSpec[];
  engine: "parametric";
}

export type OutcomeResponseId = "unsupported" | "gaussian_identity" | "bernoulli_logit" | "poisson_log" | "gamma_log" | "two_part_identity" | "two_part_log";

export interface ResolvedOutcomeTerm {
  predictor: string;
  target: string;
  role: OutcomeTermSpec["role"];
  basis: OutcomeBasisSpec;
  columns: string[];
  mean: number;
  sd: number;
  levels: number[];
  knots: number[];
}

export interface OutcomeModelDiagnostic {
  kind: "info" | "warning" | "refusal";
  message: string;
}

export interface FittedOutcomeModel {
  spec: OutcomeModelSpec;
  predict: (row: Record<string, number>, assignment: Map<string, number> | null) => number;
  diagnostics: OutcomeModelDiagnostic[];
  resolvedTerms: ResolvedOutcomeTerm[];
}

export type OutcomeModelFitResult =
  | { ok: true; model: FittedOutcomeModel }
  | { ok: false; reason: string; diagnostics: OutcomeModelDiagnostic[] };

export const DEFAULT_SPLINE_PROBABILITIES = [0.05, 0.275, 0.5, 0.725, 0.95] as const;

export function nodeModelRef(id: string): ModelVariableRef {
  return { kind: "node", id };
}

export function responseSpecId(response: OutcomeResponseSpec): OutcomeResponseId {
  if (response.family === "unsupported") return "unsupported";
  if (response.family === "gaussian") return "gaussian_identity";
  if (response.family === "bernoulli") return "bernoulli_logit";
  if (response.family === "poisson") return "poisson_log";
  if (response.family === "gamma") return "gamma_log";
  return response.amountLink === "identity" ? "two_part_identity" : "two_part_log";
}

export function responseSpecFromId(id: OutcomeResponseId): OutcomeResponseSpec {
  if (id === "unsupported") return { family: "unsupported", reason: "No support-respecting fitted response model is implemented for this declared outcome support." };
  if (id === "bernoulli_logit") return { family: "bernoulli", link: "logit" };
  if (id === "poisson_log") return { family: "poisson", link: "log" };
  if (id === "gamma_log") return { family: "gamma", link: "log" };
  if (id === "two_part_identity") return { family: "two_part", gateLink: "logit", amountLink: "identity" };
  if (id === "two_part_log") return { family: "two_part", gateLink: "logit", amountLink: "log" };
  return { family: "gaussian", link: "identity" };
}

export function responseLabel(response: OutcomeResponseSpec): string {
  if (response.family === "unsupported") return "No support-respecting fitted response";
  if (response.family === "gaussian") return "Gaussian mean · identity";
  if (response.family === "bernoulli") return "Bernoulli risk · logit";
  if (response.family === "poisson") return "PPML mean · log";
  if (response.family === "gamma") return "Gamma mean · log";
  return `Two-part · ${response.amountLink} amount`;
}

export function basisLabel(basis: OutcomeBasisSpec): string {
  if (basis.kind === "restricted_cubic_spline") return `spline (${basis.degreesOfFreedom} df)`;
  return basis.kind;
}

export function compatibleOutcomeResponses(valueType: VariableValueType): OutcomeResponseId[] {
  if (valueType === "categorical" || valueType === "ordinal") return ["unsupported"];
  if (valueType === "binary") return ["bernoulli_logit"];
  if (valueType === "count") return ["poisson_log", "gaussian_identity"];
  if (valueType === "positive") return ["gamma_log", "gaussian_identity"];
  if (valueType === "semicontinuous") return ["two_part_identity", "two_part_log", "gaussian_identity", "poisson_log"];
  if (valueType === "proportion") return ["unsupported", "gaussian_identity"];
  return ["gaussian_identity"];
}

function defaultResponse(valueType: VariableValueType): OutcomeResponseSpec {
  return responseSpecFromId(compatibleOutcomeResponses(valueType)[0]!);
}

function defaultBasis(graph: GraphModel, id: string): OutcomeBasisSpec {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  const valueType = node ? normalizeVariableModel(node.variable).valueType : "continuous";
  return valueType === "binary" || valueType === "categorical"
    ? { kind: "categorical" }
    : { kind: "linear" };
}

export function createDefaultOutcomeModelSpec(
  graph: GraphModel,
  options: { exposure: string; outcome: string; covariates: string[]; treatments?: string[] }
): OutcomeModelSpec {
  const outcomeNode = graph.nodes.find((node) => node.id === options.outcome);
  const outcomeType = outcomeNode ? normalizeVariableModel(outcomeNode.variable).valueType : "continuous";
  const treatments = options.treatments?.length ? options.treatments : [options.exposure];
  const target = nodeModelRef(options.outcome);
  return normalizeOutcomeModelSpec({
    version: 1,
    exposure: nodeModelRef(options.exposure),
    outcome: target,
    response: defaultResponse(outcomeType),
    terms: [
      ...treatments.map((id): OutcomeTermSpec => ({ predictor: nodeModelRef(id), target, role: "exposure", basis: defaultBasis(graph, id) })),
      ...options.covariates.map((id): OutcomeTermSpec => ({ predictor: nodeModelRef(id), target, role: "adjustment", basis: defaultBasis(graph, id) }))
    ],
    modifiers: [],
    engine: "parametric"
  });
}

function refKey(ref: ModelVariableRef): string {
  return `${ref.kind}:${ref.id}`;
}

function termKey(term: Pick<OutcomeTermSpec, "predictor" | "target">): string {
  return `${refKey(term.predictor)}>${refKey(term.target)}`;
}

function basisDegree(basis: OutcomeBasisSpec): number {
  if (basis.kind === "quadratic") return 2;
  if (basis.kind === "cubic") return 3;
  if (basis.kind === "restricted_cubic_spline") return Math.max(2, Math.min(8, Math.round(basis.degreesOfFreedom)));
  return 1;
}

export function normalizeOutcomeBasis(basis: OutcomeBasisSpec): OutcomeBasisSpec {
  if (basis.kind !== "restricted_cubic_spline") return basis;
  const degreesOfFreedom = Math.max(2, Math.min(8, Math.round(basis.degreesOfFreedom || 4)));
  const supplied = basis.knots?.probabilities?.filter((value) => Number.isFinite(value) && value > 0 && value < 1) ?? [];
  const probabilities = supplied.length >= 3
    ? [...new Set(supplied)].sort((a, b) => a - b)
    : [...DEFAULT_SPLINE_PROBABILITIES];
  return { kind: "restricted_cubic_spline", degreesOfFreedom, knots: { kind: "quantiles", probabilities } };
}

export function normalizeOutcomeModelSpec(spec: OutcomeModelSpec): OutcomeModelSpec {
  const seen = new Set<string>();
  const terms = spec.terms
    .filter((term) => term.predictor.kind === "node" && term.target.kind === "node")
    .map((term) => ({ ...term, basis: normalizeOutcomeBasis(term.basis) }))
    .filter((term) => {
      const key = termKey(term);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => Number(left.role === "adjustment") - Number(right.role === "adjustment") || left.predictor.id.localeCompare(right.predictor.id));
  const termKeys = new Set(terms.map(termKey));
  const modifiers = spec.modifiers
    .map((modifier) => ({ ...modifier, basis: normalizeOutcomeBasis(modifier.basis) }))
    .filter((modifier) => termKeys.has(termKey(modifier.modifies)) && terms.some((term) => refKey(term.predictor) === refKey(modifier.modifier)))
    .sort((left, right) => left.modifier.id.localeCompare(right.modifier.id));
  return { ...spec, version: 1, terms, modifiers, engine: "parametric" };
}

export function reconcileOutcomeModelSpec(stored: OutcomeModelSpec | undefined, defaults: OutcomeModelSpec, allowedResponses: OutcomeResponseId[] = [responseSpecId(defaults.response)]): OutcomeModelSpec {
  if (!stored || refKey(stored.exposure) !== refKey(defaults.exposure) || refKey(stored.outcome) !== refKey(defaults.outcome)) return defaults;
  const storedTerms = new Map(stored.terms.map((term) => [termKey(term), term]));
  const terms = defaults.terms.map((term) => {
    const previous = storedTerms.get(termKey(term));
    return previous ? { ...term, basis: previous.basis } : term;
  });
  const response = allowedResponses.includes(responseSpecId(stored.response)) ? stored.response : defaults.response;
  const termKeys = new Set(terms.map(termKey));
  const modifiers = stored.modifiers.filter((modifier) => termKeys.has(termKey(modifier.modifies)) && terms.some((term) => refKey(term.predictor) === refKey(modifier.modifier)));
  return normalizeOutcomeModelSpec({ ...defaults, response, terms, modifiers });
}

export function legacyOutcomeModelSpec(options: {
  outcomeModel?: OutcomeLearnerId;
  covariateBasis?: CovariateBasis;
  binaryOutcome: boolean;
  treatments: string[];
  covariates: string[];
  outcome: string;
}): OutcomeModelSpec {
  const id = options.outcomeModel ?? "ols";
  const response: OutcomeResponseSpec = id === "two_part"
    ? { family: "two_part", gateLink: "logit", amountLink: "log" }
    : id === "two_part_identity" || id === "two_part_identity_interactions"
      ? { family: "two_part", gateLink: "logit", amountLink: "identity" }
      : id === "ppml"
        ? { family: "poisson", link: "log" }
        : id === "gamma_log"
          ? { family: "gamma", link: "log" }
          : options.binaryOutcome
            ? { family: "bernoulli", link: "logit" }
            : { family: "gaussian", link: "identity" };
  const basis: OutcomeBasisSpec = options.covariateBasis === "quadratic"
    ? { kind: "quadratic" }
    : options.covariateBasis === "cubic"
      ? { kind: "cubic" }
      : { kind: "linear" };
  const target = nodeModelRef(options.outcome);
  const terms: OutcomeTermSpec[] = [
    ...options.treatments.map((treatment) => ({ predictor: nodeModelRef(treatment), target, role: "exposure" as const, basis: { kind: "categorical" } as const })),
    ...options.covariates.map((covariate) => ({ predictor: nodeModelRef(covariate), target, role: "adjustment" as const, basis }))
  ];
  const interactions = id === "ols_interactions" || id === "two_part_identity_interactions";
  const modifiers: OutcomeModifierSpec[] = interactions
    ? options.treatments.flatMap((treatment) => options.covariates.map((covariate) => ({
        modifier: nodeModelRef(covariate),
        modifies: { predictor: nodeModelRef(treatment), target },
        basis
      })))
    : [];
  return normalizeOutcomeModelSpec({ version: 1, exposure: nodeModelRef(options.treatments[0] ?? "X"), outcome: target, response, terms, modifiers, engine: "parametric" });
}

interface CompiledDesign {
  resolvedTerms: ResolvedOutcomeTerm[];
  row: (row: Record<string, number>, assignment: Map<string, number> | null) => number[];
  columns: string[];
}

function termValues(cohort: LongitudinalCohort, id: string): number[] {
  return cohort.rows.map((row) => row[id]).filter((value): value is number => value !== undefined && Number.isFinite(value));
}

function resolveTerm(cohort: LongitudinalCohort, term: OutcomeTermSpec): ResolvedOutcomeTerm | null {
  if (term.predictor.kind !== "node" || term.target.kind !== "node") return null;
  const values = termValues(cohort, term.predictor.id);
  if (values.length === 0) return null;
  const mean = weightedMean(values, values.map(() => 1), { missingWeight: 1, missingValue: NaN, denominatorFloor: 1e-12 });
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length - 1);
  const sd = Math.sqrt(Math.max(1e-9, variance));
  const basis = normalizeOutcomeBasis(term.basis);
  let levels: number[] = [];
  let knots: number[] = [];
  let columns: string[];
  if (basis.kind === "categorical") {
    levels = [...new Set(values)].sort((a, b) => a - b);
    if (levels.every((value) => value === 0 || value === 1)) levels = [0, 1];
    columns = levels.slice(1).map((level) => `${term.predictor.id}=${level}`);
    if (columns.length === 0) columns = [term.predictor.id];
  } else if (basis.kind === "restricted_cubic_spline") {
    const sorted = values.map((value) => (value - mean) / sd).sort((a, b) => a - b);
    knots = basis.knots.probabilities.map((probability) => quantileSorted(sorted, probability));
    knots = [...new Set(knots)].sort((a, b) => a - b);
    const df = Math.max(1, Math.min(basis.degreesOfFreedom, Math.max(1, knots.length - 1)));
    columns = Array.from({ length: df }, (_, index) => index === 0 ? term.predictor.id : `rcs${index + 1}(${term.predictor.id})`);
  } else {
    columns = Array.from({ length: basisDegree(basis) }, (_, index) => index === 0 ? term.predictor.id : `${term.predictor.id}^${index + 1}`);
  }
  return { predictor: term.predictor.id, target: term.target.id, role: term.role, basis, columns, mean, sd, levels, knots };
}

function positiveCube(value: number): number {
  return value > 0 ? value ** 3 : 0;
}

function restrictedCubicValues(z: number, knots: number[], count: number): number[] {
  const output = [z];
  if (count <= 1 || knots.length < 3) return output.slice(0, count);
  const penultimate = knots[knots.length - 2]!;
  const last = knots[knots.length - 1]!;
  const denominator = Math.max(1e-9, last - penultimate);
  for (let index = 0; index < Math.min(count - 1, knots.length - 2); index += 1) {
    const knot = knots[index]!;
    const value = positiveCube(z - knot)
      - positiveCube(z - penultimate) * ((last - knot) / denominator)
      + positiveCube(z - last) * ((penultimate - knot) / denominator);
    output.push(value / Math.max(1, (last - knots[0]!) ** 2));
  }
  while (output.length < count) output.push(0);
  return output;
}

function evaluateResolvedTerm(term: ResolvedOutcomeTerm, raw: number | undefined): number[] {
  const value = raw !== undefined && Number.isFinite(raw) ? raw : term.mean;
  if (term.basis.kind === "categorical") {
    if (term.levels.length <= 1) return [value];
    return term.levels.slice(1).map((level) => value === level ? 1 : 0);
  }
  const z = (value - term.mean) / term.sd;
  if (term.basis.kind === "restricted_cubic_spline") return restrictedCubicValues(z, term.knots, term.columns.length);
  const output: number[] = [];
  let power = 1;
  for (let degree = 1; degree <= term.columns.length; degree += 1) {
    power *= z;
    output.push(power);
  }
  return output;
}

function compileDesign(cohort: LongitudinalCohort, spec: OutcomeModelSpec): CompiledDesign | null {
  const normalized = normalizeOutcomeModelSpec(spec);
  const resolvedTerms = normalized.terms.map((term) => resolveTerm(cohort, term));
  if (resolvedTerms.some((term) => term === null)) return null;
  const resolved = resolvedTerms as ResolvedOutcomeTerm[];
  const byPredictor = new Map(resolved.map((term) => [term.predictor, term]));
  const compiledModifiers = normalized.modifiers.flatMap((modifier) => {
    if (modifier.modifier.kind !== "node" || modifier.modifies.predictor.kind !== "node") return [];
    const left = byPredictor.get(modifier.modifies.predictor.id);
    const mainModifier = byPredictor.get(modifier.modifier.id);
    if (!left || !mainModifier) return [];
    const right = resolveTerm(cohort, {
      predictor: modifier.modifier,
      target: modifier.modifies.target,
      role: mainModifier.role,
      basis: modifier.basis
    });
    return right ? [{ left, right }] : [];
  });
  const columns = ["intercept", ...resolved.flatMap((term) => term.columns)];
  for (const modifier of compiledModifiers) {
    for (const left of modifier.left.columns) for (const right of modifier.right.columns) columns.push(`${left}:${right}`);
  }
  const designRow = (row: Record<string, number>, assignment: Map<string, number> | null): number[] => {
    const values = new Map<string, number[]>();
    for (const term of resolved) {
      const raw = assignment?.has(term.predictor) ? assignment.get(term.predictor) : row[term.predictor];
      values.set(term.predictor, evaluateResolvedTerm(term, raw));
    }
    const output = [1, ...resolved.flatMap((term) => values.get(term.predictor) ?? [])];
    for (const modifier of compiledModifiers) {
      const leftRaw = assignment?.has(modifier.left.predictor) ? assignment.get(modifier.left.predictor) : row[modifier.left.predictor];
      const rightRaw = assignment?.has(modifier.right.predictor) ? assignment.get(modifier.right.predictor) : row[modifier.right.predictor];
      const left = evaluateResolvedTerm(modifier.left, leftRaw);
      const right = evaluateResolvedTerm(modifier.right, rightRaw);
      for (const a of left) for (const b of right) output.push(a * b);
    }
    return output;
  };
  return { resolvedTerms: resolved, row: designRow, columns };
}

function irls(
  design: number[][],
  response: number[],
  baseWeights: number[],
  family: "bernoulli" | "poisson" | "gamma"
): number[] | null {
  const params = design[0]?.length ?? 0;
  if (params === 0) return null;
  const mean = Math.max(1e-9, response.reduce((sum, value) => sum + value, 0) / Math.max(1, response.length));
  let beta = new Array<number>(params).fill(0);
  if (family !== "bernoulli") beta[0] = Math.log(mean);
  for (let iteration = 0; iteration < 50; iteration += 1) {
    const working: number[] = [];
    const weights: number[] = [];
    for (let index = 0; index < design.length; index += 1) {
      const eta = Math.max(-30, Math.min(30, dot(design[index]!, beta)));
      if (family === "bernoulli") {
        const mu = sigmoid(eta);
        const variance = Math.max(1e-4, mu * (1 - mu));
        working.push(eta + (response[index]! - mu) / variance);
        weights.push(variance * (baseWeights[index] ?? 1));
      } else {
        const mu = Math.max(1e-8 * mean, Math.exp(eta));
        working.push(eta + (response[index]! - mu) / mu);
        weights.push((family === "poisson" ? mu : 1) * (baseWeights[index] ?? 1));
      }
    }
    const next = solveNormalEquations(design, working, weights, { ridge: 1e-6 });
    if (!next || !next.every(Number.isFinite)) return null;
    const delta = next.reduce((sum, value, index) => sum + Math.abs(value - beta[index]!), 0);
    beta = next;
    if (delta < 1e-9) break;
  }
  return beta;
}

function refusal(spec: OutcomeModelSpec, reason: string): OutcomeModelFitResult {
  return { ok: false, reason, diagnostics: [{ kind: "refusal", message: reason }, { kind: "info", message: `Requested model: ${describeOutcomeModel(spec)}.` }] };
}

export function describeOutcomeModel(spec: OutcomeModelSpec): string {
  const shapes = spec.terms.map((term) => `${term.predictor.id} ${basisLabel(term.basis)}`).join(", ");
  return `${responseLabel(spec.response)}; ${shapes}${spec.modifiers.length > 0 ? `; ${spec.modifiers.length} modifier term${spec.modifiers.length === 1 ? "" : "s"}` : ""}`;
}

export function fitOutcomeModelSpec(cohort: LongitudinalCohort, rawSpec: OutcomeModelSpec): OutcomeModelFitResult {
  const spec = normalizeOutcomeModelSpec(rawSpec);
  if (spec.response.family === "unsupported") return refusal(spec, spec.response.reason);
  const compiled = compileDesign(cohort, spec);
  if (!compiled) return refusal(spec, "The model terms could not be compiled from the available columns.");
  const indices = cohort.rows.map((_, index) => index).filter((index) => Number.isFinite(cohort.rows[index]![spec.outcome.id] ?? Number.NaN));
  const design = indices.map((index) => compiled.row(cohort.rows[index]!, null));
  const response = indices.map((index) => cohort.rows[index]![spec.outcome.id]!);
  const weights = indices.map((index) => cohort.weights[index] ?? 1);
  const params = compiled.columns.length;
  if (indices.length < params + 2) return refusal(spec, `The model needs ${params} coefficients but only ${indices.length} complete outcomes are available.`);
  if (spec.response.family === "bernoulli" && response.some((value) => value < 0 || value > 1)) return refusal(spec, "Bernoulli/logit requires outcomes in [0,1].");
  if (spec.response.family === "poisson" && response.some((value) => value < 0)) return refusal(spec, "PPML requires a non-negative outcome.");
  if (spec.response.family === "gamma" && response.some((value) => value <= 0)) return refusal(spec, "Gamma GLM has no mass at zero and requires every outcome to be strictly positive.");
  if (spec.response.family === "two_part" && response.some((value) => value < 0)) return refusal(spec, "A two-part outcome model requires a non-negative outcome.");

  let predictLinear: ((row: Record<string, number>, assignment: Map<string, number> | null) => number) | null = null;
  if (spec.response.family === "gaussian") {
    const beta = solveNormalEquations(design, response, weights, { ridge: 0 });
    if (!beta) return refusal(spec, "The Gaussian outcome model has a singular or numerically rank-deficient design. Remove redundant predictors or terms.");
    if (!beta.every(Number.isFinite)) return refusal(spec, "The Gaussian outcome model could not produce finite coefficients.");
    predictLinear = (row, assignment) => dot(compiled.row(row, assignment), beta);
  } else if (spec.response.family === "bernoulli" || spec.response.family === "poisson" || spec.response.family === "gamma") {
    const beta = irls(design, response, weights, spec.response.family);
    if (beta) predictLinear = (row, assignment) => {
      const eta = Math.max(-30, Math.min(30, dot(compiled.row(row, assignment), beta)));
      return spec.response.family === "bernoulli" ? sigmoid(eta) : Math.exp(eta);
    };
  } else {
    const positiveIndices = indices.filter((index) => cohort.rows[index]![spec.outcome.id]! > 0);
    if (positiveIndices.length < params + 2) return refusal(spec, `The positive-amount margin needs ${params} coefficients but only ${positiveIndices.length} positive outcomes are available.`);
    const gateResponse = response.map((value) => value > 0 ? 1 : 0);
    const anyZero = gateResponse.some((value) => value === 0);
    const gate = anyZero ? irls(design, gateResponse, weights, "bernoulli") : null;
    if (anyZero && !gate) return refusal(spec, "The two-part gate could not be fit.");
    const positiveDesign = positiveIndices.map((index) => compiled.row(cohort.rows[index]!, null));
    const positiveWeights = positiveIndices.map((index) => cohort.weights[index] ?? 1);
    const positiveOutcome = positiveIndices.map((index) => cohort.rows[index]![spec.outcome.id]!);
    if (spec.response.amountLink === "identity") {
      const amount = solveNormalEquations(positiveDesign, positiveOutcome, positiveWeights, { ridge: 1e-6 });
      if (amount) predictLinear = (row, assignment) => {
        const x = compiled.row(row, assignment);
        const probability = gate ? sigmoid(dot(x, gate)) : 1;
        return probability * Math.max(0, dot(x, amount));
      };
    } else {
      const logged = positiveOutcome.map(Math.log);
      const amount = solveNormalEquations(positiveDesign, logged, positiveWeights, { ridge: 1e-6 });
      if (amount) {
        const residualSum = positiveDesign.reduce((sum, row, index) => sum + (logged[index]! - dot(row, amount)) ** 2, 0);
        const correction = residualSum / Math.max(1, positiveDesign.length - params) / 2;
        predictLinear = (row, assignment) => {
          const x = compiled.row(row, assignment);
          const probability = gate ? sigmoid(dot(x, gate)) : 1;
          return probability * Math.exp(Math.max(-30, Math.min(30, dot(x, amount) + correction)));
        };
      }
    }
  }
  if (!predictLinear) return refusal(spec, "The requested outcome model did not converge.");
  return {
    ok: true,
    model: {
      spec,
      predict: predictLinear,
      diagnostics: [{ kind: "info", message: describeOutcomeModel(spec) }],
      resolvedTerms: compiled.resolvedTerms
    }
  };
}
