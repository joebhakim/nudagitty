import type { DistributionSpec, Expression, ParameterSpec } from "../probabilistic/types";
import type { GraphModel, GraphNode } from "../graph/types";
import { edgeId } from "../graph/index";
import type {
  LinearResponseFactorIntent,
  ModelDocument,
  NormalMixtureFactorIntent,
  StatisticalFactorIntent,
  StatisticalModelIntent,
  StatisticalJointTermIntent,
  StatisticalRelationIntent,
  StatisticalResponseFamily
} from "./types";

/** Dependency arrows without a numerical contribution remain unspecified, not zero. */
export function unspecifiedFactorParents(document: ModelDocument, factor: StatisticalFactorIntent): string[] {
  if (factor.omitParents && factor.form) return [];
  return document.graph.edges.filter(edge => edge.kind === "directed" && edge.target === factor.nodeId
    && document.dgp.edgeRealizations[edge.id]?.kind !== "source_relation"
    && !factor.conditionalOn.includes(edge.source)).map(edge => edge.source);
}

const constant = (value: number): Expression => ({ kind: "constant", value });
const parameter = (parameterId: string, index?: number): Expression => ({
  kind: "parameter",
  parameterId,
  ...(index === undefined ? {} : { index: constant(index) })
});
const variable = (variableId: string): Expression => ({ kind: "variable", variableId });

function centeredVariable(sourceNodeId: string, center: number): Expression {
  return center === 0
    ? variable(sourceNodeId)
    : { kind: "subtract", left: variable(sourceNodeId), right: constant(center) };
}

function relationExpression(relation: StatisticalRelationIntent): Expression {
  if (relation.basis.kind === "indicator") return { kind: "add", values: relation.basis.levels.map((level, index) => ({
    kind: "multiply", values: [parameter(relation.coefficientParameterIds[index]!), { kind: "indicator", value: variable(relation.sourceNodeId), level }]
  })) };
  const centered = centeredVariable(relation.sourceNodeId, relation.basis.center);
  if (relation.basis.kind === "square") return {
    kind: "multiply", values: [parameter(relation.coefficientParameterIds[0]!), { kind: "power", left: centered, right: constant(2) }]
  };
  if (relation.basis.kind === "quadratic") {
    return {
      kind: "add",
      values: [
        { kind: "multiply", values: [parameter(relation.coefficientParameterIds[0]!), centered] },
        {
          kind: "multiply",
          values: [
            parameter(relation.coefficientParameterIds[1]!),
            { kind: "power", left: centered, right: constant(2) }
          ]
        }
      ]
    };
  }
  return { kind: "multiply", values: [parameter(relation.coefficientParameterIds[0]!), centered] };
}

export function jointTermExpression(term: StatisticalJointTermIntent): Expression {
  const product: Expression = { kind: "multiply", values: term.sourceNodeIds.map(variable) };
  const value: Expression = term.form === "sine_product"
    ? { kind: "sin", value: { kind: "multiply", values: [constant(Math.PI), product] } }
    : product;
  return { kind: "multiply", values: [parameter(term.coefficientParameterId), value] };
}

export function setStatisticalJointTerm(input: StatisticalModelIntent, factorId: string, term: StatisticalJointTermIntent): StatisticalModelIntent {
  if (term.sourceNodeIds.length < 2 || new Set(term.sourceNodeIds).size !== term.sourceNodeIds.length) {
    throw new Error("A joint contribution needs at least two different parents.");
  }
  const model = structuredClone(input);
  const factor = model.factors[factorId];
  if (factor?.form?.kind !== "linear_response") throw new Error("Choose a response model before adding a joint contribution.");
  if (term.sourceNodeIds.includes(factor.nodeId)) throw new Error("A variable cannot be its own parent.");
  factor.jointTerms = [...(factor.jointTerms ?? []).filter(t => t.id !== term.id), term];
  if (!model.parameters.some(p => p.id === term.coefficientParameterId)) model.parameters.push({
    id: term.coefficientParameterId, label: `${term.sourceNodeIds.join(" × ")} coefficient`, domain: { kind: "real" }, initial: 0
  });
  return materializeStatisticalModel(model);
}

function factorRelations(model: StatisticalModelIntent, factor: StatisticalFactorIntent): StatisticalRelationIntent[] {
  const relations = model.relations ?? {};
  const ordered = factor.relationIds.flatMap((edgeId) => relations[edgeId] ? [relations[edgeId]!] : []);
  const seen = new Set(ordered.map((relation) => relation.edgeId));
  return [
    ...ordered,
    ...Object.values(relations).filter((relation) => relation.factorId === factor.id && !seen.has(relation.edgeId))
  ];
}

function responseDistribution(form: LinearResponseFactorIntent, eta: Expression, scale?: Expression): DistributionSpec {
  if (form.locationTransform === "exp") eta = { kind: "exp", value: eta };
  switch (form.family) {
    case "normal":
      return { family: "normal", location: eta, scale: scale ?? parameter(form.scaleParameterId!) };
    case "student_t":
      return {
        family: "student_t",
        degreesOfFreedom: parameter(form.degreesOfFreedomParameterId!),
        location: eta,
        scale: scale ?? parameter(form.scaleParameterId!)
      };
    case "laplace":
      return { family: "laplace", location: eta, scale: scale ?? parameter(form.scaleParameterId!) };
    case "lognormal":
      return { family: "lognormal", logLocation: eta, logScale: scale ?? parameter(form.scaleParameterId!) };
    case "bernoulli_logit":
      return { family: "bernoulli", probability: { kind: "sigmoid", value: eta } };
    case "poisson_log":
      return { family: "poisson", rate: { kind: "exp", value: eta } };
    case "gamma_log_mean": {
      const shape = parameter(form.shapeParameterId!);
      return { family: "gamma", shape, rate: { kind: "divide", left: shape, right: { kind: "exp", value: eta } } };
    }
    case "exponential_log_mean":
      return { family: "exponential", rate: { kind: "exp", value: { kind: "negate", value: eta } } };
    case "beta_logit_mean": {
      const mean = { kind: "sigmoid", value: eta } as Expression;
      const precision = parameter(form.precisionParameterId!);
      return {
        family: "beta",
        alpha: { kind: "multiply", values: [mean, precision] },
        beta: {
          kind: "multiply",
          values: [{ kind: "subtract", left: constant(1), right: mean }, precision]
        }
      };
    }
  }
}

function mixtureDistribution(form: NormalMixtureFactorIntent): DistributionSpec {
  if (form.components !== 2) throw new Error("The graph editor currently supports exactly two Normal mixture components.");
  const firstWeight = parameter(form.weightParameterId);
  return {
    family: "mixture",
    weights: [firstWeight, { kind: "subtract", left: constant(1), right: firstWeight }],
    components: [0, 1].map((index) => ({
      family: "normal" as const,
      location: parameter(form.meansParameterId, index),
      scale: parameter(form.scalesParameterId, index)
    }))
  };
}

export function materializeStatisticalModel(input: StatisticalModelIntent): StatisticalModelIntent {
  const model = structuredClone(input);
  model.schemaVersion = 2;
  model.relations ??= {};
  for (const factor of Object.values(model.factors)) {
    if (!factor.form) continue;
    const relations = factor.omitParents ? [] : factorRelations(model, factor);
    const jointTerms = factor.omitParents ? [] : factor.jointTerms ?? [];
    const scaleRelations = factor.omitParents ? [] : factor.scaleRelations ?? [];
    factor.conditionalOn = [...new Set([...relations, ...scaleRelations].map(r => r.sourceNodeId).concat(jointTerms.flatMap(t => t.sourceNodeIds)))];
    factor.relationIds = [...new Set([...relations, ...scaleRelations].map(r => r.edgeId).concat(jointTerms.flatMap(t => t.sourceNodeIds.map(id => edgeId(id, factor.nodeId, "directed")))))];
    if (factor.form.kind === "normal_mixture") {
      factor.distribution = mixtureDistribution(factor.form);
      continue;
    }
    const etaTerms: Expression[] = [...(factor.form.omitIntercept ? [] : [parameter(factor.form.interceptParameterId)]), ...relations.map(relationExpression), ...jointTerms.map(jointTermExpression)];
    const eta: Expression = etaTerms.length === 0 ? constant(0) : etaTerms.length === 1 ? etaTerms[0]! : { kind: "add", values: etaTerms };
    let scale: Expression | undefined;
    if (factor.form.scaleParameterId) {
      const terms = [parameter(factor.form.scaleParameterId), ...scaleRelations.map(relationExpression)];
      scale = terms.length === 1 ? terms[0]! : { kind: "add", values: terms };
      if (factor.form.scaleTransform === "exp") scale = { kind: "exp", value: scale };
    }
    factor.distribution = responseDistribution(factor.form, eta, scale);
  }
  return model;
}

/** Change the law's conditioning without deleting arrows, contributions or parameter choices. */
export function setStatisticalFactorMarginal(input: StatisticalModelIntent, nodeId: string, marginal: boolean): StatisticalModelIntent {
  const model = structuredClone(input);
  const factor = Object.values(model.factors).find(candidate => candidate.nodeId === nodeId);
  if (!factor?.form) throw new Error("Marginal switching is not implemented for custom expressions.");
  if (!marginal && factor.form.kind === "normal_mixture" && (factorRelations(model, factor).length || factor.jointTerms?.length)) {
    throw new Error("Choose a response family that supports parent contributions first.");
  }
  if (marginal) factor.omitParents = true;
  else delete factor.omitParents;
  return materializeStatisticalModel(model);
}

/** Remove the intercept from the expression, not merely from its editor. */
export function setStatisticalFactorIntercept(input: StatisticalModelIntent, nodeId: string, included: boolean): StatisticalModelIntent {
  const model = structuredClone(input);
  const factor = Object.values(model.factors).find(candidate => candidate.nodeId === nodeId);
  if (factor?.form?.kind !== "linear_response") throw new Error("This model has no editable intercept.");
  if (included) delete factor.form.omitIntercept;
  else factor.form.omitIntercept = true;
  return materializeStatisticalModel(model);
}

function parameterId(expression: Expression | undefined): string | null {
  return expression?.kind === "parameter" && expression.index === undefined ? expression.parameterId : null;
}

function indexedParameter(expression: Expression | undefined, index: number): string | null {
  if (expression?.kind !== "parameter" || expression.index?.kind !== "constant" || expression.index.value !== index) return null;
  return expression.parameterId;
}

function centeredSource(expression: Expression, sourceNodeId: string): number | null {
  if (expression.kind === "variable" && expression.variableId === sourceNodeId) return 0;
  if (expression.kind === "subtract" && expression.left.kind === "variable" && expression.left.variableId === sourceNodeId && expression.right.kind === "constant") {
    return expression.right.value;
  }
  return null;
}

function parseTerm(expression: Expression, sourceNodeId: string): { coefficientParameterId: string; center: number } | null {
  if (expression.kind !== "multiply" || expression.values.length !== 2) return null;
  const coefficient = expression.values.find((value) => value.kind === "parameter" && value.index === undefined);
  const predictor = expression.values.find((value) => value !== coefficient);
  if (!coefficient || coefficient.kind !== "parameter" || !predictor) return null;
  const center = centeredSource(predictor, sourceNodeId);
  return center === null ? null : { coefficientParameterId: coefficient.parameterId, center };
}

function parseLinearPredictor(
  expression: Expression,
  factor: StatisticalFactorIntent,
  graph: GraphModel
): { interceptParameterId: string; relations: StatisticalRelationIntent[] } | null {
  const values = expression.kind === "add" ? expression.values : [expression];
  const intercept = values.find((value) => value.kind === "parameter" && value.index === undefined);
  if (!intercept || intercept.kind !== "parameter") return null;
  const remaining = values.filter((value) => value !== intercept);
  const relations: StatisticalRelationIntent[] = [];
  for (const edgeId of factor.relationIds) {
    const edge = graph.edges.find((candidate) => candidate.id === edgeId);
    if (!edge || edge.target !== factor.nodeId) return null;
    const found = remaining.map((term, index) => ({ term, index, parsed: parseTerm(term, edge.source) }))
      .find((candidate) => candidate.parsed !== null);
    if (!found?.parsed) return null;
    remaining.splice(found.index, 1);
    relations.push({
      edgeId,
      factorId: factor.id,
      sourceNodeId: edge.source,
      targetNodeId: edge.target,
      target: "linear_predictor",
      basis: { kind: "linear", center: found.parsed.center },
      coefficientParameterIds: [found.parsed.coefficientParameterId]
    });
  }
  if (remaining.length > 0) return null;
  return { interceptParameterId: intercept.parameterId, relations };
}

function inferMixtureForm(distribution: DistributionSpec): NormalMixtureFactorIntent | null {
  if (distribution.family !== "mixture" || distribution.components.length !== 2 || distribution.weights.length !== 2) return null;
  const [first, second] = distribution.components;
  if (first?.family !== "normal" || second?.family !== "normal") return null;
  const weight = parameterId(distribution.weights[0]);
  const complement = distribution.weights[1];
  if (!weight || complement?.kind !== "subtract" || complement.left.kind !== "constant" || complement.left.value !== 1 || parameterId(complement.right) !== weight) return null;
  const means = indexedParameter(first.location, 0);
  const secondMeans = indexedParameter(second.location, 1);
  const scales = indexedParameter(first.scale, 0);
  const secondScales = indexedParameter(second.scale, 1);
  if (!means || means !== secondMeans || !scales || scales !== secondScales) return null;
  return { kind: "normal_mixture", components: 2, weightParameterId: weight, meansParameterId: means, scalesParameterId: scales };
}

function inferResponseForm(
  factor: StatisticalFactorIntent,
  graph: GraphModel
): { form: LinearResponseFactorIntent; relations: StatisticalRelationIntent[] } | null {
  const distribution = factor.distribution;
  let family: StatisticalResponseFamily;
  let eta: Expression;
  let scaleParameterId: string | undefined;
  let degreesOfFreedomParameterId: string | undefined;
  let shapeParameterId: string | undefined;
  if (distribution.family === "normal" || distribution.family === "laplace") {
    family = distribution.family;
    eta = distribution.location;
    scaleParameterId = parameterId(distribution.scale) ?? undefined;
    if (!scaleParameterId) return null;
  } else if (distribution.family === "student_t") {
    family = "student_t";
    eta = distribution.location;
    scaleParameterId = parameterId(distribution.scale) ?? undefined;
    degreesOfFreedomParameterId = parameterId(distribution.degreesOfFreedom) ?? undefined;
    if (!scaleParameterId || !degreesOfFreedomParameterId) return null;
  } else if (distribution.family === "lognormal") {
    family = "lognormal";
    eta = distribution.logLocation;
    scaleParameterId = parameterId(distribution.logScale) ?? undefined;
    if (!scaleParameterId) return null;
  } else if (distribution.family === "bernoulli" && distribution.probability.kind === "sigmoid") {
    family = "bernoulli_logit";
    eta = distribution.probability.value;
  } else if (distribution.family === "poisson" && distribution.rate.kind === "exp") {
    family = "poisson_log";
    eta = distribution.rate.value;
  } else if (distribution.family === "gamma" && distribution.rate.kind === "divide" && distribution.rate.right.kind === "exp") {
    family = "gamma_log_mean";
    eta = distribution.rate.right.value;
    shapeParameterId = parameterId(distribution.shape) ?? undefined;
    if (!shapeParameterId) return null;
  } else if (distribution.family === "exponential" && distribution.rate.kind === "exp" && distribution.rate.value.kind === "negate") {
    family = "exponential_log_mean";
    eta = distribution.rate.value.value;
  } else return null;
  const parsed = parseLinearPredictor(eta, factor, graph);
  if (!parsed) return null;
  return {
    form: {
      kind: "linear_response",
      family,
      interceptParameterId: parsed.interceptParameterId,
      ...(scaleParameterId ? { scaleParameterId } : {}),
      ...(degreesOfFreedomParameterId ? { degreesOfFreedomParameterId } : {}),
      ...(shapeParameterId ? { shapeParameterId } : {})
    },
    relations: parsed.relations
  };
}

/** Upgrade editable common factors while leaving arbitrary expressions byte-for-byte advanced. */
export function migrateStatisticalModelToV2(input: StatisticalModelIntent, graph: GraphModel): StatisticalModelIntent {
  const model = structuredClone(input);
  model.schemaVersion = 2;
  model.relations ??= {};
  for (const factor of Object.values(model.factors)) {
    if (factor.form) continue;
    const mixture = inferMixtureForm(factor.distribution);
    if (mixture && factor.relationIds.length === 0) {
      factor.form = mixture;
      continue;
    }
    const response = inferResponseForm(factor, graph);
    if (!response) continue;
    factor.form = response.form;
    for (const relation of response.relations) model.relations[relation.edgeId] = relation;
  }
  return materializeStatisticalModel(model);
}

export function mergeStatisticalModels(base: StatisticalModelIntent, addition: StatisticalModelIntent): StatisticalModelIntent {
  const left = materializeStatisticalModel(base);
  const right = materializeStatisticalModel(addition);
  const parameters = new Map(left.parameters.map((item) => [item.id, item]));
  for (const item of right.parameters) parameters.set(item.id, item);
  const plates = new Map(left.plates.map((item) => [item.id, item]));
  for (const item of right.plates) plates.set(item.id, item);
  return materializeStatisticalModel({
    schemaVersion: 2,
    parameters: [...parameters.values()],
    factors: { ...left.factors, ...right.factors },
    plates: [...plates.values()],
    relations: { ...(left.relations ?? {}), ...(right.relations ?? {}) }
  });
}

function upsertParameter(parameters: ParameterSpec[], spec: ParameterSpec): ParameterSpec[] {
  return [...parameters.filter((item) => item.id !== spec.id), spec];
}

export type EditableStatisticalFamily = StatisticalResponseFamily | "normal_mixture";

export function replaceStatisticalFactorFamily(
  input: StatisticalModelIntent,
  nodeId: string,
  family: EditableStatisticalFamily,
  defaults: { mean?: number; sd?: number } = {}
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  const factor = Object.values(model.factors).find((candidate) => candidate.nodeId === nodeId);
  if (!factor) throw new Error(`Variable ${nodeId} has no probability factor.`);
  const relations = factorRelations(model, factor);
  if (factor.scaleRelations?.length && !["normal", "student_t", "laplace", "lognormal"].includes(family)) throw new Error("Remove scale contributions before choosing a family without a scale argument.");
  if (family === "normal_mixture") {
    if (!factor.omitParents && (relations.length > 0 || factor.jointTerms?.length)) throw new Error("A marginal Normal mixture cannot use incoming predictor terms.");
    const mean = defaults.mean ?? 0;
    const sd = Math.max(0.001, defaults.sd ?? 1);
    const weightParameterId = `factor:${nodeId}:mixture-weight`;
    const meansParameterId = `factor:${nodeId}:component-means`;
    const scalesParameterId = `factor:${nodeId}:component-sds`;
    model.parameters = upsertParameter(model.parameters, { id: weightParameterId, label: `${nodeId} component 1 weight`, domain: { kind: "unit_interval" }, initial: 0.35 });
    model.parameters = upsertParameter(model.parameters, { id: meansParameterId, label: `${nodeId} component means`, domain: { kind: "ordered" }, size: 2, initial: [mean - sd, mean + sd] });
    model.parameters = upsertParameter(model.parameters, { id: scalesParameterId, label: `${nodeId} component SDs`, domain: { kind: "positive" }, size: 2, initial: [sd / 2, sd / 2] });
    factor.form = { kind: "normal_mixture", components: 2, weightParameterId, meansParameterId, scalesParameterId };
    return materializeStatisticalModel(model);
  }
  const previous = factor.form?.kind === "linear_response" ? factor.form : null;
  const interceptParameterId = previous?.interceptParameterId ?? `factor:${nodeId}:intercept`;
  model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === interceptParameterId) ?? {
    id: interceptParameterId,
    label: `${nodeId} intercept`,
    domain: { kind: "real" },
    initial: defaults.mean ?? 0
  });
  const scaleNeeded = family === "normal" || family === "student_t" || family === "laplace" || family === "lognormal";
  const form: LinearResponseFactorIntent = { kind: "linear_response", family, interceptParameterId,
    ...(previous?.omitIntercept ? { omitIntercept: true } : {}),
    ...(scaleNeeded && previous?.locationTransform ? { locationTransform: previous.locationTransform } : {}),
    ...(scaleNeeded && previous?.scaleParameterId && previous.scaleTransform ? { scaleTransform: previous.scaleTransform } : {}) };
  if (scaleNeeded) {
    form.scaleParameterId = previous?.scaleParameterId ?? `factor:${nodeId}:scale`;
    model.parameters = upsertParameter(model.parameters, (previous?.scaleParameterId && model.parameters.find((item) => item.id === form.scaleParameterId)) || {
      id: form.scaleParameterId,
      label: `${nodeId} ${family === "lognormal" ? "log SD" : "scale"}`,
      domain: { kind: "positive" },
      initial: Math.max(0.001, defaults.sd ?? 1)
    });
  }
  if (family === "student_t") {
    form.degreesOfFreedomParameterId = previous?.degreesOfFreedomParameterId ?? `factor:${nodeId}:df`;
    model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === form.degreesOfFreedomParameterId) ?? {
      id: form.degreesOfFreedomParameterId,
      label: `${nodeId} degrees of freedom`,
      domain: { kind: "positive", lower: 2 },
      initial: 5
    });
  }
  if (family === "gamma_log_mean") {
    form.shapeParameterId = previous?.shapeParameterId ?? `factor:${nodeId}:shape`;
    model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === form.shapeParameterId) ?? {
      id: form.shapeParameterId,
      label: `${nodeId} shape`,
      domain: { kind: "positive" },
      initial: 2
    });
  }
  if (family === "beta_logit_mean") {
    form.precisionParameterId = previous?.precisionParameterId ?? `factor:${nodeId}:precision`;
    model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === form.precisionParameterId) ?? {
      id: form.precisionParameterId,
      label: `${nodeId} precision`,
      domain: { kind: "positive" },
      initial: 4
    });
  }
  factor.form = form;
  return materializeStatisticalModel(model);
}

export function updateStatisticalParameter(
  input: StatisticalModelIntent,
  parameterIdValue: string,
  patch: Partial<ParameterSpec>
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  const index = model.parameters.findIndex((parameterSpec) => parameterSpec.id === parameterIdValue);
  if (index < 0) throw new Error(`Parameter ${parameterIdValue} does not exist.`);
  model.parameters[index] = { ...model.parameters[index]!, ...structuredClone(patch), id: parameterIdValue };
  return materializeStatisticalModel(model);
}

export function updateStatisticalRelation(
  input: StatisticalModelIntent,
  relation: StatisticalRelationIntent
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  if (relation.target === "scale_predictor") {
    const factor = model.factors[relation.factorId]!;
    factor.scaleRelations = [...(factor.scaleRelations ?? []).filter(r => r.edgeId !== relation.edgeId), structuredClone(relation)];
  } else model.relations![relation.edgeId] = structuredClone(relation);
  return materializeStatisticalModel(model);
}

/** Numeric codes are not assumed categorical; only declared categories/binary inputs get indicators. */
export function defaultStatisticalBasis(source?: GraphNode): StatisticalRelationIntent["basis"] {
  if (source?.variable.valueType === "categorical" || source?.variable.valueType === "binary") {
    const count = source.variable.valueType === "binary" ? 2 : source.variable.categories.length;
    if (count >= 2) return { kind: "indicator", center: 0, levels: Array.from({ length: count - 1 }, (_, i) => i + 1) };
  }
  return { kind: "linear", center: 0 };
}

export function statisticalRelations(model: StatisticalModelIntent): StatisticalRelationIntent[] {
  return [...Object.values(model.relations ?? {}), ...Object.values(model.factors).flatMap(f => f.scaleRelations ?? [])];
}

export function addStatisticalRelation(
  input: StatisticalModelIntent,
  edge: { id: string; source: string; target: string },
  source?: GraphNode,
  target: StatisticalRelationIntent["target"] = "linear_predictor"
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  const factor = Object.values(model.factors).find(candidate => candidate.nodeId === edge.target);
  if (factor?.form?.kind !== "linear_response" || target === "scale_predictor" && !factor.form.scaleParameterId) {
    throw new Error(`Variable ${edge.target} needs an editable ${target === "scale_predictor" ? "scale" : "response"} argument.`);
  }
  const existing = target === "scale_predictor" ? factor.scaleRelations?.find(r => r.edgeId === edge.id) : model.relations?.[edge.id];
  if (existing) return model;
  const basis = defaultStatisticalBasis(source);
  const ids = Array.from({ length: basis.kind === "indicator" ? basis.levels.length : 1 }, (_, i) =>
    `factor:${edge.id}:${target === "scale_predictor" ? "scale-" : ""}coefficient${i ? `:${i}` : ""}`);
  for (const [i, id] of ids.entries()) model.parameters = upsertParameter(model.parameters, {
    id, label: `${edge.source} → ${edge.target}${target === "scale_predictor" ? " scale" : ""} coefficient${basis.kind === "indicator" ? ` (${source?.variable.categories[i + 1] ?? i + 1})` : ""}`,
    domain: { kind: "real" }, initial: 0
  });
  const relation: StatisticalRelationIntent = { edgeId: edge.id, factorId: factor.id, sourceNodeId: edge.source,
    targetNodeId: edge.target, target, basis, coefficientParameterIds: ids };
  if (target === "scale_predictor") factor.scaleRelations = [...(factor.scaleRelations ?? []), relation];
  else model.relations![edge.id] = relation;
  delete factor.omitParents;
  return materializeStatisticalModel(model);
}

/** The selected function is model specification; no values or priors are silently transformed. */
export function setStatisticalParameterFunction(input: StatisticalModelIntent, nodeId: string, target: "location" | "scale", transform: "identity" | "exp") {
  const model = materializeStatisticalModel(input);
  const factor = Object.values(model.factors).find(f => f.nodeId === nodeId);
  if (factor?.form?.kind !== "linear_response") throw new Error("Choose an editable response distribution first.");
  const form = factor.form;
  if (target === "location" && !["normal", "student_t", "laplace", "lognormal"].includes(form.family)) throw new Error("This family's parameter function is specified by its response family.");
  if (target === "scale") {
    const p = model.parameters.find(p => p.id === form.scaleParameterId);
    if (!p) throw new Error("This distribution has no scale argument.");
    if (transform === "identity" && p.fixed !== undefined && !(Number(p.fixed) > 0)) throw new Error("A constant scale must be positive. Change its supplied value first.");
    p.domain = transform === "exp" ? { kind: "real" } : { kind: "positive" };
    p.label = `${nodeId} ${transform === "exp" ? "log scale intercept" : "scale intercept"}`;
    if (transform === "identity" && p.initial !== undefined && !(Number(p.initial) > 0)) p.initial = 1;
    form.scaleTransform = transform === "exp" ? "exp" : undefined;
  } else form.locationTransform = transform === "exp" ? "exp" : undefined;
  return materializeStatisticalModel(model);
}

export function replaceStatisticalRelationBasis(
  input: StatisticalModelIntent,
  edgeId: string,
  kind: StatisticalRelationIntent["basis"]["kind"],
  target: StatisticalRelationIntent["target"] = "linear_predictor",
  source?: GraphNode
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  const relation = statisticalRelations(model).find(r => r.edgeId === edgeId && r.target === target);
  if (!relation) throw new Error(`Statistical relation ${edgeId} does not exist.`);
  if (kind === "indicator") {
    const basis = defaultStatisticalBasis(source);
    if (basis.kind !== "indicator") throw new Error("Declare category levels before choosing indicator contributions.");
    const ids = basis.levels.map((_, i) => relation.coefficientParameterIds[i] ?? `factor:${edgeId}:${target}:level:${i + 1}`);
    for (const id of ids) if (!model.parameters.some(p => p.id === id)) model.parameters.push({ id, domain: { kind: "real" }, initial: 0 });
    return updateStatisticalRelation(model, { ...relation, basis, coefficientParameterIds: ids });
  }
  const coefficientParameterIds = [relation.coefficientParameterIds[0] ?? `factor:${edgeId}:coefficient`];
  if (kind === "quadratic") {
    const quadraticId = relation.coefficientParameterIds[1] ?? `factor:${edgeId}:${target}:quadratic-coefficient`;
    coefficientParameterIds.push(quadraticId);
    model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === quadraticId) ?? {
      id: quadraticId,
      label: `${relation.sourceNodeId} → ${relation.targetNodeId} quadratic coefficient`,
      domain: { kind: "real" },
      initial: 0
    });
  }
  return updateStatisticalRelation(model, {
    ...relation,
    basis: { kind, center: relation.basis.center },
    coefficientParameterIds
  });
}

export function removeStatisticalRelation(
  input: StatisticalModelIntent,
  edgeId: string,
  target?: StatisticalRelationIntent["target"]
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  if (!target || target === "linear_predictor") delete model.relations![edgeId];
  if (!target || target === "scale_predictor") for (const factor of Object.values(model.factors)) {
    if (factor.scaleRelations) factor.scaleRelations = factor.scaleRelations.filter(r => r.edgeId !== edgeId);
  }
  return materializeStatisticalModel(model);
}
