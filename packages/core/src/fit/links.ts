import type { NodeCombinerKind } from "../simulation/types";

// Generation does Y = g⁻¹(η + ε) (additive→identity, gamma_log/poisson_log→exp,
// bounded_logistic→sigmoid), so a continuous fit operates on g(Y). The intensive margin of a
// two-part outcome retains its explicit combiner choice instead of silently inferring one from the family.
export type FitLink = "identity" | "log" | "logit";

export function linkForValueType(valueType: string, currentCombiner?: NodeCombinerKind): { link: FitLink; combiner: NodeCombinerKind } {
  if (valueType === "positive") return { link: "log", combiner: "gamma_log" };
  // TWO-PART: the intensive margin (amount | Y>0) has a CHOICE of link, and the node's combiner carries
  // it. `gamma_log` means log-OLS on log(Y); `positive_softplus` means OLS on Y itself with Gamma noise.
  // The latter must be explicit: `additive` is the default combiner on a fresh node, so treating additive
  // as that signal would silently flip every new two-part node to the identity link.
  if (valueType === "semicontinuous") {
    return currentCombiner === "positive_softplus"
      ? { link: "identity", combiner: "positive_softplus" }
      : { link: "log", combiner: "gamma_log" };
  }
  if (valueType === "proportion") return { link: "logit", combiner: "bounded_logistic" };
  return { link: "identity", combiner: "additive" };
}

export function applyLink(y: number, link: FitLink): number {
  if (link === "log") return y > 0 ? Math.log(y) : NaN;
  if (link === "logit") return y > 0 && y < 1 ? Math.log(y / (1 - y)) : NaN;
  return y;
}
