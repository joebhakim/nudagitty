import { sigmoid } from "../stats/links";
import { distributionExpressions, logProbability, sampleDistribution } from "./distributions";
import type { EvaluationContext } from "./expression";
import { expressionParameterIds, expressionVariableIds } from "./expression";
import type { RandomSource } from "./math";
import { fingerprint } from "./math";
import type {
  DistributionSpec,
  ModelData,
  ModelIssue,
  ParameterDomain,
  ParameterSpec,
  ProbabilisticModel,
  RandomVariableSpec
} from "./types";

interface ParameterLayout {
  spec: ParameterSpec;
  size: number;
  offset: number;
  unconstrainedSize: number;
  fixed?: number[];
}

export interface CompiledProbabilisticModel {
  model: ProbabilisticModel;
  data: ModelData;
  issues: ModelIssue[];
  modelFingerprint: string;
  dataFingerprint: string;
  unconstrainedDimension: number;
  initialUnconstrained: number[];
  factorCounts: Record<string, number>;
  constrain(unconstrained: number[]): Record<string, number[]>;
  unconstrain(parameters: Record<string, number[]>): number[];
  logJacobian(unconstrained: number[]): number;
  logLikelihood(parameters: Record<string, number[]>): number;
  logPrior(parameters: Record<string, number[]>): number;
  logJoint(parameters: Record<string, number[]>): number;
  hasLatentVariables: boolean;
  latentSites: LatentSite[];
  initializeLatents(parameters: Record<string, number[]>, random: RandomSource): LatentState;
  logRowState(parameters: Record<string, number[]>, latents: LatentState, row: number): number;
  logJointState(parameters: Record<string, number[]>, latents: LatentState): number;
  observedValues(variableId: string): number[];
  simulate(parameters: Record<string, number[]>, random: RandomSource): Record<string, number[]>;
}

export type LatentState = Record<string, number[]>;

export interface LatentSite {
  variableId: string;
  row: number;
  support: "continuous" | "count" | { kind: "finite"; values: number[] };
}

function parameterSize(spec: ParameterSpec): number {
  return Math.max(1, Math.round(spec.size ?? 1));
}

function asValues(value: number | number[] | undefined, size: number, fallback: number): number[] {
  if (Array.isArray(value)) {
    if (value.length !== size) throw new Error(`Expected ${size} initial values, received ${value.length}.`);
    return value.slice();
  }
  if (typeof value === "number") return Array.from({ length: size }, () => value);
  return Array.from({ length: size }, () => fallback);
}

function defaultConstrained(domain: ParameterDomain, size: number): number[] {
  switch (domain.kind) {
    case "real": return Array.from({ length: size }, () => 0);
    case "positive": return Array.from({ length: size }, () => (domain.lower ?? 0) + 1);
    case "unit_interval": return Array.from({ length: size }, () => 0.5);
    case "bounded": return Array.from({ length: size }, () => (domain.lower + domain.upper) / 2);
    case "ordered": return Array.from({ length: size }, (_, index) => index);
    case "simplex": return Array.from({ length: size }, () => 1 / size);
  }
}

function clampProbability(value: number): number {
  return Math.min(1 - 1e-12, Math.max(1e-12, value));
}

function unconstrainValues(domain: ParameterDomain, values: number[]): number[] {
  switch (domain.kind) {
    case "real": return values.slice();
    case "positive": return values.map((value) => Math.log(Math.max(1e-12, value - (domain.lower ?? 0))));
    case "unit_interval": return values.map((value) => {
      const probability = clampProbability(value);
      return Math.log(probability / (1 - probability));
    });
    case "bounded": return values.map((value) => {
      const probability = clampProbability((value - domain.lower) / (domain.upper - domain.lower));
      return Math.log(probability / (1 - probability));
    });
    case "ordered": return values.map((value, index) => index === 0 ? value : Math.log(Math.max(1e-12, value - values[index - 1]!)));
    case "simplex": {
      const last = Math.max(1e-12, values.at(-1) ?? 1);
      return values.slice(0, -1).map((value) => Math.log(Math.max(1e-12, value) / last));
    }
  }
}

function constrainValues(domain: ParameterDomain, unconstrained: number[], size: number): number[] {
  switch (domain.kind) {
    case "real": return unconstrained.slice(0, size);
    case "positive": return unconstrained.slice(0, size).map((value) => (domain.lower ?? 0) + Math.exp(value));
    case "unit_interval": return unconstrained.slice(0, size).map(sigmoid);
    case "bounded": return unconstrained.slice(0, size).map((value) => domain.lower + (domain.upper - domain.lower) * sigmoid(value));
    case "ordered": {
      const output = [unconstrained[0] ?? 0];
      for (let index = 1; index < size; index += 1) output.push(output[index - 1]! + Math.exp(unconstrained[index] ?? 0));
      return output;
    }
    case "simplex": {
      if (size === 1) return [1];
      const logits = [...unconstrained.slice(0, size - 1), 0];
      const maximum = Math.max(...logits);
      const exponentials = logits.map((value) => Math.exp(value - maximum));
      const total = exponentials.reduce((sum, value) => sum + value, 0);
      return exponentials.map((value) => value / total);
    }
  }
}

function jacobian(domain: ParameterDomain, unconstrained: number[], constrained: number[]): number {
  switch (domain.kind) {
    case "real": return 0;
    case "positive": return unconstrained.reduce((sum, value) => sum + value, 0);
    case "unit_interval": return constrained.reduce((sum, value) => sum + Math.log(value) + Math.log1p(-value), 0);
    case "bounded": return constrained.reduce((sum, value) => {
      const probability = (value - domain.lower) / (domain.upper - domain.lower);
      return sum + Math.log(domain.upper - domain.lower) + Math.log(probability) + Math.log1p(-probability);
    }, 0);
    case "ordered": return unconstrained.slice(1).reduce((sum, value) => sum + value, 0);
    case "simplex": return constrained.reduce((sum, value) => sum + Math.log(value), 0);
  }
}

function distributionReferences(distribution: DistributionSpec): { parameters: Set<string>; variables: Set<string> } {
  const parameters = new Set<string>();
  const variables = new Set<string>();
  for (const expression of distributionExpressions(distribution)) {
    for (const id of expressionParameterIds(expression)) parameters.add(id);
    for (const id of expressionVariableIds(expression)) variables.add(id);
  }
  return { parameters, variables };
}

function topologicalVariables(variables: RandomVariableSpec[]): RandomVariableSpec[] {
  const byId = new Map(variables.map((variable) => [variable.id, variable]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const output: RandomVariableSpec[] = [];
  const visit = (variable: RandomVariableSpec) => {
    if (visited.has(variable.id)) return;
    if (visiting.has(variable.id)) throw new Error(`Statistical dependency cycle includes ${variable.id}.`);
    visiting.add(variable.id);
    for (const parent of variable.conditionalOn ?? []) {
      const found = byId.get(parent);
      if (found) visit(found);
    }
    visiting.delete(variable.id);
    visited.add(variable.id);
    output.push(variable);
  };
  variables.forEach(visit);
  return output;
}

function validateNormalizedModel(model: ProbabilisticModel, data: ModelData): ModelIssue[] {
  const issues: ModelIssue[] = [];
  if (model.defaultRows !== undefined && (!Number.isInteger(model.defaultRows) || model.defaultRows < 1)) {
    issues.push({ severity: "error", code: "invalid_default_rows", message: "defaultRows must be a positive integer." });
  }
  const parameterIds = new Set<string>();
  const variableIds = new Set<string>();
  for (const parameter of model.parameters) {
    if (parameterIds.has(parameter.id)) issues.push({ severity: "error", code: "duplicate_parameter", message: `Duplicate parameter id ${parameter.id}.`, path: `parameters.${parameter.id}` });
    parameterIds.add(parameter.id);
    const size = parameterSize(parameter);
    if (parameter.domain.kind === "simplex" && size < 2) issues.push({ severity: "error", code: "invalid_simplex", message: `Simplex ${parameter.id} needs at least two elements.` });
    if (parameter.domain.kind === "ordered" && size < 2) issues.push({ severity: "error", code: "invalid_ordered", message: `Ordered parameter ${parameter.id} needs at least two elements.` });
    if (parameter.domain.kind === "bounded" && !(parameter.domain.upper > parameter.domain.lower)) issues.push({ severity: "error", code: "invalid_bounds", message: `Parameter ${parameter.id} has invalid bounds.` });
    if (parameter.prior && parameter.prior.application !== "iid" && size > 1) issues.push({ severity: "error", code: "vector_prior_application", message: `Vector parameter ${parameter.id} must use an iid prior.` });
  }
  for (const variable of model.variables) {
    if (variableIds.has(variable.id)) issues.push({ severity: "error", code: "duplicate_variable", message: `Duplicate variable id ${variable.id}.`, path: `variables.${variable.id}` });
    variableIds.add(variable.id);
  }
  for (const parameter of model.parameters) {
    if (!parameter.prior) continue;
    const references = distributionReferences(parameter.prior.distribution);
    for (const id of references.parameters) if (!parameterIds.has(id)) issues.push({ severity: "error", code: "unknown_parameter", message: `Prior for ${parameter.id} references unknown parameter ${id}.` });
    for (const id of references.variables) issues.push({ severity: "error", code: "data_dependent_prior", message: `Prior for ${parameter.id} references row variable ${id}.` });
  }
  for (const variable of model.variables) {
    if ((variable.role === "input" || variable.role === "observed") && !variable.observation) issues.push({ severity: "error", code: "missing_observation", message: `${variable.id} must name a dataset column.` });
    if (variable.role !== "input" && !variable.distribution) issues.push({ severity: "error", code: "missing_distribution", message: `${variable.id} needs a distribution.` });
    if (variable.observation) {
      const dataset = data[variable.observation.datasetId];
      if (!dataset) issues.push({ severity: "error", code: "missing_dataset", message: `${variable.id} references missing dataset ${variable.observation.datasetId}.` });
      else if (!dataset.columns.includes(variable.observation.column)) issues.push({ severity: "error", code: "missing_column", message: `${variable.id} references missing column ${variable.observation.column}.` });
    }
    if (!variable.distribution) continue;
    const references = distributionReferences(variable.distribution);
    for (const id of references.parameters) if (!parameterIds.has(id)) issues.push({ severity: "error", code: "unknown_parameter", message: `${variable.id} references unknown parameter ${id}.` });
    for (const id of references.variables) if (!variableIds.has(id)) issues.push({ severity: "error", code: "unknown_variable", message: `${variable.id} references unknown variable ${id}.` });
    const declared = new Set(variable.conditionalOn ?? []);
    for (const id of references.variables) if (!declared.has(id)) issues.push({ severity: "warning", code: "undeclared_dependency", message: `${variable.id}'s equation uses ${id}; it was added to the compiled dependency graph.`, path: `variables.${variable.id}.conditionalOn` });
    if (variable.role === "observed" && variable.observation) {
      const dataset = data[variable.observation.datasetId];
      const targetIndex = dataset?.columns.indexOf(variable.observation.column) ?? -1;
      const parentIndexes: number[] = [];
      for (const parentId of variable.conditionalOn ?? []) {
        const parent = model.variables.find((candidate) => candidate.id === parentId);
        if (!parent?.observation && parent?.role !== "latent") {
          issues.push({ severity: "error", code: "unobserved_likelihood_parent", message: `${variable.id}'s likelihood needs ${parentId}, but that parent is not attached to row data.` });
        } else if (parent?.observation && parent.observation.datasetId !== variable.observation.datasetId) {
          issues.push({ severity: "error", code: "cross_plate_dependency", message: `${variable.id} and parent ${parentId} are on different datasets; an explicit join or group plate is required.` });
        } else if (parent?.observation && dataset) {
          parentIndexes.push(dataset.columns.indexOf(parent.observation.column));
        }
      }
      if (dataset && targetIndex >= 0 && !issues.some((issue) => issue.severity === "error" && issue.message.startsWith(`${variable.id}'s likelihood`))) {
        const completeRows = dataset.rows.filter((row) => Number.isFinite(row[targetIndex]) && parentIndexes.every((index) => index >= 0 && Number.isFinite(row[index]))).length;
        if (completeRows === 0) issues.push({ severity: "error", code: "no_complete_rows", message: `${variable.id}'s likelihood has no complete rows.` });
        else if (completeRows < dataset.rows.length) issues.push({ severity: "warning", code: "complete_case_factor", message: `${variable.id}'s likelihood uses ${completeRows} of ${dataset.rows.length} rows because its outcome or predictors are missing.` });
      }
    }
  }
  for (const assertion of model.causalAssertions ?? []) {
    if (!variableIds.has(assertion.cause) || !variableIds.has(assertion.effect)) issues.push({ severity: "error", code: "invalid_causal_assertion", message: `Causal assertion ${assertion.id} names an unknown variable.` });
  }
  const attachedDatasets = new Set(model.variables.flatMap((variable) => variable.observation ? [variable.observation.datasetId] : []));
  if (model.variables.some((variable) => variable.role === "latent") && !model.defaultDatasetId && attachedDatasets.size !== 1) {
    issues.push({ severity: "error", code: "ambiguous_latent_plate", message: "Row-latent variables require one explicit defaultDatasetId." });
  }
  if (!model.defaultDatasetId && attachedDatasets.size > 1 && model.variables.some((variable) => variable.role === "generated" && !variable.observation)) {
    issues.push({ severity: "error", code: "ambiguous_generated_plate", message: "Generated variables without observation bindings need defaultDatasetId when the model uses more than one dataset." });
  }
  try { topologicalVariables(model.variables); } catch (error) {
    issues.push({ severity: "error", code: "dependency_cycle", message: error instanceof Error ? error.message : String(error) });
  }
  return issues;
}

function completeDependencies(variable: RandomVariableSpec): string[] {
  const found = new Set(variable.conditionalOn ?? []);
  if (variable.distribution) {
    for (const expression of distributionExpressions(variable.distribution)) {
      for (const id of expressionVariableIds(expression)) found.add(id);
    }
  }
  return [...found];
}

/** Inspect backend support and model/data consistency without attempting inference. */
export function inspectProbabilisticModel(model: ProbabilisticModel, data: ModelData): ModelIssue[] {
  const normalized = { ...model, variables: model.variables.map((variable) => ({ ...variable, conditionalOn: completeDependencies(variable) })) };
  return validateNormalizedModel(normalized, data);
}

export function compileProbabilisticModel(model: ProbabilisticModel, data: ModelData): CompiledProbabilisticModel {
  const normalizedVariables = model.variables.map((variable) => ({ ...variable, conditionalOn: completeDependencies(variable) }));
  const normalizedModel = { ...model, variables: normalizedVariables };
  const issues = validateNormalizedModel(normalizedModel, data);
  if (issues.some((issue) => issue.severity === "error")) {
    throw new Error(`Cannot compile probabilistic model:\n${issues.filter((issue) => issue.severity === "error").map((issue) => `- ${issue.message}`).join("\n")}`);
  }

  let offset = 0;
  const layouts: ParameterLayout[] = normalizedModel.parameters.map((spec) => {
    const size = parameterSize(spec);
    const fixed = spec.fixed === undefined ? undefined : asValues(spec.fixed, size, 0);
    const unconstrainedSize = fixed ? 0 : spec.domain.kind === "simplex" ? size - 1 : size;
    const layout = { spec, size, offset, unconstrainedSize, ...(fixed ? { fixed } : {}) };
    offset += unconstrainedSize;
    return layout;
  });

  const initialUnconstrained = layouts.flatMap((layout) => {
    if (layout.fixed) return [];
    const defaults = defaultConstrained(layout.spec.domain, layout.size);
    const initial = layout.spec.initial === undefined ? defaults : asValues(layout.spec.initial, layout.size, defaults[0] ?? 0);
    return unconstrainValues(layout.spec.domain, initial);
  });

  const constrain = (unconstrained: number[]) => {
    if (unconstrained.length !== offset) throw new Error(`Expected ${offset} unconstrained values, received ${unconstrained.length}.`);
    const parameters: Record<string, number[]> = {};
    for (const layout of layouts) {
      parameters[layout.spec.id] = layout.fixed?.slice()
        ?? constrainValues(layout.spec.domain, unconstrained.slice(layout.offset, layout.offset + layout.unconstrainedSize), layout.size);
    }
    return parameters;
  };

  const unconstrain = (parameters: Record<string, number[]>) => layouts.flatMap((layout) => {
    if (layout.fixed) return [];
    const values = parameters[layout.spec.id];
    if (!values || values.length !== layout.size) throw new Error(`Missing parameter value for ${layout.spec.id}.`);
    return unconstrainValues(layout.spec.domain, values);
  });

  const logJacobian = (unconstrained: number[]) => layouts.reduce((sum, layout) => {
    if (layout.fixed) return sum;
    const slice = unconstrained.slice(layout.offset, layout.offset + layout.unconstrainedSize);
    return sum + jacobian(layout.spec.domain, slice, constrainValues(layout.spec.domain, slice, layout.size));
  }, 0);

  const variableById = new Map(normalizedVariables.map((variable) => [variable.id, variable]));
  const ordered = topologicalVariables(normalizedVariables);
  const columnIndex = new Map<string, number>();
  for (const variable of normalizedVariables) {
    if (!variable.observation) continue;
    const dataset = data[variable.observation.datasetId]!;
    columnIndex.set(variable.id, dataset.columns.indexOf(variable.observation.column));
  }

  const contextForRow = (datasetId: string, row: number[], parameters: Record<string, number[]>, includeModeled: boolean): EvaluationContext => {
    const variables: Record<string, number> = {};
    for (const variable of normalizedVariables) {
      if (!variable.observation || variable.observation.datasetId !== datasetId) continue;
      if (!includeModeled && variable.role !== "input") continue;
      const value = row[columnIndex.get(variable.id)!];
      if (value !== undefined) variables[variable.id] = value;
    }
    return { parameters, variables };
  };

  const factorCounts: Record<string, number> = {};
  for (const variable of normalizedVariables) {
    if (variable.role !== "observed" || !variable.observation) continue;
    const dataset = data[variable.observation.datasetId]!;
    factorCounts[variable.id] = dataset.rows.filter((row) => {
      const context = contextForRow(variable.observation!.datasetId, row, {}, true);
      return Number.isFinite(context.variables[variable.id])
        && (variable.conditionalOn ?? []).every((parent) => Number.isFinite(context.variables[parent]));
    }).length;
  }

  const logLikelihood = (parameters: Record<string, number[]>) => {
    let total = 0;
    for (const variable of normalizedVariables) {
      if (variable.role !== "observed" || !variable.observation || !variable.distribution) continue;
      const dataset = data[variable.observation.datasetId]!;
      for (const row of dataset.rows) {
        const context = contextForRow(variable.observation.datasetId, row, parameters, true);
        const value = context.variables[variable.id];
        if (!Number.isFinite(value) || !(variable.conditionalOn ?? []).every((parent) => Number.isFinite(context.variables[parent]))) continue;
        total += logProbability(variable.distribution, value!, context);
        if (!Number.isFinite(total)) return Number.NEGATIVE_INFINITY;
      }
    }
    return total;
  };

  const logPrior = (parameters: Record<string, number[]>) => {
    let total = 0;
    const context: EvaluationContext = { parameters, variables: {} };
    for (const layout of layouts) {
      const prior = layout.spec.prior;
      if (!prior) continue;
      const values = parameters[layout.spec.id]!;
      const targets = prior.application === "iid" ? values : values.slice(0, 1);
      for (const value of targets) total += logProbability(prior.distribution, value, context);
      if (!Number.isFinite(total)) return Number.NEGATIVE_INFINITY;
    }
    return total;
  };

  const latentVariables = ordered.filter((variable) => variable.role === "latent");
  const latentDatasetId = normalizedModel.defaultDatasetId
    ?? [...new Set(normalizedVariables.flatMap((variable) => variable.observation ? [variable.observation.datasetId] : []))][0];
  const latentDataset = latentDatasetId ? data[latentDatasetId] : undefined;
  const latentRowCount = latentVariables.length > 0 ? latentDataset?.rows.length ?? normalizedModel.defaultRows ?? 1 : 0;
  const supportOf = (variable: RandomVariableSpec): LatentSite["support"] => {
    if (variable.distribution?.family === "bernoulli") return { kind: "finite", values: [0, 1] };
    if (variable.distribution?.family === "categorical") {
      return { kind: "finite", values: variable.distribution.probabilities.map((_, index) => index) };
    }
    if (variable.distribution?.family === "poisson") return "count";
    return "continuous";
  };
  const latentSites: LatentSite[] = latentVariables.flatMap((variable) =>
    Array.from({ length: latentRowCount }, (_, row) => ({ variableId: variable.id, row, support: supportOf(variable) })));

  const initializeLatents = (parameters: Record<string, number[]>, random: RandomSource): LatentState => {
    const state: LatentState = Object.fromEntries(latentVariables.map((variable) => [variable.id, []]));
    for (let rowIndex = 0; rowIndex < latentRowCount; rowIndex += 1) {
      const row = latentDataset?.rows[rowIndex] ?? [];
      const context = contextForRow(latentDatasetId ?? "__generated__", row, parameters, true);
      for (const variable of ordered) {
        if (variable.role !== "latent" || !variable.distribution) continue;
        const value = sampleDistribution(variable.distribution, context, random);
        context.variables[variable.id] = value;
        state[variable.id]!.push(value);
      }
    }
    return state;
  };

  const logRowState = (parameters: Record<string, number[]>, latents: LatentState, rowIndex: number) => {
    const row = latentDataset?.rows[rowIndex] ?? [];
    const context = contextForRow(latentDatasetId ?? "__generated__", row, parameters, true);
    for (const variable of latentVariables) {
      const value = latents[variable.id]?.[rowIndex];
      if (!Number.isFinite(value)) return Number.NEGATIVE_INFINITY;
      context.variables[variable.id] = value!;
    }
    let total = 0;
    for (const variable of ordered) {
      if ((variable.role !== "observed" && variable.role !== "latent") || !variable.distribution) continue;
      const value = context.variables[variable.id];
      if (!Number.isFinite(value)) continue;
      if (!(variable.conditionalOn ?? []).every((parent) => Number.isFinite(context.variables[parent]))) {
        return Number.NEGATIVE_INFINITY;
      }
      total += logProbability(variable.distribution, value!, context);
      if (!Number.isFinite(total)) return Number.NEGATIVE_INFINITY;
    }
    return total;
  };

  const logJointState = (parameters: Record<string, number[]>, latents: LatentState) => {
    if (latentVariables.length === 0) return logPrior(parameters) + logLikelihood(parameters);
    let total = logPrior(parameters);
    for (let rowIndex = 0; rowIndex < latentRowCount; rowIndex += 1) {
      total += logRowState(parameters, latents, rowIndex);
      if (!Number.isFinite(total)) return Number.NEGATIVE_INFINITY;
    }
    return total;
  };

  const observedValues = (variableId: string) => {
    const variable = variableById.get(variableId);
    if (!variable?.observation) return [];
    const dataset = data[variable.observation.datasetId]!;
    const index = columnIndex.get(variableId)!;
    return dataset.rows.map((row) => row[index]!).filter(Number.isFinite);
  };

  const simulate = (parameters: Record<string, number[]>, random: RandomSource) => {
    const output: Record<string, number[]> = Object.fromEntries(normalizedVariables.map((variable) => [variable.id, []]));
    const datasetIds = new Set<string>([
      ...normalizedVariables.flatMap((variable) => variable.observation ? [variable.observation.datasetId] : []),
      ...(normalizedModel.defaultDatasetId ? [normalizedModel.defaultDatasetId] : [])
    ]);
    if (datasetIds.size === 0) datasetIds.add("__generated__");
    const generatedDatasetId = normalizedModel.defaultDatasetId ?? (datasetIds.size === 1 ? [...datasetIds][0] : undefined);
    for (const datasetId of datasetIds) {
      const dataset = data[datasetId] ?? (datasetId === generatedDatasetId
        ? { name: "Generated rows", source: "model", columns: [], rows: Array.from({ length: normalizedModel.defaultRows ?? 1 }, () => []), covariates: [] }
        : undefined);
      if (!dataset) continue;
      for (const row of dataset.rows) {
        const context = contextForRow(datasetId, row, parameters, false);
        for (const variable of ordered) {
          const belongsHere = variable.observation?.datasetId === datasetId
            || (!variable.observation && generatedDatasetId === datasetId);
          if (!belongsHere) continue;
          if (variable.role === "input") {
            const value = context.variables[variable.id];
            if (Number.isFinite(value)) output[variable.id]!.push(value!);
          } else if (variable.distribution && (variable.conditionalOn ?? []).every((parent) => Number.isFinite(context.variables[parent]))) {
            const value = sampleDistribution(variable.distribution, context, random);
            context.variables[variable.id] = value;
            output[variable.id]!.push(value);
          }
        }
      }
    }
    return output;
  };

  const usedData = Object.fromEntries([...new Set(normalizedVariables.flatMap((variable) => variable.observation ? [variable.observation.datasetId] : []))]
    .map((datasetId) => [datasetId, data[datasetId]]));

  return {
    model: normalizedModel,
    data,
    issues,
    modelFingerprint: fingerprint(normalizedModel),
    dataFingerprint: fingerprint(usedData),
    unconstrainedDimension: offset,
    initialUnconstrained,
    factorCounts,
    constrain,
    unconstrain,
    logJacobian,
    logLikelihood,
    logPrior,
    logJoint: (parameters) => logLikelihood(parameters) + logPrior(parameters),
    hasLatentVariables: latentVariables.length > 0,
    latentSites,
    initializeLatents,
    logRowState,
    logJointState,
    observedValues,
    simulate
  };
}
