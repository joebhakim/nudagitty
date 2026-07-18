import type { NodeCombinerKind, NodeDistribution, VariableModel } from "@nudagitty/core";

type Family = VariableModel["valueType"];

export interface ResponseFormOption {
  kind: NodeCombinerKind;
  label: string;
  equation: string;
  description: string;
}

const DISCRETE_RESPONSE_FAMILIES = new Set<Family>(["binary", "count", "ordinal", "categorical"]);

export function responseFormOptions(family: Family): ResponseFormOption[] {
  if (family === "binary") return [
    { kind: "bernoulli_logit", label: "logistic", equation: "P(Y = 1) = σ(η)", description: "σ(η) is the probability of a Bernoulli response draw" },
    { kind: "noisy_or", label: "noisy-OR", equation: "P(Y = 1) = 1 − ∏ᵢ(1 − pᵢ)", description: "parent activation probabilities combine through a noisy-OR" }
  ];
  if (family === "positive") return [
    { kind: "gamma_log", label: "log link", equation: "Y = exp(η + ε)", description: "exp(η + ε) keeps the response strictly positive" },
    { kind: "positive_softplus", label: "levels / softplus", equation: "Y = softplus(η + ε)", description: "softplus(η + ε) keeps the response strictly positive without a log link" }
  ];
  if (family === "semicontinuous") return [
    { kind: "gamma_log", label: "log-scale amount", equation: "Y = gate × exp(η + ε)", description: "a Bernoulli participation gate × exp(η + ε)" },
    { kind: "positive_softplus", label: "levels amount", equation: "Y = gate × softplus(η) × ε₊", description: "a Bernoulli participation gate × softplus(η) with Gamma amount noise" }
  ];
  return [];
}

export function canonicalCombiner(family: Family): NodeCombinerKind {
  if (family === "binary") return "bernoulli_logit";
  if (family === "count") return "poisson_log";
  if (family === "positive" || family === "semicontinuous") return "gamma_log";
  if (family === "proportion") return "bounded_logistic";
  return "additive";
}

export function selectedResponseForm(family: Family, current: NodeCombinerKind): NodeCombinerKind {
  const options = responseFormOptions(family);
  return options.some((option) => option.kind === current) ? current : canonicalCombiner(family);
}

export function responseFormSummary(family: Family, combiner: NodeCombinerKind): string {
  const selected = responseFormOptions(family).find((option) => option.kind === selectedResponseForm(family, combiner));
  if (selected) return selected.description;
  if (family === "count") return "log rate: Y ~ Poisson(exp(η)); the response draw supplies the count variation";
  if (family === "ordinal") return "ordered-logit thresholds turn η into probabilities over the ordered levels";
  if (family === "categorical") return "softmax utilities turn η into probabilities over the unordered levels";
  if (family === "proportion") return "logit link: Y = σ(η + ε), constrained to [0,1]";
  return "identity link: Y = η + ε";
}

export function responseDrawNote(family: Family): string | null {
  if (!DISCRETE_RESPONSE_FAMILIES.has(family)) return null;
  const draw = family === "binary" ? "Bernoulli"
    : family === "count" ? "Poisson"
      : family === "ordinal" ? "ordered-category"
        : "categorical";
  return `No separate ε distribution: the ${draw} response draw supplies this variable's stochasticity.`;
}

export function allowedNoiseKinds(family: Family, combiner: NodeCombinerKind): NodeDistribution["kind"][] {
  if (DISCRETE_RESPONSE_FAMILIES.has(family)) return [];
  if (family === "semicontinuous" && combiner === "positive_softplus") {
    return ["gamma", "constant"];
  }
  return ["normal", "constant"];
}

export function defaultNoiseForModel(family: Family, combiner: NodeCombinerKind): NodeDistribution {
  const kinds = allowedNoiseKinds(family, combiner);
  return defaultNoiseForKind(kinds[0] ?? "constant");
}

export function defaultNoiseForKind(kind: NodeDistribution["kind"]): NodeDistribution {
  if (kind === "gamma") return { kind: "gamma", shape: 2, scale: 0.5 };
  if (kind === "normal") return { kind: "normal", mean: 0, sd: 1 };
  return { kind: "constant", value: 0 };
}

export function noiseLabel(family: Family, combiner: NodeCombinerKind): string {
  return family === "semicontinuous" && combiner === "positive_softplus"
    ? "positive amount noise"
    : "disturbance ε";
}
