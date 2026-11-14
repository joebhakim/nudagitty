import type { DistributionSpec, Expression, ParameterSpec } from "../probabilistic/types";
import type { GraphModel } from "../graph/types";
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

function responseDistribution(form: LinearResponseFactorIntent, eta: Expression): DistributionSpec {
  switch (form.family) {
    case "normal":
      return { family: "normal", location: eta, scale: parameter(form.scaleParameterId!) };
    case "student_t":
      return {
        family: "student_t",
        degreesOfFreedom: parameter(form.degreesOfFreedomParameterId!),
        location: eta,
        scale: parameter(form.scaleParameterId!)
      };
    case "laplace":
      return { family: "laplace", location: eta, scale: parameter(form.scaleParameterId!) };
    case "lognormal":
      return { family: "lognormal", logLocation: eta, logScale: parameter(form.scaleParameterId!) };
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
    factor.conditionalOn = [...new Set([...relations.map(r => r.sourceNodeId), ...jointTerms.flatMap(t => t.sourceNodeIds)])];
    factor.relationIds = [...new Set([...relations.map(r => r.edgeId), ...jointTerms.flatMap(t => t.sourceNodeIds.map(id => edgeId(id, factor.nodeId, "directed")))])];
    if (factor.form.kind === "normal_mixture") {
      factor.distribution = mixtureDistribution(factor.form);
      continue;
    }
    const etaTerms: Expression[] = [parameter(factor.form.interceptParameterId), ...relations.map(relationExpression), ...jointTerms.map(jointTermExpression)];
    const eta: Expression = etaTerms.length === 1 ? etaTerms[0]! : { kind: "add", values: etaTerms };
    factor.distribution = responseDistribution(factor.form, eta);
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
  const form: LinearResponseFactorIntent = { kind: "linear_response", family, interceptParameterId };
  const scaleNeeded = family === "normal" || family === "student_t" || family === "laplace" || family === "lognormal";
  if (scaleNeeded) {
    form.scaleParameterId = previous?.scaleParameterId ?? `factor:${nodeId}:scale`;
    model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === form.scaleParameterId) ?? {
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
  model.relations![relation.edgeId] = structuredClone(relation);
  return materializeStatisticalModel(model);
}

export function addStatisticalRelation(
  input: StatisticalModelIntent,
  edge: { id: string; source: string; target: string }
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  const factor = Object.values(model.factors).find((candidate) => candidate.nodeId === edge.target);
  if (!factor?.form || factor.form.kind !== "linear_response") {
    throw new Error(`Variable ${edge.target} needs an editable response factor before this relation can supply a term.`);
  }
  const existing = model.relations?.[edge.id];
  if (existing) return model;
  const coefficientParameterId = `factor:${edge.id}:coefficient`;
  model.parameters = upsertParameter(model.parameters, {
    id: coefficientParameterId,
    label: `${edge.source} → ${edge.target} coefficient`,
    domain: { kind: "real" },
    initial: 0
  });
  model.relations![edge.id] = {
    edgeId: edge.id,
    factorId: factor.id,
    sourceNodeId: edge.source,
    targetNodeId: edge.target,
    target: "linear_predictor",
    basis: { kind: "linear", center: 0 },
    coefficientParameterIds: [coefficientParameterId]
  };
  return materializeStatisticalModel(model);
}

export function replaceStatisticalRelationBasis(
  input: StatisticalModelIntent,
  edgeId: string,
  kind: StatisticalRelationIntent["basis"]["kind"]
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  const relation = model.relations?.[edgeId];
  if (!relation) throw new Error(`Statistical relation ${edgeId} does not exist.`);
  const coefficientParameterIds = [relation.coefficientParameterIds[0] ?? `factor:${edgeId}:coefficient`];
  if (kind === "quadratic") {
    const quadraticId = relation.coefficientParameterIds[1] ?? `factor:${edgeId}:quadratic-coefficient`;
    coefficientParameterIds.push(quadraticId);
    model.parameters = upsertParameter(model.parameters, model.parameters.find((item) => item.id === quadraticId) ?? {
      id: quadraticId,
      label: `${relation.sourceNodeId} → ${relation.targetNodeId} quadratic coefficient`,
      domain: { kind: "real" },
      initial: 0
    });
  }
  model.relations![edgeId] = {
    ...relation,
    basis: { kind, center: relation.basis.center },
    coefficientParameterIds
  };
  return materializeStatisticalModel(model);
}

export function removeStatisticalRelation(
  input: StatisticalModelIntent,
  edgeId: string
): StatisticalModelIntent {
  const model = materializeStatisticalModel(input);
  if (!model.relations?.[edgeId]) return model;
  delete model.relations[edgeId];
  return materializeStatisticalModel(model);
}
