import type { TreatmentStrategy } from "../../metadata";
import type { GMethodEstimate, GMethodsComparisonConfig, LongitudinalCohort } from "../../types";
import { matchesStrategy } from "../../internal";
import { baselineOnlyReason, estimationDataReason, propensitySupportReason, resolveEstimationModels } from "../models";
import { armSummary, emptyEstimate } from "../shared";

export function matchingEstimate(cohort: LongitudinalCohort, config: GMethodsComparisonConfig, left: TreatmentStrategy, right: TreatmentStrategy): GMethodEstimate {
  const models = resolveEstimationModels(cohort, config);
  const reason = baselineOnlyReason(config) ?? estimationDataReason(cohort, config) ?? propensitySupportReason(cohort, config, models);
  if (reason) return emptyEstimate("matching", "Propensity-score matching", left, right, reason);
  const units = cohort.rows.map((row, i) => ({ score: models.propensity.ok ? models.propensity.model.probability(config.treatmentVariables[0]!, row) : NaN,
    y: row[config.outcome]!, weight: cohort.weights[i] ?? 1, left: matchesStrategy(row, left, config.treatmentVariables), right: matchesStrategy(row, right, config.treatmentVariables) })).filter(u => u.weight > 0);
  if (left.rules.length || right.rules.length || units.some(u => u.left === u.right)) return emptyEstimate("matching", "Propensity-score matching", left, right, "Matching requires complementary static treatment arms.");
  type Unit = typeof units[number];
  // Collapse score ties before nearest-neighbour lookup; ties use all equally close donors.
  const groups = (arm: Unit[]) => {
    const map = new Map<number, { score: number; total: number; weight: number }>();
    for (const u of arm) { const g = map.get(u.score) ?? { score: u.score, total: 0, weight: 0 }; g.total += u.y * u.weight; g.weight += u.weight; map.set(u.score, g); }
    return [...map.values()].sort((a, b) => a.score - b.score);
  };
  const treated = groups(units.filter(u => u.left)), control = groups(units.filter(u => u.right));
  if (!treated.length || !control.length) return emptyEstimate("matching", "Propensity-score matching", left, right, "Both treatment arms need positive-weight observations.");
  const nearest = (sorted: ReturnType<typeof groups>, score: number) => {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]!.score < score) lo = mid + 1; else hi = mid; }
    const adjacent = [sorted[lo - 1], sorted[lo]].filter((g): g is typeof sorted[number] => !!g);
    const distance = Math.min(...adjacent.map(g => Math.abs(g.score - score)));
    const ties = adjacent.filter(g => Math.abs(Math.abs(g.score - score) - distance) <= Number.EPSILON * 4);
    return ties.reduce((s, g) => s + g.total, 0) / ties.reduce((s, g) => s + g.weight, 0);
  };
  const total = units.reduce((sum, u) => sum + u.weight, 0);
  const mu1 = units.reduce((sum, u) => sum + u.weight * (u.left ? u.y : nearest(treated, u.score)), 0) / total;
  const mu0 = units.reduce((sum, u) => sum + u.weight * (u.right ? u.y : nearest(control, u.score)), 0) / total;
  return { id: "matching", label: "Propensity-score matching · ATE", estimate: mu1 - mu0,
    arms: [armSummary(left, mu1, units.length, null), armSummary(right, mu0, units.length, null)],
    diagnostics: ["Nearest-neighbour matching with replacement; all equally close donors averaged by their sampling weights. ATE over the full empirical population (population-weighted ATT and ATC); no caliper or trimming."] };
}
