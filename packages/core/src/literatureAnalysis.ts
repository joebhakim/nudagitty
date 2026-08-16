import { lookupDataset } from "./datasets";
import { dot, gaussianSolve, solveNormalEquations } from "./stats/linalg";
import { sigmoid } from "./stats/links";
import {
  METHOD_CAPABILITIES,
  assessIdentification,
  type AnalysisEstimate,
  type AnalysisRunProvenance,
  type AssumptionAssessment,
  type EffectScale,
  type IdentificationAssessment,
  type MethodCapability
} from "./analysisRuntime";

export type LiteratureStudyId =
  | "fisher-1935-tea"
  | "lalonde-1986-male"
  | "card-krueger-1994-fast-food"
  | "connors-1996-support-rhc"
  | "hernan-robins-nhefs-ch12";

export interface LiteratureEvidenceGroup {
  id: string;
  label: string;
  tier: "faithful" | "exploratory";
  estimateIds: string[];
}

export type LiteratureDesignSummary =
  | {
      kind: "exact_randomization";
      outcomeLabel: string;
      support: Array<{ value: number; count: number; probability: number }>;
      highlightedValue: number;
      tailProbability: number;
    }
  | {
      kind: "two_period_comparison";
      outcomeLabel: string;
      unit: string;
      periods: [string, string];
      groups: Array<{ id: string; label: string; sampleSize: number; means: [number, number] }>;
      contrastLabel: string;
      contrast: number;
    }
  | {
      kind: "arm_outcomes";
      outcomeLabel: string;
      unit: string;
      arms: [string, string];
      comparisons: Array<{
        id: string;
        label: string;
        origin: "computed" | "published_reference";
        sampleSize: number;
        values: [number, number];
      }>;
    };

export interface LiteratureStudyResult {
  id: LiteratureStudyId;
  title: string;
  question: string;
  status: "WIP pending manual review";
  graphStatus: "not_required" | "partial" | "working_complete";
  faithful: AnalysisEstimate[];
  exploratory: AnalysisEstimate[];
  evidenceGroups: LiteratureEvidenceGroup[];
  designSummary?: LiteratureDesignSummary;
  capabilities: MethodCapability[];
  data: Array<{ datasetId: string; rows: number; columns: number; fingerprint: string; source: string }>;
  notes: string[];
}

const VERSION = "literature-analysis/0.1";

export function computeLiteratureStudy(id: LiteratureStudyId): LiteratureStudyResult | null {
  switch (id) {
    case "fisher-1935-tea": return fisherStudy();
    case "lalonde-1986-male": return lalondeStudy();
    case "card-krueger-1994-fast-food": return cardKruegerStudy();
    case "connors-1996-support-rhc": return supportStudy();
    case "hernan-robins-nhefs-ch12": return nhefsStudy();
  }
}

function fisherStudy(): LiteratureStudyResult {
  const assumptions: AssumptionAssessment[] = [
    { id: "complete-randomization", label: "Complete constrained randomization", status: "verified", detail: "Eight cups, four of each preparation, uniformly ordered." },
    { id: "sharp-null", label: "Sharp null", status: "accepted", detail: "Classification is unrelated to preparation under the tested null." }
  ];
  const identification = assessIdentification({ route: "design_test", assumptions });
  const provenance = runProvenance("assignment_design", [], "one subject / eight cups", ["enumerate 8-choose-4 assignments", "count results at least as extreme", "exact tail probability"], ["fisher-1935-doe"], { design: "exact", estimator: "exact", inference: "exact" });
  const exact = 1 / choose(8, 4);
  return {
    id: "fisher-1935-tea",
    title: "The lady tasting tea",
    question: "Could perfect classification occur under the sharp null of no sensory discrimination?",
    status: "WIP pending manual review",
    graphStatus: "not_required",
    faithful: [
      estimate("fisher-exact-computed", "Exact randomization p-value", "faithful", "computed", "exact_p_value", "probability", exact, identification, provenance, [], { method: "exact enumeration", pValue: exact }),
      estimate("fisher-exact-reference", "Fisher's published reference", "faithful", "published_reference", "exact_p_value", "probability", exact, identification, { ...provenance, pipeline: ["published reference lookup"] }, ["Prospective possible result; Fisher did not report a realized subject classification."], { method: "published exact probability", pValue: exact })
    ],
    exploratory: [],
    evidenceGroups: [
      { id: "exact-design", label: "Exact design test", tier: "faithful", estimateIds: ["fisher-exact-computed", "fisher-exact-reference"] }
    ],
    designSummary: {
      kind: "exact_randomization",
      outcomeLabel: "Correct classifications",
      support: [
        { value: 0, count: 1, probability: 1 / 70 },
        { value: 2, count: 16, probability: 16 / 70 },
        { value: 4, count: 36, probability: 36 / 70 },
        { value: 6, count: 16, probability: 16 / 70 },
        { value: 8, count: 1, probability: 1 / 70 }
      ],
      highlightedValue: 8,
      tailProbability: exact
    },
    capabilities: capabilities(["randomization_inference"]),
    data: [],
    notes: ["No crude/adjusted table is shown because this is a finite-design hypothesis test, not an average-effect estimate."]
  };
}

function lalondeStudy(): LiteratureStudyResult | null {
  const experiment = lookupDataset("lalonde-original");
  const observational = lookupDataset("lalonde-psid1");
  if (!experiment || !observational) return null;
  const randomized = assessIdentification({ route: "randomized_design", assumptions: [
    { id: "random-assignment", label: "Random assignment", status: "verified", detail: "Original NSW male experimental treatment and control groups." },
    { id: "consistency", label: "Consistency / no interference", status: "accepted", detail: "Observed earnings correspond to assigned program status and units do not interfere." }
  ] });
  const association = observationalIdentification("The literature example's observational DAG remains partial.");
  const expRows = rowsOf(experiment);
  const expContrast = meanContrast(expRows, "treat", "re78");
  const obsRows = rowsOf(observational);
  const faithfulFit = linearFit(obsRows.map((row) => [1, num(row, "treat"), num(row, "re75"), num(row, "age"), num(row, "age") ** 2, num(row, "education"), num(row, "nodegree"), num(row, "black"), num(row, "hispanic")]), obsRows.map((row) => num(row, "re78")));
  const faithfulProv = runProvenance("observed_cohort", ["lalonde-original", "lalonde-psid1"], "original NSW male and PSID-1 paper samples", ["recover paper cohorts", "compute randomized mean contrast", "fit Table 5 column 9 OLS"], ["lalonde-1986-aer"], { data: "exact public rows", cohort: "exact available paper samples", model: "exact Table 5 terms", estimator: "exact" });
  const exploratory = pointTreatmentMethods(observational, {
    treatment: "treat", outcome: "re78", covariates: ["age", "education", "black", "hispanic", "married", "nodegree", "re75"],
    scale: "mean_difference", unit: "1982 USD", identification: association, cohort: "297 NSW treated men + 2,490 PSID-1 controls", sourceIds: ["lalonde-1986-aer"]
  });
  return {
    id: "lalonde-1986-male",
    title: "LaLonde's original NSW benchmark",
    question: "What is the effect of NSW participation on 1978 earnings, and how does the PSID observational comparison fail?",
    status: "WIP pending manual review",
    graphStatus: "partial",
    faithful: [
      estimate("lalonde-rct-computed", "Randomized difference in means", "faithful", "computed", "mean_difference", "1982 USD", expContrast.effect, randomized, faithfulProv, [], { method: "difference in independent means", standardError: expContrast.standardError }),
      estimate("lalonde-rct-reference", "Table 5 randomized reference", "faithful", "published_reference", "mean_difference", "1982 USD", 886, randomized, { ...faithfulProv, pipeline: ["published reference lookup"] }, [], { method: "paper-reported standard error", standardError: 476 }),
      estimate("lalonde-psid-ols-computed", "PSID-1 outcome regression", "faithful", "computed", "mean_difference", "1982 USD", faithfulFit?.beta[1] ?? null, association, faithfulProv, [], faithfulFit ? { method: "classical OLS", standardError: faithfulFit.se[1] } : undefined),
      estimate("lalonde-psid-ols-reference", "Table 5 PSID-1 reference", "faithful", "published_reference", "mean_difference", "1982 USD", -2119, association, { ...faithfulProv, pipeline: ["published reference lookup"] }, [], { method: "paper-reported OLS", standardError: 746 })
    ],
    exploratory,
    evidenceGroups: [
      { id: "randomized-benchmark", label: "Randomized benchmark", tier: "faithful", estimateIds: ["lalonde-rct-computed", "lalonde-rct-reference"] },
      { id: "psid-replication", label: "PSID observational replication", tier: "faithful", estimateIds: ["lalonde-psid-ols-computed", "lalonde-psid-ols-reference"] },
      { id: "exploratory-observational", label: "Exploratory observational methods", tier: "exploratory", estimateIds: exploratory.map((item) => item.id) }
    ],
    capabilities: capabilities(["unadjusted", "outcome_standardization", "ipw", "matching", "aipw"]),
    data: [datasetSummary("lalonde-original", experiment), datasetSummary("lalonde-psid1", observational)],
    notes: ["The exact original 297/425 experiment is distinct from the repository's later 185/260 Dehejia–Wahba subset.", "The public PSID control file has 2,490 rows; the paper table prints 2,493. The available rows reproduce −$2,119 (SE $746)."]
  };
}

function cardKruegerStudy(): LiteratureStudyResult | null {
  const dataset = lookupDataset("card-krueger");
  if (!dataset) return null;
  const rows: Array<Record<string, number>> = rowsOf(dataset).map((row) => ({
    ...row,
    fte1: num(row, "empft") + 0.5 * num(row, "emppt") + num(row, "nmgrs"),
    fte2: num(row, "empft2") + 0.5 * num(row, "emppt2") + num(row, "nmgrs2")
  })).map((row) => ({ ...row, change: num(row, "fte2") - num(row, "fte1") }));
  const balanced = rows.filter((row) => Number.isFinite(num(row, "change")));
  const complete = balanced.filter((row) => Number.isFinite(num(row, "wage_st")) && Number.isFinite(num(row, "wage_st2")));
  const did = meanContrast(balanced, "state", "change");
  const regression = meanContrast(complete, "state", "change");
  const groupSummary = (state: 0 | 1, label: string) => {
    const group = balanced.filter((row) => num(row, "state") === state);
    return {
      id: state === 1 ? "nj" : "pa",
      label,
      sampleSize: group.length,
      means: [mean(group.map((row) => num(row, "fte1"))), mean(group.map((row) => num(row, "fte2")))] as [number, number]
    };
  };
  const assumptions: AssumptionAssessment[] = [
    { id: "parallel-trends", label: "Parallel untreated trends", status: "unassessed", detail: "The two-wave dataset cannot establish the counterfactual NJ trend." },
    { id: "no-spillovers", label: "No cross-border spillovers", status: "accepted", detail: "Pennsylvania stores are treated as an unaffected comparison group." },
    { id: "composition", label: "Stable sample composition", status: "verified", detail: "Faithful rows use the paper's balanced/complete-case definitions." }
  ];
  const identification = assessIdentification({ route: "difference_in_differences", assumptions });
  const provenance = runProvenance("observed_cohort", ["card-krueger"], "public NJ/PA two-wave store panel", ["derive FTE at each wave", "derive within-store change", "contrast NJ minus PA"], ["card-krueger-1994-aer"], { data: "exact author-hosted public file", cohort: "paper-specific complete cases", design: "two-period DiD", estimator: "exact" });
  return {
    id: "card-krueger-1994-fast-food",
    title: "Card–Krueger fast-food employment",
    question: "How did FTE employment change in New Jersey relative to eastern Pennsylvania after the minimum-wage increase?",
    status: "WIP pending manual review",
    graphStatus: "partial",
    faithful: [
      estimate("card-balanced-did-computed", "Balanced-sample DiD", "faithful", "computed", "difference_in_differences", "FTE workers per store", did.effect, identification, provenance, [], { method: "difference in independent mean changes", standardError: did.standardError }),
      estimate("card-balanced-did-reference", "Table 3 reference", "faithful", "published_reference", "difference_in_differences", "FTE workers per store", 2.75, identification, { ...provenance, pipeline: ["published reference lookup"] }, [], { method: "paper-reported standard error", standardError: 1.34 }),
      estimate("card-regression-did-computed", "Complete wage/employment OLS DiD", "faithful", "computed", "difference_in_differences", "FTE workers per store", regression.effect, identification, { ...provenance, cohort: "357 stores with complete employment and starting wages" }, [], { method: "OLS coefficient / difference in means", standardError: regression.standardError }),
      estimate("card-regression-did-reference", "Table 4 model i reference", "faithful", "published_reference", "difference_in_differences", "FTE workers per store", 2.33, identification, { ...provenance, pipeline: ["published reference lookup"] }, [], { method: "paper-reported OLS", standardError: 1.19 })
    ],
    exploratory: [estimate("card-unadjusted-did", "Unadjusted two-period DiD", "unadjusted", "computed", "difference_in_differences", "FTE workers per store", did.effect, identification, provenance, ["This is the design contrast itself, not a raw post-period state difference."], { method: "difference in independent mean changes", standardError: did.standardError })],
    evidenceGroups: [
      { id: "balanced-replication", label: "Balanced-sample replication", tier: "faithful", estimateIds: ["card-balanced-did-computed", "card-balanced-did-reference"] },
      { id: "regression-replication", label: "Complete-case regression replication", tier: "faithful", estimateIds: ["card-regression-did-computed", "card-regression-did-reference"] },
      { id: "exploratory-comparison", label: "Exploratory comparison", tier: "exploratory", estimateIds: ["card-unadjusted-did"] }
    ],
    designSummary: {
      kind: "two_period_comparison",
      outcomeLabel: "Mean FTE employment",
      unit: "FTE workers per store",
      periods: ["Before", "After"],
      groups: [groupSummary(0, "Pennsylvania"), groupSummary(1, "New Jersey")],
      contrastLabel: "NJ minus PA change",
      contrast: did.effect
    },
    capabilities: capabilities(["unadjusted", "difference_in_differences"]),
    data: [datasetSummary("card-krueger", dataset)],
    notes: ["Parallel trends remains explicit and unassessed, so the UI reports an adjusted association rather than silently certifying causality.", "Event-study and staggered-adoption methods remain visible as capability gaps because this asset has only two waves."]
  };
}

function supportStudy(): LiteratureStudyResult | null {
  const dataset = lookupDataset("support-rhc");
  if (!dataset) return null;
  const identification = observationalIdentification("Unrecorded clinical judgment remains a plausible common cause of RHC and prognosis.", ["Unrecorded judgment → RHC →/← death"]);
  const rows = rowsOf(dataset).filter((row) => Number.isFinite(row.swang1) && Number.isFinite(row.dth30));
  const crude = meanContrast(rows, "swang1", "dth30");
  const provenance = runProvenance("observed_cohort", ["support-rhc"], "all 5,735 eligible SUPPORT patients", ["read released analysis table", "compute unmatched 30-day death contrast"], ["connors-1996-support-rhc", "hbiostat-support-rhc-data"], { data: "exact 5,735 × 62 public table", cohort: "exact", design: "observational", reproducibility: "original matching RNG seed unavailable" });
  const exploratory = pointTreatmentMethods(dataset, {
    treatment: "swang1", outcome: "dth30", covariates: ["age", "sex", "cat1", "surv2md1", "das2d3pc", "aps1", "scoma1", "dnr1"],
    scale: "risk_difference", unit: "probability", identification, cohort: "complete cases on eight displayed baseline variables", sourceIds: ["connors-1996-support-rhc"]
  });
  return {
    id: "connors-1996-support-rhc",
    title: "SUPPORT right-heart catheterization",
    question: "How is RHC within 24 hours associated with 30-day mortality among seriously ill adults?",
    status: "WIP pending manual review",
    graphStatus: "partial",
    faithful: [
      estimate("support-crude-computed", "Unmatched 30-day risk difference", "unadjusted", "computed", "risk_difference", "probability", crude.effect, identification, provenance, [], { method: "difference in observed risks", standardError: crude.standardError }),
      estimate("support-match-reconstruction", "Original matched analysis reconstruction", "faithful", "computed", "odds_ratio", "odds ratio", null, identification, {
        ...provenance,
        cohort: "target: 1,008 matched pairs",
        pipeline: ["paper-specific completion", "paper propensity model", "stochastic constrained matching", "McNemar analysis"],
        fidelity: { ...provenance.fidelity, model: "specified in the paper", estimator: "specified in the paper", reproducibility: "blocked: original matching RNG seed, order, and control-reuse convention unavailable" }
      }, ["Not computed: reproducing an arbitrary deterministic substitute here would make a non-faithful matcher look like the paper's analysis."], { method: "paper-specific matched-pair pipeline unavailable" }),
      estimate("support-match-reference", "Published matched odds ratio", "faithful", "published_reference", "odds_ratio", "odds ratio", 1.24, identification, { ...provenance, cohort: "1,008 published matched pairs", pipeline: ["paper-specific completion", "paper propensity model", "stochastic constrained matching", "McNemar analysis"] }, ["The original random matching order, seed, and control-reuse convention are unavailable; this is a published reference, not a computed oracle."], { method: "published matched-pair analysis", confidenceInterval: [1.03, 1.49], confidenceLevel: 0.95, pValue: 0.03 })
    ],
    exploratory,
    evidenceGroups: [
      { id: "observed-crude", label: "Observed crude comparison", tier: "faithful", estimateIds: ["support-crude-computed"] },
      { id: "published-matched", label: "Published matched analysis", tier: "faithful", estimateIds: ["support-match-reconstruction", "support-match-reference"] },
      { id: "exploratory-adjustment", label: "Exploratory measured adjustment", tier: "exploratory", estimateIds: exploratory.map((item) => item.id) }
    ],
    designSummary: {
      kind: "arm_outcomes",
      outcomeLabel: "30-day mortality risk",
      unit: "probability",
      arms: ["No RHC", "RHC within 24h"],
      comparisons: [
        { id: "unmatched", label: "Observed unmatched cohort", origin: "computed", sampleSize: rows.length, values: [crude.controlMean, crude.treatedMean] },
        { id: "matched", label: "Published matched sample", origin: "published_reference", sampleSize: 2016, values: [0.328, 0.375] }
      ]
    },
    capabilities: capabilities(["unadjusted", "outcome_standardization", "ipw", "matching", "aipw"]),
    data: [datasetSummary("support-rhc", dataset)],
    notes: ["The published odds ratio is kept on its own scale; exploratory methods use a common marginal 30-day risk-difference scale.", "Measured adjustment does not resolve the partial DAG's unrecorded-judgment path."]
  };
}

function nhefsStudy(): LiteratureStudyResult | null {
  const dataset = lookupDataset("nhefs");
  if (!dataset) return null;
  const rows = rowsOf(dataset);
  const identification = observationalIdentification("The teaching graph is partial and cessation is defined using follow-up survival/response.");
  const crude = meanContrast(rows, "qsmk", "wt82_71");
  const ipw = nhefsFaithfulIpw(rows);
  const provenance = runProvenance("observed_cohort", ["nhefs"], "1,566 complete analysis participants (403 quitters)", ["fit chapter 12 denominator logit", "fit intercept-only numerator", "construct stabilized weights", "fit weighted marginal outcome model"], ["hernan-robins-whatif"], { data: "exact public analysis subset", cohort: "exact counts", model: "chapter 12 specification", estimator: "stabilized IPW" });
  const exploratory = pointTreatmentMethods(dataset, {
    treatment: "qsmk", outcome: "wt82_71", covariates: ["sex", "age", "race", "education", "smokeintensity", "smokeyrs", "active", "exercise", "wt71"],
    scale: "mean_difference", unit: "kg", identification, cohort: "1,566 complete analysis participants", sourceIds: ["hernan-robins-whatif"]
  });
  return {
    id: "hernan-robins-nhefs-ch12",
    title: "NHEFS smoking cessation and weight gain",
    question: "What is the average effect of smoking cessation on 10-year weight gain?",
    status: "WIP pending manual review",
    graphStatus: "partial",
    faithful: [
      estimate("nhefs-crude-computed", "Crude quitter/non-quitter difference", "unadjusted", "computed", "mean_difference", "kg", crude.effect, identification, provenance, [], { method: "difference in observed means", standardError: crude.standardError }),
      estimate("nhefs-crude-reference", "Chapter 12 crude reference", "faithful", "published_reference", "mean_difference", "kg", 2.5, identification, { ...provenance, pipeline: ["published reference lookup"] }, [], { method: "published confidence interval", confidenceInterval: [1.7, 3.4], confidenceLevel: 0.95 }),
      estimate("nhefs-ipw-computed", "Chapter 12 stabilized IPW", "faithful", "computed", "mean_difference", "kg", ipw?.effect ?? null, identification, provenance, ipw ? [`Stabilized weights: min ${ipw.minWeight.toFixed(2)}, mean ${ipw.meanWeight.toFixed(2)}, max ${ipw.maxWeight.toFixed(2)}.`] : ["Propensity model could not be fit."], ipw ? { method: "stabilized IPW with weighted mean contrast" } : undefined),
      estimate("nhefs-ipw-reference", "Chapter 12 IPW reference", "faithful", "published_reference", "mean_difference", "kg", 3.4, identification, { ...provenance, pipeline: ["published reference lookup"] }, [], { method: "robust sandwich interval", confidenceInterval: [2.4, 4.5], confidenceLevel: 0.95 })
    ],
    exploratory,
    evidenceGroups: [
      { id: "crude-comparison", label: "Crude comparison", tier: "faithful", estimateIds: ["nhefs-crude-computed", "nhefs-crude-reference"] },
      { id: "ipw-replication", label: "Stabilized IPW replication", tier: "faithful", estimateIds: ["nhefs-ipw-computed", "nhefs-ipw-reference"] },
      { id: "exploratory-adjustment", label: "Exploratory adjustment methods", tier: "exploratory", estimateIds: exploratory.map((item) => item.id) }
    ],
    capabilities: capabilities(["unadjusted", "outcome_standardization", "ipw", "aipw"]),
    data: [datasetSummary("nhefs", dataset)],
    notes: ["The full treatment and outcome columns now ship with the former covariates-only asset.", "The book itself presents this as a deliberately imperfect target-trial alignment; provenance preserves that warning."]
  };
}

interface PointMethodSpec {
  treatment: string;
  outcome: string;
  covariates: string[];
  scale: Extract<EffectScale, "mean_difference" | "risk_difference">;
  unit: string;
  identification: IdentificationAssessment;
  cohort: string;
  sourceIds: string[];
}

function pointTreatmentMethods(dataset: NonNullable<ReturnType<typeof lookupDataset>>, spec: PointMethodSpec): AnalysisEstimate[] {
  const raw = rowsOf(dataset).filter((row) => [spec.treatment, spec.outcome, ...spec.covariates].every((key) => Number.isFinite(num(row, key))));
  if (raw.length === 0) return [];
  const design = standardizedDesign(raw, spec.covariates);
  const treatment = raw.map((row) => num(row, spec.treatment));
  const outcome = raw.map((row) => num(row, spec.outcome));
  const propensity = logisticFit(design, treatment)?.predictions.map((value) => Math.max(0.01, Math.min(0.99, value))) ?? null;
  const outcomeDesign = design.map((row, index) => [1, treatment[index]!, ...row.slice(1)]);
  const outcomeFit = linearFit(outcomeDesign, outcome);
  const predict = (index: number, arm: 0 | 1) => outcomeFit ? dot([1, arm, ...design[index]!.slice(1)], outcomeFit.beta) : Number.NaN;
  const crude = meanContrast(raw, spec.treatment, spec.outcome);
  const standardized = outcomeFit ? mean(raw.map((_, index) => predict(index, 1))) - mean(raw.map((_, index) => predict(index, 0))) : null;
  const ipw = propensity ? normalizedIpw(treatment, outcome, propensity) : null;
  const matched = propensity ? propensityMatch(treatment, outcome, propensity) : null;
  const aipw = propensity && outcomeFit ? mean(raw.map((_, index) => {
    const a = treatment[index]!;
    const y = outcome[index]!;
    const p = propensity[index]!;
    const m1 = predict(index, 1);
    const m0 = predict(index, 0);
    return m1 - m0 + a * (y - m1) / p - (1 - a) * (y - m0) / (1 - p);
  })) : null;
  const provenance = runProvenance("observed_cohort", [dataset.name], spec.cohort, ["complete-case analysis table", "fit stated nuisance model", "compute common-scale marginal contrast"], spec.sourceIds, { data: "embedded public rows", cohort: spec.cohort, estimator: "exploratory common implementation" });
  const diag = [`${raw.length.toLocaleString()} complete rows; all exploratory methods target the same ${spec.scale.replaceAll("_", " ")} scale.`];
  return [
    estimate(`${dataset.name}-crude`, "Crude (unadjusted)", "unadjusted", "computed", spec.scale, spec.unit, crude.effect, spec.identification, provenance, diag, { method: "difference in observed means", standardError: crude.standardError }),
    estimate(`${dataset.name}-standardized`, "Outcome standardization", "exploratory", "computed", spec.scale, spec.unit, standardized, spec.identification, provenance, diag),
    estimate(`${dataset.name}-ipw`, "Inverse-probability weighting", "exploratory", "computed", spec.scale, spec.unit, ipw, spec.identification, provenance, diag),
    estimate(`${dataset.name}-matching`, "Propensity matching", "exploratory", "computed", spec.scale, spec.unit, matched, spec.identification, { ...provenance, pipeline: [...provenance.pipeline, "deterministic 1:1 nearest-neighbor matching without replacement"] }, [...diag, "Exploratory matching is not the paper-specific SUPPORT matcher."]),
    estimate(`${dataset.name}-aipw`, "Augmented IPW", "exploratory", "computed", spec.scale, spec.unit, aipw, spec.identification, provenance, diag)
  ];
}

function nhefsFaithfulIpw(rows: Array<Record<string, number>>): { effect: number; minWeight: number; meanWeight: number; maxWeight: number } | null {
  const continuous = ["age", "smokeintensity", "smokeyrs", "wt71"];
  const stats = Object.fromEntries(continuous.map((key) => {
    const values = rows.map((row) => num(row, key));
    const center = mean(values);
    const sd = Math.sqrt(mean(values.map((value) => (value - center) ** 2))) || 1;
    return [key, { center, sd }];
  }));
  const categories = ["education", "active", "exercise"];
  const levels: Record<string, number[]> = Object.fromEntries(categories.map((key) => [key, [...new Set(rows.map((row) => num(row, key)))].sort((a, b) => a - b).slice(1)]));
  const design = rows.map((row) => {
    const out = [1, num(row, "sex"), num(row, "race")];
    for (const key of continuous) {
      const stat = stats[key]!;
      const z = (num(row, key) - stat.center) / stat.sd;
      out.push(z, z * z);
    }
    for (const key of categories) for (const level of levels[key] ?? []) out.push(num(row, key) === level ? 1 : 0);
    return out;
  });
  const treatment = rows.map((row) => num(row, "qsmk"));
  const fit = logisticFit(design, treatment);
  if (!fit) return null;
  const marginal = mean(treatment);
  const weights = treatment.map((arm, index) => {
    const p = Math.max(0.001, Math.min(0.999, fit.predictions[index]!));
    return arm === 1 ? marginal / p : (1 - marginal) / (1 - p);
  });
  const treated = weightedMean(rows.map((row) => num(row, "wt82_71")), weights, treatment.map((arm) => arm === 1));
  const untreated = weightedMean(rows.map((row) => num(row, "wt82_71")), weights, treatment.map((arm) => arm === 0));
  if (treated === null || untreated === null) return null;
  return { effect: treated - untreated, minWeight: Math.min(...weights), meanWeight: mean(weights), maxWeight: Math.max(...weights) };
}

function observationalIdentification(detail: string, openPaths: string[] = []): IdentificationAssessment {
  return assessIdentification({
    route: "dag_adjustment",
    graphStatus: "partial",
    openPaths,
    assumptions: [
      { id: "exchangeability", label: "Conditional exchangeability", status: "unassessed", detail },
      { id: "positivity", label: "Positivity", status: "accepted", detail: "Evaluated diagnostically, not proven by estimator choice." },
      { id: "consistency", label: "Consistency", status: "accepted", detail: "The recorded treatment is treated as the intervention of interest." }
    ]
  });
}

function estimate(id: string, label: string, role: AnalysisEstimate["role"], origin: AnalysisEstimate["origin"], scale: EffectScale, unit: string, value: number | null, identification: IdentificationAssessment, provenance: AnalysisRunProvenance, diagnostics: string[], uncertainty?: AnalysisEstimate["uncertainty"]): AnalysisEstimate {
  return { id, label, role, origin, scale, unit, estimate: value, identification, provenance, diagnostics, ...(uncertainty ? { uncertainty } : {}) };
}

function runProvenance(inputKind: AnalysisRunProvenance["inputKind"], datasetIds: string[], cohort: string, pipeline: string[], sourceIds: string[], fidelity: AnalysisRunProvenance["fidelity"]): AnalysisRunProvenance {
  return { inputKind, datasetIds, cohort, pipeline, implementation: VERSION, deterministic: true, sourceIds, fidelity };
}

function capabilities(relevant: MethodCapability["id"][]): MethodCapability[] {
  const active = new Set(relevant);
  return METHOD_CAPABILITIES.map((capability) => active.has(capability.id) ? capability : { ...capability, note: capability.status === "planned" ? capability.note : `Not run in this design: ${capability.note}` });
}

function datasetSummary(id: string, dataset: NonNullable<ReturnType<typeof lookupDataset>>): LiteratureStudyResult["data"][number] {
  return { datasetId: id, rows: dataset.rows.length, columns: dataset.columns.length, fingerprint: dataset.asset?.sha256 ?? "legacy-unfingerprinted", source: dataset.source };
}

function rowsOf(dataset: NonNullable<ReturnType<typeof lookupDataset>>): Array<Record<string, number>> {
  return dataset.rows.map((values) => Object.fromEntries(dataset.columns.map((column, index) => [column, values[index] ?? Number.NaN])));
}

function num(row: Record<string, number>, key: string): number {
  return row[key] ?? Number.NaN;
}

function standardizedDesign(rows: Array<Record<string, number>>, covariates: string[]): number[][] {
  const stats = covariates.map((key) => {
    const values = rows.map((row) => num(row, key));
    const center = mean(values);
    const sd = Math.sqrt(mean(values.map((value) => (value - center) ** 2))) || 1;
    return { key, center, sd };
  });
  return rows.map((row) => [1, ...stats.map((item) => (num(row, item.key) - item.center) / item.sd)]);
}

function logisticFit(design: number[][], response: number[]): { beta: number[]; predictions: number[] } | null {
  if (!design[0]) return null;
  let beta = new Array(design[0].length).fill(0);
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const working: number[] = [];
    const weights: number[] = [];
    for (let i = 0; i < design.length; i += 1) {
      const eta = dot(design[i]!, beta);
      const mu = sigmoid(eta);
      const variance = Math.max(1e-5, mu * (1 - mu));
      working.push(eta + (response[i]! - mu) / variance);
      weights.push(variance);
    }
    const next = solveNormalEquations(design, working, weights, { ridge: 1e-7 });
    if (!next || !next.every(Number.isFinite)) return null;
    const delta = next.reduce((sum, value, index) => sum + Math.abs(value - beta[index]!), 0);
    beta = next;
    if (delta < 1e-9) break;
  }
  return { beta, predictions: design.map((row) => sigmoid(dot(row, beta))) };
}

function linearFit(design: number[][], response: number[]): { beta: number[]; se: number[] } | null {
  if (!design[0] || design.length <= design[0].length) return null;
  const beta = solveNormalEquations(design, response, new Array(design.length).fill(1), { ridge: 1e-10 });
  if (!beta) return null;
  const residual = response.map((value, index) => value - dot(design[index]!, beta));
  const sigma2 = residual.reduce((sum, value) => sum + value * value, 0) / Math.max(1, design.length - beta.length);
  const xtx = Array.from({ length: beta.length }, (_, i) => Array.from({ length: beta.length }, (_, j) => design.reduce((sum, row) => sum + row[i]! * row[j]!, 0)));
  const inverse = invert(xtx);
  const se = inverse ? inverse.map((row, index) => Math.sqrt(Math.max(0, row[index]! * sigma2))) : new Array(beta.length).fill(Number.NaN);
  return { beta, se };
}

function invert(matrix: number[][]): number[][] | null {
  const size = matrix.length;
  const columns: number[][] = [];
  for (let column = 0; column < size; column += 1) {
    const unit = new Array(size).fill(0); unit[column] = 1;
    const solved = gaussianSolve(matrix.map((row) => [...row]), unit, { pivotTolerance: 1e-12 });
    if (!solved) return null;
    columns.push(solved);
  }
  return Array.from({ length: size }, (_, row) => columns.map((column) => column[row]!));
}

function meanContrast(rows: Array<Record<string, number>>, treatment: string, outcome: string): { effect: number; standardError: number; treatedMean: number; controlMean: number } {
  const treated = rows.filter((row) => num(row, treatment) === 1 && Number.isFinite(num(row, outcome))).map((row) => num(row, outcome));
  const untreated = rows.filter((row) => num(row, treatment) === 0 && Number.isFinite(num(row, outcome))).map((row) => num(row, outcome));
  const treatedMean = mean(treated);
  const controlMean = mean(untreated);
  return { effect: treatedMean - controlMean, standardError: Math.sqrt(sampleVariance(treated) / treated.length + sampleVariance(untreated) / untreated.length), treatedMean, controlMean };
}

function normalizedIpw(treatment: number[], outcome: number[], propensity: number[]): number | null {
  const treated = weightedMean(outcome, treatment.map((arm, index) => arm / propensity[index]!), treatment.map((arm) => arm === 1));
  const untreated = weightedMean(outcome, treatment.map((arm, index) => (1 - arm) / (1 - propensity[index]!)), treatment.map((arm) => arm === 0));
  return treated === null || untreated === null ? null : treated - untreated;
}

function propensityMatch(treatment: number[], outcome: number[], propensity: number[]): number | null {
  const treated = treatment.map((arm, index) => ({ arm, index, p: propensity[index]! })).filter((item) => item.arm === 1).sort((a, b) => a.p - b.p);
  const controls = treatment.map((arm, index) => ({ arm, index, p: propensity[index]! })).filter((item) => item.arm === 0).sort((a, b) => a.p - b.p);
  const available = new Set(controls.map((item) => item.index));
  const differences: number[] = [];
  for (const unit of treated) {
    let best: (typeof controls)[number] | null = null;
    let distance = Number.POSITIVE_INFINITY;
    for (const control of controls) {
      if (!available.has(control.index)) continue;
      const candidate = Math.abs(unit.p - control.p);
      if (candidate < distance) { best = control; distance = candidate; }
    }
    if (!best) break;
    available.delete(best.index);
    differences.push(outcome[unit.index]! - outcome[best.index]!);
  }
  return differences.length ? mean(differences) : null;
}

function weightedMean(values: number[], weights: number[], include: boolean[]): number | null {
  let numerator = 0; let denominator = 0;
  for (let i = 0; i < values.length; i += 1) if (include[i] && Number.isFinite(values[i]) && Number.isFinite(weights[i]) && weights[i]! > 0) { numerator += values[i]! * weights[i]!; denominator += weights[i]!; }
  return denominator > 0 ? numerator / denominator : null;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function sampleVariance(values: number[]): number {
  const center = mean(values);
  return values.reduce((sum, value) => sum + (value - center) ** 2, 0) / Math.max(1, values.length - 1);
}

function choose(n: number, k: number): number {
  let value = 1;
  for (let i = 1; i <= k; i += 1) value = value * (n - k + i) / i;
  return value;
}
