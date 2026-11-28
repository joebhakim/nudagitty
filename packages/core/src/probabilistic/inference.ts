import { conditionalRegressionMle } from "./conditionalRegression";
import { gaussianMeasurementLikelihood } from "./gaussianMeasurement";
import { compileProbabilisticModel } from "./compiler";
import type { CompiledProbabilisticModel } from "./compiler";
import { createRandomSource, fingerprint, mean, quantile, sampleVariance } from "./math";
import type {
  InferencePlan,
  InferenceRequest,
  InferenceResponse,
  InferenceRun,
  LatentEstimate,
  ParameterDraw,
  ParameterEstimate,
  PredictiveResult
} from "./types";

interface OptimizerResult {
  point: number[];
  value: number;
  iterations: number;
  converged: boolean;
}

function distance(left: number[], right: number[]): number {
  return Math.sqrt(left.reduce((sum, value, index) => sum + (value - right[index]!) ** 2, 0));
}

function nelderMead(objective: (point: number[]) => number, initial: number[], maxIterations: number, tolerance: number): OptimizerResult {
  if (initial.length === 0) return { point: [], value: objective([]), iterations: 0, converged: true };
  const size = initial.length;
  let simplex = [initial.slice(), ...initial.map((_, dimension) => initial.map((value, index) => value + (index === dimension ? 0.2 + Math.abs(value) * 0.05 : 0)))];
  let values = simplex.map(objective);
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const order = values.map((value, index) => ({ value, point: simplex[index]! })).sort((left, right) => left.value - right.value);
    simplex = order.map((entry) => entry.point);
    values = order.map((entry) => entry.value);
    const spread = Math.max(...values) - Math.min(...values);
    const diameter = Math.max(...simplex.slice(1).map((point) => distance(point, simplex[0]!)));
    if (spread < tolerance && diameter < Math.sqrt(tolerance)) return { point: simplex[0]!, value: values[0]!, iterations: iteration, converged: true };
    const centroid = Array.from({ length: size }, (_, dimension) => simplex.slice(0, size).reduce((sum, point) => sum + point[dimension]!, 0) / size);
    const worst = simplex[size]!;
    const reflect = centroid.map((value, index) => value + (value - worst[index]!));
    const reflectValue = objective(reflect);
    if (reflectValue < values[0]!) {
      const expand = centroid.map((value, index) => value + 2 * (reflect[index]! - value));
      const expandValue = objective(expand);
      simplex[size] = expandValue < reflectValue ? expand : reflect;
      values[size] = Math.min(expandValue, reflectValue);
    } else if (reflectValue < values[size - 1]!) {
      simplex[size] = reflect;
      values[size] = reflectValue;
    } else {
      const outside = reflectValue < values[size]!;
      const contract = centroid.map((value, index) => outside
        ? value + 0.5 * (reflect[index]! - value)
        : value + 0.5 * (worst[index]! - value));
      const contractValue = objective(contract);
      if (contractValue < (outside ? reflectValue : values[size]!)) {
        simplex[size] = contract;
        values[size] = contractValue;
      } else {
        for (let index = 1; index < simplex.length; index += 1) {
          simplex[index] = simplex[0]!.map((value, dimension) => value + 0.5 * (simplex[index]![dimension]! - value));
          values[index] = objective(simplex[index]!);
        }
      }
    }
  }
  const best = values.reduce((bestIndex, value, index) => value < values[bestIndex]! ? index : bestIndex, 0);
  return { point: simplex[best]!, value: values[best]!, iterations: maxIterations, converged: false };
}

function optimize(compiled: CompiledProbabilisticModel, plan: InferencePlan, includePrior: boolean): OptimizerResult {
  const random = createRandomSource(plan.seed);
  const maxIterations = plan.optimization?.maxIterations ?? 2_000;
  const tolerance = plan.optimization?.tolerance ?? 1e-8;
  const starts = Math.max(1, plan.optimization?.starts ?? 3);
  const score = (unconstrained: number[]) => {
    const parameters = compiled.constrain(unconstrained);
    const value = includePrior ? compiled.logJoint(parameters) : compiled.logLikelihood(parameters);
    return Number.isFinite(value) ? -value : 1e100;
  };
  let best: OptimizerResult | undefined;
  for (let start = 0; start < starts; start += 1) {
    const initial = compiled.initialUnconstrained.map((value) => start === 0 ? value : value + random.normal() * 0.75);
    const result = nelderMead(score, initial, maxIterations, tolerance);
    if (!best || result.value < best.value) best = result;
  }
  return best!;
}

function invertMatrix(matrix: number[][]): number[][] | undefined {
  const size = matrix.length;
  const augmented = matrix.map((row, index) => [...row, ...Array.from({ length: size }, (_, column) => index === column ? 1 : 0)]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) if (Math.abs(augmented[row]![column]!) > Math.abs(augmented[pivot]![column]!)) pivot = row;
    if (Math.abs(augmented[pivot]![column]!) < 1e-10) return undefined;
    [augmented[column], augmented[pivot]] = [augmented[pivot]!, augmented[column]!];
    const scale = augmented[column]![column]!;
    augmented[column] = augmented[column]!.map((value) => value / scale);
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const multiplier = augmented[row]![column]!;
      augmented[row] = augmented[row]!.map((value, index) => value - multiplier * augmented[column]![index]!);
    }
  }
  return augmented.map((row) => row.slice(size));
}

function approximateCovariance(objective: (point: number[]) => number, point: number[]): number[][] | undefined {
  const size = point.length;
  if (size === 0 || size > 40) return undefined;
  const steps = point.map((value) => 1e-4 * Math.max(1, Math.abs(value)));
  const center = objective(point);
  const hessian = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
  for (let row = 0; row < size; row += 1) {
    const plus = point.slice(); plus[row] = plus[row]! + steps[row]!;
    const minus = point.slice(); minus[row] = minus[row]! - steps[row]!;
    hessian[row]![row] = (objective(plus) - 2 * center + objective(minus)) / (steps[row]! ** 2);
    for (let column = row + 1; column < size; column += 1) {
      const pp = point.slice(); pp[row] = pp[row]! + steps[row]!; pp[column] = pp[column]! + steps[column]!;
      const pm = point.slice(); pm[row] = pm[row]! + steps[row]!; pm[column] = pm[column]! - steps[column]!;
      const mp = point.slice(); mp[row] = mp[row]! - steps[row]!; mp[column] = mp[column]! + steps[column]!;
      const mm = point.slice(); mm[row] = mm[row]! - steps[row]!; mm[column] = mm[column]! - steps[column]!;
      const value = (objective(pp) - objective(pm) - objective(mp) + objective(mm)) / (4 * steps[row]! * steps[column]!);
      hessian[row]![column] = value;
      hessian[column]![row] = value;
    }
  }
  return invertMatrix(hessian);
}

function flattenParameters(parameters: Record<string, number[]>): Array<{ parameterId: string; index: number; label: string; value: number }> {
  return Object.entries(parameters).flatMap(([parameterId, values]) => values.map((value, index) => ({
    parameterId,
    index,
    label: values.length === 1 ? parameterId : `${parameterId}[${index + 1}]`,
    value
  })));
}

function optimizerEstimates(compiled: CompiledProbabilisticModel, result: OptimizerResult, includePrior: boolean): ParameterEstimate[] {
  const parameters = compiled.constrain(result.point);
  const objective = (point: number[]) => {
    const constrained = compiled.constrain(point);
    const score = includePrior ? compiled.logJoint(constrained) : compiled.logLikelihood(constrained);
    return -score;
  };
  const covariance = approximateCovariance(objective, result.point);
  const base = flattenParameters(parameters);
  if (!covariance) return base;
  return base.map((entry) => {
    const epsilon = 1e-5;
    const gradient = result.point.map((_, dimension) => {
      const plus = result.point.slice(); plus[dimension] = plus[dimension]! + epsilon;
      const minus = result.point.slice(); minus[dimension] = minus[dimension]! - epsilon;
      return (compiled.constrain(plus)[entry.parameterId]![entry.index]! - compiled.constrain(minus)[entry.parameterId]![entry.index]!) / (2 * epsilon);
    });
    const variance = gradient.reduce((sum, left, row) => sum + left * gradient.reduce((inner, right, column) => inner + covariance[row]![column]! * right, 0), 0);
    return { ...entry, ...(variance >= 0 && Number.isFinite(variance) ? { standardDeviation: Math.sqrt(variance) } : {}) };
  });
}

function rHat(chains: number[][]): number | undefined {
  if (chains.length < 2 || chains.some((chain) => chain.length < 4)) return undefined;
  const length = Math.min(...chains.map((chain) => chain.length));
  const trimmed = chains.map((chain) => chain.slice(0, length));
  const chainMeans = trimmed.map(mean);
  const between = length * sampleVariance(chainMeans);
  const within = mean(trimmed.map(sampleVariance));
  if (!(within > 0)) return 1;
  const variance = ((length - 1) / length) * within + between / length;
  return Math.sqrt(variance / within);
}

function effectiveSampleSize(chains: number[][]): number | undefined {
  if (chains.length === 0 || chains.some((chain) => chain.length < 4)) return undefined;
  const length = Math.min(...chains.map((chain) => chain.length));
  const centered = chains.map((chain) => {
    const values = chain.slice(0, length);
    const center = mean(values);
    return values.map((value) => value - center);
  });
  const variance = mean(centered.flatMap((chain) => chain.map((value) => value * value)));
  if (!(variance > 0)) return chains.length * length;
  let correlationSum = 0;
  for (let lag = 1; lag < Math.min(length - 1, 1_000); lag += 1) {
    const covariance = mean(centered.flatMap((chain) => chain.slice(0, length - lag).map((value, index) => value * chain[index + lag]!)));
    const correlation = covariance / variance;
    if (lag > 1 && correlation <= 0) break;
    correlationSum += Math.max(0, correlation);
  }
  return Math.min(chains.length * length, (chains.length * length) / (1 + 2 * correlationSum));
}

function posteriorEstimates(draws: ParameterDraw[]): ParameterEstimate[] {
  if (draws.length === 0) return [];
  const chains = [...new Set(draws.map((draw) => draw.chain))];
  return flattenParameters(draws[0]!.values).map(({ parameterId, index, label }) => {
    const byChain = chains.map((chain) => draws.filter((draw) => draw.chain === chain).map((draw) => draw.values[parameterId]![index]!));
    const values = byChain.flat().sort((left, right) => left - right);
    return {
      parameterId,
      index,
      label,
      value: mean(values),
      standardDeviation: Math.sqrt(sampleVariance(values)),
      median: quantile(values, 0.5),
      lower90: quantile(values, 0.05),
      upper90: quantile(values, 0.95),
      effectiveSampleSize: effectiveSampleSize(byChain),
      rHat: rHat(byChain)
    };
  });
}

function samplePosterior(compiled: CompiledProbabilisticModel, plan: InferencePlan): {
  draws: ParameterDraw[];
  acceptanceRate: number;
  iterations: number;
  warnings: string[];
  latentSummaries?: LatentEstimate[];
  latentTrajectories?: Record<string, number[][]>;
} {
  if (compiled.hasLatentVariables) return sampleLatentPosterior(compiled, plan);
  if (compiled.unconstrainedDimension === 0) return { draws: [], acceptanceRate: 1, iterations: 0, warnings: ["The model has no free parameters."] };
  const chains = Math.max(1, plan.sampling?.chains ?? 4);
  const warmup = Math.max(0, plan.sampling?.warmup ?? 500);
  const wanted = Math.max(1, plan.sampling?.draws ?? 1_000);
  const thin = Math.max(1, plan.sampling?.thin ?? 1);
  const map = optimize(compiled, { ...plan, optimization: { ...plan.optimization, starts: 1 } }, true);
  const draws: ParameterDraw[] = [];
  let acceptedTotal = 0;
  let proposedTotal = 0;
  for (let chain = 0; chain < chains; chain += 1) {
    const random = createRandomSource(plan.seed + chain * 1_000_003);
    let point = map.point.map((value) => value + random.normal() * 0.1);
    const target = (candidate: number[]) => {
      const value = compiled.logJoint(compiled.constrain(candidate)) + compiled.logJacobian(candidate);
      return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
    };
    let score = target(point);
    let scale = (plan.sampling?.stepScale ?? 0.35) / Math.sqrt(compiled.unconstrainedDimension);
    let acceptedWindow = 0;
    const totalIterations = warmup + wanted * thin;
    let kept = 0;
    for (let iteration = 0; iteration < totalIterations; iteration += 1) {
      const proposal = point.map((value) => value + random.normal() * scale);
      const proposalScore = target(proposal);
      const accepted = Math.log(Math.max(Number.MIN_VALUE, random.uniform())) < proposalScore - score;
      proposedTotal += 1;
      if (accepted) {
        point = proposal;
        score = proposalScore;
        acceptedTotal += 1;
        acceptedWindow += 1;
      }
      if (iteration < warmup && (iteration + 1) % 25 === 0) {
        const targetAcceptance = compiled.unconstrainedDimension === 1 ? 0.44 : 0.234;
        scale *= Math.exp(Math.max(-0.5, Math.min(0.5, acceptedWindow / 25 - targetAcceptance)));
        acceptedWindow = 0;
      }
      if (iteration >= warmup && (iteration - warmup) % thin === 0) {
        draws.push({ chain, iteration: kept, values: compiled.constrain(point) });
        kept += 1;
      }
    }
  }
  const acceptanceRate = proposedTotal === 0 ? 0 : acceptedTotal / proposedTotal;
  const warnings: string[] = [];
  if (acceptanceRate < 0.1 || acceptanceRate > 0.7) warnings.push(`Metropolis acceptance rate ${acceptanceRate.toFixed(2)} is outside the useful range; rerun with a different step scale.`);
  return { draws, acceptanceRate, iterations: chains * (warmup + wanted * thin), warnings };
}

function sampleLatentPosterior(compiled: CompiledProbabilisticModel, plan: InferencePlan): {
  draws: ParameterDraw[];
  acceptanceRate: number;
  iterations: number;
  warnings: string[];
  latentSummaries: LatentEstimate[];
  latentTrajectories?: Record<string, number[][]>;
} {
  const chains = Math.max(1, plan.sampling?.chains ?? 4);
  const warmup = Math.max(0, plan.sampling?.warmup ?? 500);
  const wanted = Math.max(1, plan.sampling?.draws ?? 1_000);
  const thin = Math.max(1, plan.sampling?.thin ?? 1);
  const draws: ParameterDraw[] = [];
  const traces = new Map<string, number[]>();
  let acceptedParameters = 0;
  let proposedParameters = 0;
  for (let chain = 0; chain < chains; chain += 1) {
    const random = createRandomSource(plan.seed + chain * 1_000_003);
    let point = compiled.initialUnconstrained.map((value) => value + random.normal() * 0.05);
    let parameters = compiled.constrain(point);
    const latents = compiled.initializeLatents(parameters, random);
    let score = compiled.logJointState(parameters, latents) + compiled.logJacobian(point);
    let parameterScale = (plan.sampling?.stepScale ?? 0.25) / Math.sqrt(Math.max(1, compiled.unconstrainedDimension));
    let acceptedWindow = 0;
    const siteScales = new Map(compiled.latentSites.map((site) => {
      const value = latents[site.variableId]?.[site.row] ?? 0;
      return [`${site.variableId}:${site.row}`, Math.max(0.1, Math.abs(value) * 0.2)];
    }));
    const totalIterations = warmup + wanted * thin;
    let kept = 0;
    for (let iteration = 0; iteration < totalIterations; iteration += 1) {
      if (compiled.unconstrainedDimension > 0) {
        const proposal = point.map((value) => value + random.normal() * parameterScale);
        const proposalParameters = compiled.constrain(proposal);
        const proposalScore = compiled.logJointState(proposalParameters, latents) + compiled.logJacobian(proposal);
        const accepted = Math.log(Math.max(Number.MIN_VALUE, random.uniform())) < proposalScore - score;
        proposedParameters += 1;
        if (accepted) {
          point = proposal;
          parameters = proposalParameters;
          score = proposalScore;
          acceptedParameters += 1;
          acceptedWindow += 1;
        }
      }

      for (const site of compiled.latentSites) {
        const values = latents[site.variableId]!;
        const current = values[site.row]!;
        const oldRowScore = compiled.logRowState(parameters, latents, site.row);
        if (typeof site.support === "object") {
          const candidateScores = site.support.values.map((candidate) => {
            values[site.row] = candidate;
            return compiled.logRowState(parameters, latents, site.row);
          });
          const maximum = Math.max(...candidateScores);
          const weights = candidateScores.map((candidate) => Number.isFinite(candidate) ? Math.exp(candidate - maximum) : 0);
          const threshold = random.uniform() * weights.reduce((sum, weight) => sum + weight, 0);
          let cumulative = 0;
          let chosen = current;
          for (let index = 0; index < weights.length; index += 1) {
            cumulative += weights[index]!;
            if (threshold <= cumulative) { chosen = site.support.values[index]!; break; }
          }
          values[site.row] = chosen;
          const newRowScore = compiled.logRowState(parameters, latents, site.row);
          score += newRowScore - oldRowScore;
        } else {
          const proposal = site.support === "count"
            ? current === 0 ? (random.uniform() < 0.5 ? 0 : 1) : current + (random.uniform() < 0.5 ? -1 : 1)
            : current + random.normal() * siteScales.get(`${site.variableId}:${site.row}`)!;
          values[site.row] = proposal;
          const newRowScore = compiled.logRowState(parameters, latents, site.row);
          const accepted = Math.log(Math.max(Number.MIN_VALUE, random.uniform())) < newRowScore - oldRowScore;
          if (accepted) score += newRowScore - oldRowScore;
          else values[site.row] = current;
        }
      }

      if (compiled.unconstrainedDimension > 0 && iteration < warmup && (iteration + 1) % 25 === 0) {
        const targetAcceptance = compiled.unconstrainedDimension === 1 ? 0.44 : 0.234;
        parameterScale *= Math.exp(Math.max(-0.5, Math.min(0.5, acceptedWindow / 25 - targetAcceptance)));
        acceptedWindow = 0;
      }
      if (iteration >= warmup && (iteration - warmup) % thin === 0) {
        draws.push({ chain, iteration: kept, values: structuredClone(parameters) });
        for (const site of compiled.latentSites) {
          const key = `${site.variableId}:${site.row}`;
          const values = traces.get(key) ?? [];
          values.push(latents[site.variableId]![site.row]!);
          traces.set(key, values);
        }
        kept += 1;
      }
    }
  }
  const latentSummaries: LatentEstimate[] = compiled.latentSites.map((site) => {
    const values = (traces.get(`${site.variableId}:${site.row}`) ?? []).slice().sort((left, right) => left - right);
    return {
      variableId: site.variableId,
      row: site.row,
      mean: mean(values),
      standardDeviation: Math.sqrt(sampleVariance(values)),
      lower90: quantile(values, 0.05),
      upper90: quantile(values, 0.95)
    };
  });
  const acceptanceRate = proposedParameters === 0 ? 1 : acceptedParameters / proposedParameters;
  const warnings = ["Row-latent inference uses the reference blocked Metropolis backend; inspect mixing before scientific use."];
  if (proposedParameters > 0 && (acceptanceRate < 0.1 || acceptanceRate > 0.7)) {
    warnings.push(`Parameter-block acceptance rate ${acceptanceRate.toFixed(2)} is outside the useful range.`);
  }
  const latentTrajectories = plan.latentRetention === "all"
    ? Object.fromEntries([...new Set(compiled.latentSites.map((site) => site.variableId))].map((variableId) => [
      variableId,
      compiled.latentSites.filter((site) => site.variableId === variableId)
        .map((site) => traces.get(`${site.variableId}:${site.row}`) ?? [])
    ]))
    : undefined;
  return {
    draws,
    acceptanceRate,
    iterations: chains * (warmup + wanted * thin),
    warnings,
    latentSummaries,
    ...(latentTrajectories ? { latentTrajectories } : {})
  };
}

export function generatePredictiveCheck(
  compiled: CompiledProbabilisticModel,
  run: InferenceRun,
  variableIds: string[],
  drawCount: number,
  seed: number
): PredictiveResult {
  const random = createRandomSource(seed);
  const parameterDraws = run.draws.length > 0 ? run.draws : [{ chain: 0, iteration: 0, values: run.point }];
  const series = variableIds.map((variableId) => ({
    variableId,
    observed: compiled.observedValues(variableId),
    replicated: [] as number[][],
    replicatedMeans: [] as number[]
  }));
  for (let draw = 0; draw < drawCount; draw += 1) {
    const parameters = parameterDraws[Math.floor(random.uniform() * parameterDraws.length)]!.values;
    const generated = compiled.simulate(parameters, random);
    for (const entry of series) {
      const values = generated[entry.variableId] ?? [];
      entry.replicated.push(values);
      entry.replicatedMeans.push(mean(values));
    }
  }
  return {
    runId: run.id,
    seed,
    kind: run.draws.length > 0 ? "posterior_predictive" : "plug_in_predictive",
    series: series.map((entry) => ({ ...entry, ...(entry.observed.length > 0 ? { observedMean: mean(entry.observed) } : {}) }))
  };
}

export function runInference(request: InferenceRequest, now = new Date()): InferenceResponse {
  const compiled = compileProbabilisticModel(request.model, request.data);
  const marginal = compiled.hasLatentVariables ? gaussianMeasurementLikelihood(request.model, request.data) : null;
  if (compiled.hasLatentVariables && !marginal && request.plan.method !== "metropolis") {
    throw new Error("MLE/MAP for non-marginalized row-latent variables is not implemented. Use posterior sampling or express an analytically marginalized distribution.");
  }
  const createdAt = now.toISOString();
  const warnings = compiled.issues.filter((issue) => issue.severity === "warning").map((issue) => issue.message);
  let estimates: ParameterEstimate[];
  let point: Record<string, number[]>;
  let draws: ParameterDraw[] = [];
  let iterations = 0;
  let converged = true;
  let objective: number | undefined;
  let acceptanceRate: number | undefined;
  let latentSummaries: LatentEstimate[] | undefined;
  let latentTrajectories: Record<string, number[][]> | undefined;
  if (request.plan.method === "metropolis") {
    const posterior = samplePosterior(compiled, request.plan);
    draws = posterior.draws;
    estimates = posteriorEstimates(draws);
    point = Object.fromEntries(request.model.parameters.map((parameter) => {
      const entries = estimates.filter((estimate) => estimate.parameterId === parameter.id).sort((left, right) => left.index - right.index);
      return [parameter.id, entries.length > 0 ? entries.map((entry) => entry.value) : compiled.constrain(compiled.initialUnconstrained)[parameter.id]!];
    }));
    iterations = posterior.iterations;
    acceptanceRate = posterior.acceptanceRate;
    warnings.push(...posterior.warnings);
    latentSummaries = posterior.latentSummaries;
    latentTrajectories = posterior.latentTrajectories;
    const worstRHat = Math.max(...estimates.map((estimate) => estimate.rHat ?? 1));
    if (worstRHat > 1.05) warnings.push(`At least one parameter has R-hat ${worstRHat.toFixed(2)}; the chains may not have mixed.`);
    converged = worstRHat <= 1.1;
  } else {
    const includePrior = request.plan.method === "map";
    const optimizerModel = marginal ? { ...compiled, logLikelihood: marginal.logLikelihood,
      logJoint: (parameters: Record<string, number[]>) => marginal.logLikelihood(parameters) + compiled.logPrior(parameters) } : compiled;
    const exact = !includePrior && !marginal ? conditionalRegressionMle(request.model, request.data) : null;
    const optimized = exact
      ? { point: compiled.unconstrain(exact), value: -compiled.logLikelihood(exact), iterations: 0, converged: true }
      : optimize(optimizerModel, request.plan, includePrior);
    point = compiled.constrain(optimized.point);
    estimates = optimizerEstimates(optimizerModel, optimized, includePrior);
    if (marginal) {
      latentSummaries = marginal.latentSummaries(point);
      warnings.push("Latent intervals condition on the fitted parameters; parameter uncertainty is not included.");
    }
    iterations = optimized.iterations;
    converged = optimized.converged;
    objective = -optimized.value;
    if (!optimized.converged) throw new Error("The optimizer did not converge. No fitted parameters were activated.");
    if (includePrior && request.model.parameters.some((parameter) => parameter.fixed === undefined && !parameter.prior)) warnings.push("MAP used an implicit flat prior for at least one free parameter.");
  }
  const completedAt = new Date(Math.max(now.getTime(), Date.now())).toISOString();
  const id = `run-${fingerprint({ model: compiled.modelFingerprint, data: compiled.dataFingerprint, plan: request.plan, createdAt })}`;
  const run: InferenceRun = {
    schemaVersion: 1,
    id,
    planId: request.plan.id,
    modelId: request.model.id,
    modelFingerprint: compiled.modelFingerprint,
    dataFingerprint: compiled.dataFingerprint,
    createdAt,
    completedAt,
    status: "completed",
    method: request.plan.method,
    ...(request.selection ? { selection: structuredClone(request.selection) } : {}),
    ...(request.compatibilitySignature ? { compatibilitySignature: request.compatibilitySignature } : {}),
    estimates,
    point,
    draws,
    ...(latentSummaries ? { latentSummaries } : {}),
    diagnostics: {
      converged,
      iterations,
      ...(objective === undefined ? {} : { objective }),
      ...(acceptanceRate === undefined ? {} : { acceptanceRate }),
      warnings
    }
  };
  const predictivePlan = request.plan.predictive;
  return {
    run,
    ...(latentTrajectories ? { latentTrajectories } : {}),
    ...(predictivePlan && predictivePlan.variableIds.length > 0 ? {
      predictive: generatePredictiveCheck(compiled, run, predictivePlan.variableIds, predictivePlan.draws ?? 50, request.plan.seed + 991)
    } : {})
  };
}
