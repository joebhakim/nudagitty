import type { LongitudinalCohort } from "./types";
import type { SurvivalOutputSpec, TreatmentStrategy } from "./metadata";
import type { AnalysisCovariateEncoding } from "../model/analysisPlan";

// The canonical ESS returns null on degenerate weights; the historical name is kept
// re-exported here. Call sites that need the old 0-on-degenerate number append `?? 0`.
export { effectiveSampleSize } from "../stats/moments";

interface BinaryProbabilityTable {
  treatment: string;
  value: 0 | 1;
  history: string[];
  binners: Map<string, CovariateBinner>;
  probabilities: Map<string, number>;
}

export function binaryProbabilityTable(cohort: LongitudinalCohort, treatment: string, value: number, history: string[], pseudocount = 0, encodings: Readonly<Record<string, AnalysisCovariateEncoding>> = {}): BinaryProbabilityTable {
  if (!Number.isFinite(pseudocount) || pseudocount < 0) throw new Error("Probability pseudocount must be finite and nonnegative.");
  const binners = buildBinners(history, encodings);
  const counts = new Map<string, { numerator: number; denominator: number }>();
  const target = asBinary(value);
  for (const [index, row] of cohort.rows.entries()) {
    const weight = cohort.weights[index] ?? 1;
    if (weight === 0) continue;
    const key = keyFromBinners(row, history, binners);
    const count = counts.get(key) ?? { numerator: pseudocount, denominator: 2 * pseudocount };
    count.denominator += weight;
    if (asBinary(row[treatment]) === target) {
      count.numerator += weight;
    }
    counts.set(key, count);
  }
  return {
    treatment,
    value: target,
    history,
    binners,
    probabilities: new Map([...counts.entries()].map(([key, count]) => [key, count.numerator / count.denominator]))
  };
}

export function probabilityFromTable(table: BinaryProbabilityTable, row: Record<string, number>): number {
  return table.probabilities.get(keyFromBinners(row, table.history, table.binners)) ?? NaN;
}

type CovariateBinner = (row: Record<string, number>) => string;

/** Native means exact values, including categorical codes. Never choose bins from cardinality. */
export function buildBinners(ids: string[], encodings: Readonly<Record<string, AnalysisCovariateEncoding>> = {}): Map<string, CovariateBinner> {
  return new Map(ids.map(id => {
    const encoding = encodings[id];
    if (encoding?.kind !== "bins") return [id, (row: Record<string, number>) => `${id}=${row[id]}`];
    const cuts = encoding.cutpoints;
    if (cuts.some((cut, i) => !Number.isFinite(cut) || i > 0 && cut <= cuts[i - 1]!))
      throw new Error(`Bin cutpoints for ${id} must be finite and strictly increasing.`);
    return [id, (row: Record<string, number>) => `${id}~${binIndex(cuts, row[id] ?? NaN)}`];
  }));
}

export function keyFromBinners(row: Record<string, number>, ids: string[], binners: Map<string, CovariateBinner>): string {
  if (ids.length === 0) return "__all__";
  return ids.map((id) => (binners.get(id) ?? ((r: Record<string, number>) => `${id}=${r[id] ?? 0}`))(row)).join("|");
}

function binIndex(edges: number[], value: number): number {
  let index = 0;
  while (index < edges.length && value >= edges[index]!) index += 1;
  return index;
}

export function strategyTreatmentVariables(strategy: TreatmentStrategy): string[] {
  return [...new Set([...strategy.assignments.map((assignment) => assignment.variable), ...strategy.rules.map((rule) => rule.variable)])];
}

export function assignedTreatmentValue(row: Record<string, number>, strategy: TreatmentStrategy, treatment: string): number {
  const assignment = strategy.assignments.find((candidate) => candidate.variable === treatment);
  if (assignment) return assignment.value;
  const rule = strategy.rules.find((candidate) => candidate.variable === treatment);
  if (!rule) return row[treatment] ?? 0;
  return compareRule(row[rule.conditionVariable], rule.operator, rule.conditionValue) ? rule.value : rule.otherwise;
}

export function matchesStrategy(row: Record<string, number>, strategy: TreatmentStrategy, treatmentVariables: readonly string[]): boolean {
  return treatmentVariables.every((treatment) => asBinary(row[treatment]) === asBinary(assignedTreatmentValue(row, strategy, treatment)));
}

export function compareRule(value: number | undefined, operator: TreatmentStrategy["rules"][number]["operator"], target: number): boolean {
  const left = value ?? 0;
  if (operator === "neq") return left !== target;
  if (operator === "lt") return left < target;
  if (operator === "lte") return left <= target;
  if (operator === "gt") return left > target;
  if (operator === "gte") return left >= target;
  return left === target;
}

export function isUncensored(row: Record<string, number>, censoringVariables: string[] | undefined): boolean {
  return !censoringVariables?.some((variable) => asBinary(row[variable]) === 1);
}

export function treatmentHistory(treatment: string, priorTreatments: string[], covariates: string[]): string[] {
  const treatmentTime = numericSuffix(treatment);
  const priorCovariates = treatmentTime === null
    ? covariates
    : covariates.filter((covariate) => {
      const covariateTime = numericSuffix(covariate);
      return covariateTime === null || covariateTime <= treatmentTime;
    });
  return [...new Set([...priorTreatments, ...priorCovariates])];
}

function numericSuffix(value: string): number | null {
  const match = value.match(/(\d+)$/);
  return match ? Number(match[1]) : null;
}

export function survivalEventVariables(spec: SurvivalOutputSpec): string[] {
  return spec.eventVariables?.length ? spec.eventVariables : [spec.eventVariable];
}

export function survivalCensoringVariables(spec: SurvivalOutputSpec): string[] {
  if (spec.censoringVariables?.length) return spec.censoringVariables;
  return spec.censoringVariable ? [spec.censoringVariable] : [];
}

export function asBinary(value: number | undefined): 0 | 1 {
  return (value ?? 0) >= 0.5 ? 1 : 0;
}
