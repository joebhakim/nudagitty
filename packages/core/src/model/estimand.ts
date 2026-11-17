export const estimandLabels = {
  mean: "Mean", distribution: "Distribution", second_moment: "Second moment E[Y²]",
  variance: "Variance", probability: "P(Y ≤ threshold)", quantile: "Quantile",
  crude: "Crude mean contrast", ate: "ATE", att: "ATT", conditional_effect: "Conditional mean effect",
  quantile_contrast: "Marginal quantile contrast", policy: "Policy value", benefit: "Probability of individual benefit"
} as const;
export type EstimandKind = keyof typeof estimandLabels;
export interface EstimandQuery {
  kind: EstimandKind;
  source: "current" | "recorded" | "benchmark";
  /** do(A=a), as opposed to a natural observational summary. */
  intervene: boolean;
  treated: number;
  control: number;
  threshold: number;
  quantile: number;
  condition?: { nodeId: string; lower: number; upper: number };
  /** Assign treated above this pre-treatment covariate threshold, control otherwise. */
  policy?: { nodeId: string; threshold: number };
  integrationDraws: number;
}
export const defaultEstimandQuery: EstimandQuery = {
  kind: "mean", source: "current", intervene: false, treated: 1, control: 0,
  threshold: 0, quantile: .5, integrationDraws: 10000
};
export function normalizeEstimandQuery(raw: unknown): EstimandQuery | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const q = raw as EstimandQuery;
  return { ...defaultEstimandQuery, ...q,
    kind: Object.hasOwn(estimandLabels, q.kind) ? q.kind : "mean",
    source: ["current", "recorded", "benchmark"].includes(q.source) ? q.source : "current"
  };
}
