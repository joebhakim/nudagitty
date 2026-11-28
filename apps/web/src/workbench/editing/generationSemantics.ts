import { defaultResponseLaw } from "@nudagitty/core";
import type { EditableStatisticalFamily, NodeResponseLaw, VariableModel } from "@nudagitty/core";

/** The likelihood editor and SEM generator use different names for these same laws. */
export const STATISTICAL_FAMILY_BY_RESPONSE: Record<string, EditableStatisticalFamily | undefined> = {
  normal: "normal", student_t: "student_t", laplace: "laplace", lognormal: "lognormal",
  bernoulli_logit: "bernoulli_logit", poisson: "poisson_log", gamma: "gamma_log_mean",
  exponential: "exponential_log_mean", beta: "beta_logit_mean", normal_mixture: "normal_mixture"
};

export type ResponseFamily = VariableModel["valueType"];

export interface ResponseLawOption {
  id: string;
  family: ResponseFamily;
  label: string;
  equation: string;
  law: NodeResponseLaw;
}

export const RESPONSE_LAW_OPTIONS: readonly ResponseLawOption[] = [
  { id: "deterministic", family: "continuous", label: "Deterministic", equation: "Y = η (deterministic)", law: { kind: "deterministic" } },
  { id: "normal", family: "continuous", label: "Normal", equation: "Y ~ Normal(mean = η, sd = σ)", law: { kind: "normal", sd: 1 } },
  { id: "student_t", family: "continuous", label: "Student t", equation: "Y ~ Student-t(location = η, scale = s, df = ν)", law: { kind: "student_t", scale: 1, df: 5 } },
  { id: "laplace", family: "continuous", label: "Laplace", equation: "Y ~ Laplace(location = η, scale = b)", law: { kind: "laplace", scale: 1 } },
  { id: "uniform", family: "continuous", label: "Uniform", equation: "Y ~ Uniform(η − h, η + h)", law: { kind: "uniform", halfWidth: 0.5 } },
  { id: "bernoulli_logit", family: "binary", label: "Bernoulli · logistic", equation: "Y ~ Bernoulli(p = logistic(η))", law: { kind: "bernoulli", probability: "logit" } },
  { id: "bernoulli_noisy_or", family: "binary", label: "Bernoulli · noisy-OR", equation: "Y ~ Bernoulli(p = 1 − ∏(1 − pᵢ))", law: { kind: "bernoulli", probability: "noisy_or" } },
  { id: "poisson", family: "count", label: "Poisson", equation: "Y ~ Poisson(mean = exp(η))", law: { kind: "poisson" } },
  { id: "lognormal", family: "positive", label: "Lognormal", equation: "Y ~ LogNormal(log-location = η, log-sd = σlog)", law: { kind: "lognormal", logSd: 1 } },
  { id: "gamma", family: "positive", label: "Gamma · log mean", equation: "Y ~ Gamma(mean = exp(η), shape = k)", law: { kind: "gamma", shape: 2 } },
  { id: "exponential", family: "positive", label: "Exponential · log mean", equation: "Y ~ Exponential(mean = exp(η))", law: { kind: "exponential" } },
  { id: "softplus_normal", family: "positive", label: "Softplus-normal", equation: "Y = softplus(Z), Z ~ Normal(mean = η, sd = σ)", law: { kind: "softplus_normal", latentSd: 1 } },
  { id: "beta", family: "proportion", label: "Beta · logit mean", equation: "Y ~ Beta(mean = logistic(η), precision = φ)", law: { kind: "beta", precision: 4 } },
  { id: "logistic_normal", family: "proportion", label: "Logistic-normal", equation: "Y = logistic(Z), Z ~ Normal(mean = η, sd = σ)", law: { kind: "logistic_normal", latentSd: 1 } },
  { id: "ordinal_logit", family: "ordinal", label: "Ordered logistic", equation: "P(Y ≤ k) = logistic(τₖ − η)", law: defaultResponseLaw("ordinal") },
  { id: "categorical_softmax", family: "categorical", label: "Categorical softmax", equation: "Y ~ Categorical(softmax(a + ηw))", law: defaultResponseLaw("categorical") },
  { id: "two_part_lognormal", family: "semicontinuous", label: "Two-part · lognormal amount", equation: "Y = G × A; A ~ LogNormal(log-location = η, log-sd = σlog)", law: defaultResponseLaw("semicontinuous") },
  { id: "two_part_gamma", family: "semicontinuous", label: "Two-part · gamma amount", equation: "Y = G × softplus(η) × U; U ~ Gamma(shape = k, scale = m)", law: { kind: "two_part", gate: { intercept: 0, coefficients: {} }, amount: { kind: "gamma_softplus", shape: 2, multiplierScale: 0.5 } } }
];

export function responseLawId(law: NodeResponseLaw | undefined): string {
  if (!law) return "deterministic";
  if (law.kind === "bernoulli") return law.probability === "noisy_or" ? "bernoulli_noisy_or" : "bernoulli_logit";
  if (law.kind === "two_part") return law.amount.kind === "gamma_softplus" ? "two_part_gamma" : "two_part_lognormal";
  return law.kind;
}

export function responseLawOption(law: NodeResponseLaw | undefined): ResponseLawOption | undefined {
  return RESPONSE_LAW_OPTIONS.find((option) => option.id === responseLawId(law));
}

export function responseLawOptionsByFamily(): Array<{ family: ResponseFamily; label: string; options: ResponseLawOption[] }> {
  const labels: Partial<Record<ResponseFamily, string>> = {
    continuous: "Continuous", binary: "Binary", count: "Count", positive: "Positive",
    proportion: "Proportion", ordinal: "Ordinal", categorical: "Categorical", semicontinuous: "Two-part"
  };
  return Object.entries(labels).map(([family, label]) => ({
    family: family as ResponseFamily,
    label: label!,
    options: RESPONSE_LAW_OPTIONS.filter((option) => option.family === family)
  })).filter((group) => group.options.length > 0);
}
