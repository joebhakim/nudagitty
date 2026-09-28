import type { EdgeMechanismKind } from "@nudagitty/core";

export const EDGE_MECHANISMS: Array<{ kind: EdgeMechanismKind; label: string; equation: string; description: string }> = [
  { kind: "linear", label: "linear", equation: "f(x) = βx", description: "Straight proportional effect." },
  { kind: "absorbing", label: "absorbing event", equation: "f(x) = clip(x, 0, 1)", description: "Deterministic cumulative-event edge: if the source event has happened, the target cumulative event has happened too." },
  { kind: "threshold", label: "threshold", equation: "f(x) = low if x < c, else high", description: "Step change after a cutoff." },
  { kind: "smooth_threshold", label: "smooth threshold", equation: "f(x) = a σ(k(x − c))", description: "Soft sigmoid transition around a cutoff." },
  { kind: "saturating", label: "saturating", equation: "f(x) = a tanh(k(x − m))", description: "Effect rises and levels off." },
  { kind: "quadratic", label: "quadratic", equation: "f(x) = β₁x + β₂x²", description: "Curved parabolic response." },
  { kind: "piecewise_linear", label: "piecewise", equation: "f(x) = connected linear segments", description: "Connected straight segments." },
  { kind: "hill_emax", label: "Hill / Emax", equation: "f(x) = b + Emax·xʰ/(EC50ʰ + xʰ)", description: "Dose-response curve with a maximum effect." },
  { kind: "log_linear", label: "log-linear", equation: "f(x) = b + β log(max(ε, x + o))", description: "Fast early change that flattens with input." },
  { kind: "power_law", label: "power law", equation: "f(x) = b + β·signed_power((x − o) / s, p)", description: "Scaled curved response with an exponent." },
  { kind: "monotone_spline", label: "monotone spline", equation: "f(x) = monotone cubic spline(x)", description: "Smooth shape-constrained increasing or decreasing curve." }
];

export function mechanismLabel(kind: EdgeMechanismKind): string {
  return EDGE_MECHANISMS.find((item) => item.kind === kind)?.label ?? kind;
}

export function mechanismDescription(kind: EdgeMechanismKind): string {
  return EDGE_MECHANISMS.find((item) => item.kind === kind)?.description ?? mechanismLabel(kind);
}

export function functionGlyphPath(kind: EdgeMechanismKind): string {
  if (kind === "absorbing") return "M 4 16 L 12 16 L 12 7 L 20 7 L 20 16 L 28 16";
  if (kind === "threshold") return "M 4 16 H 15 V 5 H 28";
  if (kind === "smooth_threshold") return "M 4 16 C 10 16 11 5 18 5 C 22 5 24 4 28 4";
  if (kind === "saturating") return "M 4 16 C 9 16 11 10 16 10 C 21 10 23 4 28 4";
  if (kind === "quadratic") return "M 4 5 Q 16 22 28 5";
  if (kind === "piecewise_linear") return "M 4 16 L 11 10 L 18 13 L 28 4";
  if (kind === "hill_emax") return "M 4 16 C 12 16 12 6 20 6 H 28";
  if (kind === "log_linear") return "M 4 16 C 7 9 12 6 28 4";
  if (kind === "power_law") return "M 4 16 C 12 16 20 10 28 4";
  if (kind === "monotone_spline") return "M 4 16 C 10 15 10 11 16 10 S 22 5 28 4";
  return "M 4 16 L 28 4";
}
