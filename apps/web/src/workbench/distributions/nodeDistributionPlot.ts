import { histogram, probabilisticLogProbability, weightedMean, weightedVariance } from "@nudagitty/core";
import type { NodeDistributionView, NodeModelDistribution, VariableModel } from "@nudagitty/core";


export function modelMoments(model: NodeModelDistribution | null) {
  if (!model) return null;
  if (model.moments) return { mean: model.moments.mean, sd: Math.sqrt(model.moments.variance) };
  const components = model.components;
  const values = components.length ? components.map(c => c.mean) : model.samples;
  const weights = components.length ? components.map(c => c.weight) : model.weights ?? values.map(() => 1);
  const mean = weightedMean(values, weights);
  if (mean === null) return null;
  const variance = (weightedVariance(values, weights, mean, { varianceDivisor: "n" }) ?? 0)
    + (components.length ? weightedMean(components.map(c => c.variance), weights) ?? 0 : 0);
  return { mean, sd: Math.sqrt(Math.max(0, variance)) };
}

/** Observed frequencies and model density/mass share the same axes and normalization. */
export function nodeDistributionPlot(view: NodeDistributionView, variable: VariableModel) {
  let low = Infinity, high = -Infinity;
  const include = (x: number) => { if (Number.isFinite(x)) { low = Math.min(low, x); high = Math.max(high, x); } };
  view.observed.forEach(include);
  for (const model of [view.model, view.referenceModel]) {
    model?.samples.forEach(include);
    model?.density?.range.forEach(include);
    for (const c of model?.components ?? []) {
      include(c.mean - 4 * Math.sqrt(c.variance));
      include(c.mean + 4 * Math.sqrt(c.variance));
    }
  }
  const empty = !Number.isFinite(low);
  if (empty) { low = -1; high = 1; }
  const discrete = view.model?.density?.discrete || view.referenceModel?.density?.discrete || ["binary", "categorical", "ordinal"].includes(variable.valueType)
    || variable.valueType === "count" && high - low <= 30;
  if (variable.valueType === "binary") { low = 0; high = 1; }
  if (variable.valueType === "categorical" || variable.valueType === "ordinal") {
    low = empty ? 0 : Math.min(0, low);
    high = empty ? variable.responseFamily.levels - 1 : Math.max(variable.responseFamily.levels - 1, high);
  }
  if (discrete) { low = Math.floor(low) - 0.5; high = Math.ceil(high) + 0.5; }
  else if (high - low < 1e-9) { low -= 1; high += 1; }
  const count = discrete ? Math.min(80, Math.round(high - low)) : 24;
  const binWidth = (high - low) / count;
  const normalize = (samples: number[], weights?: number[]) => {
    const total = weights ? weights.reduce((sum, w) => sum + w, 0) : samples.length;
    return histogram(samples, [low, high], count, samples.map((_, i) =>
      total > 0 ? (weights?.[i] ?? 1) / total / (discrete ? 1 : binWidth) : 0));
  };
  const observed = normalize(view.observed);
  const series = (model: NodeModelDistribution | null | undefined) => {
    const density = model?.density;
    const probability = (x: number) => density ? density.inputs.reduce((sum, variables) =>
      sum + Math.exp(probabilisticLogProbability(density.distribution, x, { parameters: density.parameters, variables })) / density.inputs.length, 0) : 0;
    const modelBins = density?.discrete ? Array.from({ length: count }, (_, i) => {
      let mass = 0;
      for (let x = Math.ceil(low + i * binWidth); x < low + (i + 1) * binWidth; x++) mass += probability(x);
      return mass;
    }) : normalize(model?.samples ?? [], model?.weights);
    const components = model?.components ?? [];
    const curve = components.length || density && !density.discrete ? Array.from({ length: 161 }, (_, i) => {
      const x = low + (high - low) * i / 160;
      return density ? probability(x) : components.reduce((sum, c) => c.variance > 0
        ? sum + c.weight * Math.exp(-0.5 * (x - c.mean) ** 2 / c.variance) / Math.sqrt(2 * Math.PI * c.variance)
        : sum, 0);
    }) : [];
    return { modelBins, curve };
  };
  const { modelBins, curve } = series(view.model);
  const reference = series(view.referenceModel);
  return { observed, modelBins, curve, referenceCurve: reference.curve, referenceBins: reference.modelBins, low, high, binWidth, discrete,
    peak: Math.max(...observed, ...modelBins, ...curve, ...reference.curve, ...reference.modelBins, 1e-12) };
}
