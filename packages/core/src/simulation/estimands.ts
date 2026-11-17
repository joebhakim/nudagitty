import { distributionMoments } from "./factorDistributions";
import { coerceVariableValue } from "./response";
import type { ModelDocument } from "../model/types";
import type { EstimandQuery } from "../model/estimand";
import { modelParameterPoint, nodeValueChoice } from "../model/workingModel";
import { recordedGeneratorDocument } from "../model/modelFacets";
import { documentDatasetAssets } from "../data/assets";
import { documentObservedData } from "../data/observedData";
import { distributionExpressions, logProbability } from "../probabilistic/distributions";
import { evaluateExpression, expressionVariableIds } from "../probabilistic/expression";
import { resolveDgp } from "../resolution/resolveDgp";
import { bindExecutionScenario, prepareDgp } from "./prepare";
import { evaluatePreparedNode } from "./evaluator";
import { composeRootProviders, createEmpiricalValueProvider } from "./empiricalSources";
import { createScenarioValueProvider } from "./scenarioSources";
import { currentRowPlan, effectiveValueSources } from "./rowSources";
import { createSeededRandomSource } from "../stats/distributions";
import { drawCopulaBlockSample } from "../stats/copula/vine";
import { matchesSelectionConditions } from "./conditioning";
import { standardNormalPdf } from "./math";
import { affineExpression, equationLaw, factorLaw, lawCdf, lawMoments, lawPdf, lawQuantile, lawRange, quadrature } from "./queryLaws";
import type { QueryLaw, WeightedLaw } from "./queryLaws";

export interface EstimandResult {
  value: number | null;
  method: "Analytic" | "Numerical integration" | "Monte Carlo" | "Recorded rows" | "Unavailable";
  population: string;
  description: string;
  issue?: string;
  n?: number;
  /** Accuracy of numerical evaluation, never a confidence interval for estimated model parameters. */
  accuracy?: { kind: "MC SE" | "integration difference"; value: number };
  arms?: { treated: number; control: number };
  distribution?: { kind: "density" | "mass" | "histogram"; points: Array<{ x: number; y: number }> };
}

const effectKinds = new Set(["ate", "att", "conditional_effect", "quantile_contrast", "benefit"]);
const point = (value: number): QueryLaw => ({ kind: "point", value });
const unavailable = (issue: string, population = ""): EstimandResult => ({ value: null, method: "Unavailable", issue, population, description: "" });
const isEffect = (q: EstimandQuery) => effectKinds.has(q.kind);
const isInterventional = (q: EstimandQuery) => isEffect(q) || q.intervene || q.kind === "policy";

/** An explicit query of the current source configuration, never an implicit fit or dataset mutation. */
export function calculateEstimand(input: ModelDocument, treatment: string, outcome: string, q: EstimandQuery): EstimandResult {
  try {
    q = { ...q, policy: q.kind === "policy" ? q.policy : undefined };
    if (!input.graph.nodes.some(n => n.id === outcome)) return unavailable("Choose an outcome.");
    if (!Number.isInteger(q.integrationDraws) || q.integrationDraws < 100 || q.integrationDraws > 100000) return unavailable("Choose an integration budget from 100 to 100,000 draws.");
    const usedNumbers = [...(isInterventional(q) || q.kind === "crude" ? [q.treated] : []),
      ...(isEffect(q) || q.kind === "crude" || q.kind === "policy" ? [q.control] : []), ...(q.kind === "probability" ? [q.threshold] : [])];
    if (!usedNumbers.every(Number.isFinite)) return unavailable("Enter finite query values.");
    if (["quantile", "quantile_contrast"].includes(q.kind) && !(q.quantile > 0 && q.quantile < 1)) return unavailable("Quantile probability must be between 0 and 1, excluding the endpoints.");
    const treatmentNode = input.graph.nodes.find(n => n.id === treatment);
    if (isInterventional(q) && (!treatmentNode || (isEffect(q) || q.kind === "policy" ? [q.treated, q.control] : [q.treated]).some(value => coerceVariableValue(value, treatmentNode.variable) !== value)))
      return unavailable("Use intervention values in the treatment variable's declared domain.");
    if (q.kind === "benefit") return unavailable("Individual benefit needs explicit joint potential-outcome assumptions. Marginal intervention laws do not determine it.");
    if (q.kind === "conditional_effect" && !q.condition) return unavailable("Choose a conditioning variable and interval.");
    if (q.kind === "policy" && !q.policy) return unavailable("Specify the policy's pre-treatment variable and threshold.");
    if (q.condition && (!Number.isFinite(q.condition.lower) || !Number.isFinite(q.condition.upper) || q.condition.lower > q.condition.upper)) return unavailable("Enter an ordered, finite conditioning interval.");
    if (q.policy && !Number.isFinite(q.policy.threshold)) return unavailable("Enter a finite policy threshold.");
    if (q.source === "recorded") return recordedResult(input, treatment, outcome, q);
    const benchmark = q.source === "benchmark" ? recordedGeneratorDocument(input, outcome) : null;
    if (q.source === "benchmark" && !benchmark) return unavailable("The selected outcome table has no recorded DGP snapshot.");
    const document = scopeDocument(benchmark ?? input, [outcome, ...(isInterventional(q) || q.kind === "crude" ? [treatment] : []),
      ...(q.condition ? [q.condition.nodeId] : []), ...(q.policy ? [q.policy.nodeId] : []), ...Object.keys((benchmark ?? input).scenario.selections)], isInterventional(q) && q.kind !== "att" ? treatment : undefined);
    const rowPlan = currentRowPlan(document);
    if (rowPlan.issue) return unavailable(rowPlan.issue);
    const population = `${benchmark ? "Frozen recording DGP" : "Current Data/DGP"}${rowPlan.rows ? ` · ${rowPlan.description}` : " · model population"}${q.kind === "att" ? ` · naturally ${treatment} = ${q.treated}` : ""}${q.condition ? ` · ${q.condition.lower} ≤ ${q.condition.nodeId} ≤ ${q.condition.upper}` : ""}`;
    const sources = effectiveValueSources(document);
    const readIds = [outcome, ...(q.kind === "crude" ? [treatment] : []), ...(q.condition ? [q.condition.nodeId] : []), ...Object.keys(document.scenario.selections)];
    if (!isInterventional(q) && readIds.every(id => sources[id]?.kind === "preserve_rows" && !Object.hasOwn(document.scenario.overrides, id))) {
      const attachmentIds = readIds.map(id => (sources[id] as { attachmentId: string }).attachmentId);
      return recordedResult({ ...document, data: { ...document.data, attachments: [...document.data.attachments.filter(a => attachmentIds.includes(a.id)), ...document.data.attachments.filter(a => !attachmentIds.includes(a.id))] } }, treatment, outcome, q);
    }
    const descendants = descendantsOf(document, treatment);
    const conditions = Object.entries(document.scenario.selections);
    const conditionalIds = [...conditions.map(([id]) => id), ...(q.condition ? [q.condition.nodeId] : []), ...(q.policy ? [q.policy.nodeId] : [])];
    if (isInterventional(q) && conditionalIds.some(id => id === treatment || descendants.has(id))) return unavailable("Condition or define a policy using pre-treatment variables. Post-treatment selection needs a different estimand.", population);
    if (q.kind === "att" && Object.hasOwn(document.scenario.overrides, treatment)) return unavailable("Remove the treatment intervention to define natural treated membership for ATT.", population);
    if (isInterventional(q) && (isDataSource(document, outcome) || [...descendants].some(id => id !== treatment && isDataSource(document, id)))) return unavailable("An intervened descendant reads recorded data. Activate its supplied DGP to calculate an intervention; use the estimation methods below for observational causal analysis.", population);
    for (const node of document.graph.nodes) {
      if (Object.hasOwn(document.scenario.overrides, node.id) || (isInterventional(q) && node.id === treatment && q.kind !== "att")) continue;
      const source = sources[node.id];
      if (source?.kind === "unassigned") return unavailable(`${node.label || node.id}: choose Data or supply a DGP.`, population);
      if (source?.kind === "statistical_model" || source?.kind === "fitted_model") {
        if (source.kind === "fitted_model" && document.scenario.runBindings?.some(b => b.factorIds.includes(source.factorId) && b.realization !== "point"))
          return unavailable("This query needs posterior integration for the selected parameter-draw policy. Point-parameter substitution is not used; choose point parameters or inspect the retained posterior draws.", population);
        const issue = nodeValueChoice(document, node.id).dgpIssue;
        if (issue) return unavailable(issue, population);
      }
    }
    const base = benchmark ?? input;
    const neededIds = new Set(document.graph.nodes.map(n => n.id));
    const resolution = resolveDgp({ ...base, scenario: { ...base.scenario, valueSources: { ...base.scenario.valueSources,
      ...Object.fromEntries(base.graph.nodes.filter(n => !neededIds.has(n.id)).map(n => [n.id, { kind: "unassigned" as const }])) } } }).execution;
    if (!resolution.ok) return unavailable(resolution.diagnostics.map(d => d.message).join(" "), population);
    const prepared = bindExecutionScenario(prepareDgp(resolution.dgp), document.scenario);
    const needed = new Set(document.graph.nodes.map(n => n.id));
    prepared.nodes = prepared.nodes.filter(n => needed.has(n.id));
    prepared.order = prepared.order.filter(id => needed.has(id));
    prepared.preparedCopulaBlocks = prepared.preparedCopulaBlocks.filter(b => b.block.nodes.some(id => needed.has(id)));
    if (!prepared.valid) return unavailable(prepared.diagnostics.join(" "), population);
    const parameters = modelParameterPoint(document), factors = document.dgp.statisticalModel?.factors ?? {};
    const factorFor = (id: string) => { const s = sources[id]; return s?.kind === "statistical_model" || s?.kind === "fitted_model" ? factors[s.factorId] : undefined; };
    const lawFor = (id: string, values: Record<string, number>): QueryLaw | null => {
      const factor = factorFor(id);
      if (factor) {
        const d = factor.distribution;
        if (id === outcome && d.family === "student_t" && !["quantile", "quantile_contrast", "probability", "distribution"].includes(q.kind)) {
          const df = evaluateExpression(d.degreesOfFreedom, { parameters, variables: values });
          if (df <= 1 || df <= 2 && ["variance", "second_moment"].includes(q.kind)) throw new Error("The requested Student-t moment does not exist at these degrees of freedom.");
          if (df <= 2) return { kind: "moments", mean: evaluateExpression(d.location, { parameters, variables: values }), variance: Infinity };
        }
        const law = factorLaw(factor.distribution, parameters, values);
        if (law) return law;
        if (!["quantile", "quantile_contrast", "probability", "distribution"].includes(q.kind)) {
          const moments = distributionMoments(factor.distribution, { parameters, variables: values });
          if (moments && Number.isFinite(moments.mean) && Number.isFinite(moments.variance) && moments.variance >= 0 && Number.isFinite(logProbability(factor.distribution, moments.mean, { parameters, variables: values }))) return { kind: "moments", ...moments };
        }
        return null;
      }
      if (isDataSource(document, id) || sources[id]?.kind === "distribution_source" || prepared.copulaNodeIds.has(id)) return null;
      const node = prepared.nodeById.get(id);
      return node ? equationLaw(node, values) : null;
    };
    const pass = (values: Record<string, number>) => matchesSelectionConditions(values, conditions) && (!q.condition ||
      values[q.condition.nodeId]! >= q.condition.lower && values[q.condition.nodeId]! <= q.condition.upper);
    const intervention = (arm: number, values: Record<string, number>) => q.kind === "policy"
      ? values[q.policy!.nodeId]! >= q.policy!.threshold ? q.treated : q.control : arm;

    // Gaussian innovations are tracked by origin, retaining covariance through shared ancestors.
    const gaussianLaw = (arm?: number): QueryLaw | null => {
      if (conditions.length || q.condition || q.kind === "att" || q.kind === "crude" || q.kind === "policy") return null;
      const cache = new Map<string, { mean: number; innovations: Record<string, number> }>();
      for (const node of prepared.nodes) {
        const id = node.id;
        const fixed = id === treatment && arm !== undefined ? arm : document.scenario.overrides[id];
        if (fixed !== undefined) { cache.set(id, { mean: fixed, innovations: {} }); continue; }
        if (isDataSource(document, id) || sources[id]?.kind === "distribution_source" || prepared.copulaNodeIds.has(id)) return null;
        const factor = factorFor(id);
        let form: ReturnType<typeof affineExpression> = null, sd: number;
        if (factor) {
          if (factor.distribution.family !== "normal") return null;
          form = affineExpression(factor.distribution.location, parameters);
          const scale = affineExpression(factor.distribution.scale, parameters);
          if (!scale || Object.keys(scale.coefficients).length) return null;
          sd = scale.intercept;
        } else {
          if (node.mechanism.interactions.length || node.absorbingIncoming.length || node.response.passthrough || node.activeIncoming.some(e => e.mechanism.kind !== "linear")) return null;
          if (node.response.law.kind !== "normal" && !(node.response.law.kind === "deterministic" && node.response.kind === "scalar")) return null;
          sd = node.response.law.kind === "normal" ? node.response.law.sd : 0;
          const coefficients: Record<string, number> = {};
          for (const e of node.activeIncoming) if (e.mechanism.kind === "linear") coefficients[e.edge.source] = (coefficients[e.edge.source] ?? 0) + e.mechanism.coefficient;
          form = { intercept: node.response.intercept, coefficients };
        }
        if (!form || !(sd >= 0) || factor && sd === 0) return null;
        let mean = form.intercept; const innovations: Record<string, number> = { [id]: sd };
        for (const [parent, coefficient] of Object.entries(form.coefficients)) {
          const m = cache.get(parent); if (!m) return null;
          mean += coefficient * m.mean;
          for (const [origin, loading] of Object.entries(m.innovations)) innovations[origin] = (innovations[origin] ?? 0) + coefficient * loading;
        }
        cache.set(id, { mean, innovations });
      }
      const result = cache.get(outcome);
      if (!result) return null;
      const sd = Math.sqrt(Object.values(result.innovations).reduce((s, v) => s + v * v, 0));
      return sd > 0 ? { kind: "normal", mean: result.mean, sd } : point(result.mean);
    };
    const jointSource = sources[outcome];
    if (jointSource?.kind === "distribution_source" && !isInterventional(q) && q.kind !== "crude" && !q.condition && !conditions.length) {
      const joint = document.scenario.distributionSources?.[jointSource.sourceId];
      const i = joint?.members.findIndex(m => m.nodeId === outcome) ?? -1;
      if (joint && i >= 0) return finish([{ kind: "mixture", parts: joint.fit.components.map(c => ({ weight: c.weight,
        law: c.covariance[i]![i]! > 0 ? { kind: "normal", mean: c.mean[i]!, sd: Math.sqrt(c.covariance[i]![i]!) } : point(c.mean[i]!) })) }], q, "Analytic", population);
    }
    const arms = isEffect(q) || q.kind === "crude" ? [q.treated, q.control] : [q.treated];
    const gaussian = arms.map(arm => gaussianLaw(isInterventional(q) ? arm : undefined));
    if (gaussian.every(Boolean)) return finish(gaussian as QueryLaw[], q, "Analytic", population);

    // Integrate small supported DAGs, evaluating the outcome's moments/CDF rather than drawing it.
    // Recorded columns enter as joint rows, never products of their marginal distributions.
    const integrated = (order: number): { laws: QueryLaw[]; numerical: boolean } | null => {
      if (prepared.preparedCopulaBlocks.length || Object.values(sources).some(s => s.kind === "resample_rows" || s.kind === "distribution_source")) return null;
      if (q.condition && !rowPlan.rows || conditions.length) return null;
      const nodes = prepared.nodes.filter(n => n.id !== outcome);
      if (nodes.some(n => n.activeIncoming.some(e => e.edge.source === outcome))) return null;
      const asset = rowPlan.datasetId ? documentDatasetAssets(document).resolve(rowPlan.datasetId)?.dataset : null;
      const rows = asset?.rows ?? [[]];
      const grid = quadrature(order); let numerical = false, visits = 0;
      const laws: QueryLaw[] = [];
      for (const arm of arms) {
        const parts: WeightedLaw[] = [];
        const visit = (index: number, values: Record<string, number>, weight: number, dimensions: number, inputRow: number[]) => {
          if (++visits > 150000) throw new Error("integration capacity");
          if (index === nodes.length) {
            if (!pass(values)) return;
            let law: QueryLaw | null;
            const fixed = document.scenario.overrides[outcome];
            if (fixed !== undefined) law = point(fixed);
            else if (sources[outcome]?.kind === "preserve_rows") {
              const a = document.data.attachments.find(a => a.id === (sources[outcome] as { attachmentId: string }).attachmentId)!;
              law = point(inputRow[asset!.columns.indexOf(a.column)]!);
            } else law = lawFor(outcome, values);
            if (!law) throw new Error("unsupported law");
            if (!Number.isFinite(scalar(law, q))) throw new Error("invalid law");
            parts.push({ weight, law }); return;
          }
          const node = nodes[index]!, id = node.id, fixed = document.scenario.overrides[id];
          let law: QueryLaw | null;
          if (id === treatment && isInterventional(q) && q.kind !== "att") {
            if (q.policy && !Number.isFinite(values[q.policy.nodeId])) throw new Error("policy order");
            law = point(intervention(arm, values));
          }
          else if (fixed !== undefined) law = point(fixed);
          else if (sources[id]?.kind === "preserve_rows") {
            const a = document.data.attachments.find(a => a.id === (sources[id] as { attachmentId: string }).attachmentId)!;
            law = point(inputRow[asset!.columns.indexOf(a.column)]!);
          } else law = lawFor(id, values);
          if (!law) throw new Error("unsupported law");
          const branch = (value: number, probability: number, dim: number) => {
            if (!Number.isFinite(value) || !(probability >= 0)) throw new Error("invalid law");
            if (!probability) return;
            if (id === treatment && (q.kind === "att" || q.kind === "crude") && value !== (q.kind === "att" ? q.treated : arm)) return;
            visit(index + 1, { ...values, [id]: id === treatment && q.kind === "att" ? arm : value }, weight * probability, dim, inputRow);
          };
          const expand = (l: QueryLaw, w = 1) => {
            if (l.kind === "mixture") { l.parts.forEach(p => expand(p.law, w * p.weight)); return; }
            if (l.kind === "point") { branch(l.value, w, dimensions); return; }
            if (l.kind === "moments") throw new Error("input needs a full law");
            if (dimensions >= 2) throw new Error("integration dimension");
            numerical = true;
            // Normal tails outside ±10 SD contribute <1.6e-23 probability. Refinement error is reported separately.
            for (const g of grid) {
              if (l.kind === "normal") branch(l.mean + 10 * l.sd * g.x, w * g.weight * 10 * standardNormalPdf(10 * g.x), dimensions + 1);
              else branch((l.lower + l.upper) / 2 + (l.upper - l.lower) / 2 * g.x, w * g.weight / 2, dimensions + 1);
            }
          };
          expand(law);
        };
        for (const row of rows) visit(0, {}, 1 / rows.length, 0, row);
        const total = parts.reduce((s, p) => s + p.weight, 0);
        if (!(total > 0)) return null;
        laws.push({ kind: "mixture", parts: parts.map(p => ({ ...p, weight: p.weight / total })) });
      }
      return { laws, numerical };
    };
    try {
      const coarse = integrated(64);
      if (coarse && !coarse.numerical) return finish(coarse.laws, q, "Analytic", population, rowPlan.rows);
      if (coarse) {
        const fine = integrated(128);
        if (fine) {
          const result = finish(fine.laws, q, "Numerical integration", population, rowPlan.rows);
          const prior = finish(coarse.laws, q, "Numerical integration", population);
          let difference = Math.abs(result.value! - prior.value!);
          if (q.kind === "distribution") {
            const [lo, hi] = lawRange(fine.laws[0]!);
            for (let i = 0; i <= 64; i++) difference = Math.max(difference, Math.abs(lawCdf(fine.laws[0]!, lo + (hi - lo) * i / 64) - lawCdf(coarse.laws[0]!, lo + (hi - lo) * i / 64)));
          }
          if (difference <= 1e-6 * Math.max(1, Math.abs(result.value!))) {
            result.accuracy = { kind: "integration difference", value: difference };
            result.description += " · 64/128-point refinement";
            return result;
          }
        }
      }
    } catch { /* Unsupported integration uses the same model's sampler below. */ }

    // Finite simulation of the specified joint law. Natural pre-treatment membership is decided first.
    const rng = createSeededRandomSource(document.scenario.seed ^ 0x73bca91);
    const provider = createScenarioValueProvider(document);
    if (provider.blocked) return unavailable(provider.diagnostics.join(" "), population);
    const empirical = createEmpiricalValueProvider(prepared.empiricalBlocks, rng);
    const samples = arms.map(() => [] as number[]);
    const conditionalLaws = arms.map(() => [] as QueryLaw[]);
    const reduceOutcome = prepared.order.at(-1) === outcome && !conditions.some(([id, c]) => id === outcome || c.valueRef === outcome || c.upperRef === outcome) && q.condition?.nodeId !== outcome;
    const addSample = (k: number, values: Record<string, number>) => {
      const law = reduceOutcome && !Object.hasOwn(document.scenario.overrides, outcome) ? lawFor(outcome, values) : null;
      const final = law ?? point(values[outcome]!);
      conditionalLaws[k]!.push(final);
      samples[k]!.push(scalar(final, q));
    };
    const count = rowPlan.rows ? rowPlan.rows * Math.max(1, Math.floor(q.integrationDraws / rowPlan.rows)) : q.integrationDraws;
    for (let i = 0; i < count; i++) {
      const blockValues: Record<string, number> = {};
      for (const block of prepared.preparedCopulaBlocks) Object.assign(blockValues, drawCopulaBlockSample(block, rng));
      const rootProvider = composeRootProviders(provider.provider ? context => provider.provider!({ ...context,
        sampleIndex: sources[context.nodeId]?.kind === "preserve_rows" && rowPlan.rows ? i % rowPlan.rows : i }) : undefined,
        composeRootProviders(({ nodeId }) => blockValues[nodeId], empirical));
      const natural: Record<string, number> = {};
      for (const node of prepared.nodes) {
        const law = node.id === outcome && reduceOutcome && !Object.hasOwn(prepared.spec.overrides, outcome) ? lawFor(outcome, natural) : null;
        natural[node.id] = law ? lawMoments(law).mean : evaluatePreparedNode(node, natural, { realization: "stochastic", sampleIndex: i, rng, overrides: prepared.spec.overrides, rootProvider }).value;
      }
      if (!pass(natural) || (q.kind === "att" && natural[treatment] !== q.treated)) continue;
      if (!isInterventional(q)) {
        for (let k = 0; k < arms.length; k++) if (q.kind !== "crude" || natural[treatment] === arms[k]) addSample(k, natural);
        continue;
      }
      for (let k = 0; k < arms.length; k++) {
        const values: Record<string, number> = {};
        const override = { ...prepared.spec.overrides, [treatment]: intervention(arms[k]!, natural) };
        for (const node of prepared.nodes) {
          const law = node.id === outcome && reduceOutcome && !Object.hasOwn(override, outcome) ? lawFor(outcome, values) : null;
          values[node.id] = law ? lawMoments(law).mean : node.id !== treatment && !descendants.has(node.id)
            ? natural[node.id]! : evaluatePreparedNode(node, values, { realization: "stochastic", sampleIndex: i, rng, overrides: override, rootProvider }).value;
        }
        addSample(k, values);
      }
    }
    if (samples.some(values => !values.length || values.some(v => !Number.isFinite(v)))) return unavailable("No complete supported draws for this population. Check missing inputs, treatment support and selection.", population);
    const laws = conditionalLaws.map(values => ({ kind: "mixture" as const, parts: values.map(law => ({ weight: 1 / values.length, law })) }));
    const result = finish(laws, q, "Monte Carlo", population, Math.min(...samples.map(s => s.length)));
    if (q.kind !== "quantile" && q.kind !== "quantile_contrast") {
      const transforms = samples;
      const se = (values: number[]) => { const mean = values.reduce((s, x) => s + x, 0) / values.length; return Math.sqrt(values.reduce((s, x) => s + (x - mean) ** 2, 0) / (values.length * (values.length - 1))); };
      if (isEffect(q) && transforms[0]!.length === transforms[1]!.length) result.accuracy = { kind: "MC SE", value: se(transforms[0]!.map((x, i) => x - transforms[1]![i]!)) };
      else if (q.kind === "crude") result.accuracy = { kind: "MC SE", value: Math.hypot(se(transforms[0]!), se(transforms[1]!)) };
      else if (q.kind !== "variance") result.accuracy = { kind: "MC SE", value: se(transforms[0]!) };
    }
    if (rowPlan.rows) { delete result.accuracy; result.description += " · fixed paired inputs; Monte Carlo error not estimated"; }
    return result;
  } catch (error) { return unavailable(error instanceof Error ? error.message : String(error)); }
}

function scalar(law: QueryLaw, q: EstimandQuery) {
  const m = lawMoments(law);
  if (q.kind === "second_moment") return m.second;
  if (q.kind === "variance") return Math.max(0, m.second - m.mean ** 2);
  if (q.kind === "probability") return lawCdf(law, q.threshold);
  if (q.kind === "quantile" || q.kind === "quantile_contrast") return lawQuantile(law, q.quantile);
  return m.mean;
}
function finish(laws: QueryLaw[], q: EstimandQuery, method: EstimandResult["method"], population: string, n?: number): EstimandResult {
  const values = laws.map(law => scalar(law, q));
  const result: EstimandResult = { value: values.length === 2 ? values[0]! - values[1]! : values[0]!, method, population, n,
    description: q.kind === "quantile_contrast" ? "Difference of marginal quantiles; not a quantile of individual effects"
      : isInterventional(q) ? `Specified DGP · do(A = ${q.treated})${values.length === 2 ? ` − do(A = ${q.control})` : ""}` : "Observational summary" };
  if (values.length === 2) result.arms = { treated: values[0]!, control: values[1]! };
  if (q.kind === "distribution") {
    result.value = null;
    const law = laws[0]!, masses = new Map<number, number>(); let continuous = false;
    const collect = (l: QueryLaw, weight: number) => {
      if (l.kind === "mixture") l.parts.forEach(p => collect(p.law, weight * p.weight));
      else if (l.kind === "point") masses.set(l.value, (masses.get(l.value) ?? 0) + weight);
      else continuous = true;
    };
    collect(law, 1);
    if (method === "Monte Carlo" && !continuous) result.distribution = histogram([...masses].map(([x, y]) => ({ x, y })));
    else if (!continuous) result.distribution = { kind: "mass", points: [...masses].map(([x, y]) => ({ x, y })).sort((a, b) => a.x - b.x) };
    else {
      const [low, high] = lawRange(law);
      // A mixed discrete/continuous law cannot be truthfully shown as a PDF alone.
      if (masses.size) result.description += " · mixed law; discrete masses omitted from density curve";
      result.distribution = { kind: "density", points: Array.from({ length: 161 }, (_, i) => { const x = low + i / 160 * (high - low); return { x, y: lawPdf(law, x) }; }) };
    }
  }
  return result;
}
function histogram(points: Array<{ x: number; y: number }>): NonNullable<EstimandResult["distribution"]> {
  const low = Math.min(...points.map(p => p.x)), high = Math.max(...points.map(p => p.x));
  if (low === high) return { kind: "histogram", points: [{ x: low, y: 1 }] };
  const bins = Array.from({ length: 30 }, (_, i) => ({ x: low + (i + .5) / 30 * (high - low), y: 0 }));
  for (const p of points) bins[Math.min(29, Math.floor((p.x - low) / (high - low) * 30))]!.y += p.y / ((high - low) / 30);
  return { kind: "histogram", points: bins };
}
function recordedResult(document: ModelDocument, treatment: string, outcome: string, q: EstimandQuery): EstimandResult {
  if (isInterventional(q)) return unavailable("Intervention quantities here require a supplied DGP. The methods below estimate observational ATEs; recorded-data ATT and quantile-effect estimators are not implemented here.");
  const observed = documentObservedData(document), ids = [outcome, ...(q.kind === "crude" ? [treatment] : []), ...(q.condition ? [q.condition.nodeId] : []), ...Object.keys(document.scenario.selections)];
  const bindings = ids.map(id => observed.column(id)), first = bindings[0];
  if (!first || bindings.some(b => !b || b.datasetId !== first.datasetId)) return unavailable("This summary needs paired columns from one recorded table.");
  const dataset = observed.resolve(first)?.dataset;
  if (!dataset) return unavailable("Recorded table unavailable.");
  const rows = dataset.rows.map(row => Object.fromEntries(ids.map((id, i) => [id, row[bindings[i]!.dataColumn]!]))).filter(row => Object.values(row).every(Number.isFinite)
    && matchesSelectionConditions(row, Object.entries(document.scenario.selections)) && (!q.condition || row[q.condition.nodeId]! >= q.condition.lower && row[q.condition.nodeId]! <= q.condition.upper));
  const groups = q.kind === "crude" ? [rows.filter(r => r[treatment] === q.treated), rows.filter(r => r[treatment] === q.control)] : [rows];
  if (groups.some(g => !g.length)) return unavailable("No complete recorded rows for at least one requested group.");
  const laws = groups.map(g => ({ kind: "mixture" as const, parts: g.map(r => ({ weight: 1 / g.length, law: point(r[outcome]!) })) }));
  const result = finish(laws, q, "Recorded rows", `${dataset.name} · ${rows.length} complete selected rows / ${dataset.rows.length}`, rows.length);
  if (result.distribution) result.distribution = histogram(result.distribution.points);
  return result;
}
function isDataSource(document: ModelDocument, id: string) {
  const source = effectiveValueSources(document)[id];
  return source?.kind === "preserve_rows" || source?.kind === "resample_rows" || !source && document.dgp.nodeSources[id]?.kind === "empirical";
}
function descendantsOf(document: ModelDocument, id: string): Set<string> {
  const set = new Set<string>();
  const visit = (parent: string) => {
    const children = document.graph.edges.filter(e => e.kind === "directed" && e.source === parent).map(e => e.target);
    Object.values(document.dgp.statisticalModel?.factors ?? {}).filter(f => f.conditionalOn.includes(parent)).forEach(f => children.push(f.nodeId));
    for (const child of children) if (!set.has(child) && child !== id) { set.add(child); visit(child); }
  };
  visit(id); return set;
}
function scopeDocument(input: ModelDocument, targets: string[], intervened?: string): ModelDocument {
  const keep = new Set<string>(), sources = effectiveValueSources(input);
  const visit = (id: string) => {
    if (keep.has(id)) return; keep.add(id);
    if (id === intervened) return;
    const source = sources[id];
    if (source?.kind === "preserve_rows" || source?.kind === "resample_rows" || Object.hasOwn(input.scenario.overrides, id)) return;
    const factor = source?.kind === "statistical_model" || source?.kind === "fitted_model" ? input.dgp.statisticalModel?.factors[source.factorId] : undefined;
    if (!factor) input.graph.edges.filter(e => e.kind === "directed" && e.target === id).forEach(e => visit(e.source));
    factor && distributionExpressions(factor.distribution).forEach(e => expressionVariableIds(e).forEach(visit));
    input.dgp.copulaBlocks.filter(b => b.nodes.includes(id)).forEach(b => b.nodes.forEach(visit));
    if (source?.kind === "distribution_source") input.scenario.distributionSources?.[source.sourceId]?.members.forEach(m => visit(m.nodeId));
  };
  targets.forEach(visit);
  return { ...input, graph: { ...input.graph, nodes: input.graph.nodes.filter(n => keep.has(n.id)), edges: input.graph.edges.filter(e => keep.has(e.source) && keep.has(e.target)) },
    scenario: { ...input.scenario, valueSources: Object.fromEntries(Object.entries(sources).filter(([id]) => keep.has(id))) } };
}
