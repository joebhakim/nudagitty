import type { CovariateDataset } from "./dataset";

// Fixed fictional counts, not random draws or a claimed causal generator.
// [severity (0 mild, 1 severe), treatment, recovered, total]
const groups = [[0, 0, 56, 80], [0, 1, 16, 20], [1, 0, 4, 20], [1, 1, 24, 80]] as const;

export const SEVERITY_CONFOUNDING_DATASET: CovariateDataset = {
  name: "Severity & recovery — confounding",
  source: "Fictional 200-patient teaching table constructed from fixed counts. Severity precedes treatment; recovery is measured afterward. Row order has no temporal meaning. No causal generator or known treatment effect is supplied.",
  columns: ["severity", "treatment", "recovery"],
  levels: { severity: ["mild", "severe"] },
  rows: groups.flatMap(([severity, treatment, recovered, total]) =>
    Array.from({ length: total }, (_, i) => [severity, treatment, i < recovered ? 1 : 0])),
  covariates: ["severity"],
  treatment: "treatment",
  outcome: "recovery"
};
