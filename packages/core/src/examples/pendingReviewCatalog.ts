import { normalizeEdgeMechanism, normalizeGraphDocumentMetadata } from "../graph/index";
import type { LegacyGraphDocument } from "../compatibility/types";
import type { NodeMechanism } from "../simulation/types";
import type { VariableValueType } from "../graph/types";
import { addPlasmodeCovariates, setExampleSampleSize, setNode, setVariable, ZERO_NOISE } from "./builders";
import type { ExampleModel, ExampleReviewDraft } from "./catalog";

type PendingExample = Omit<ExampleModel, "reviewStatus"> & { draft: ExampleReviewDraft };

function pending(example: PendingExample): ExampleModel {
  return { ...example, reviewStatus: "pending_review" };
}

function categoriesFor(kind: VariableValueType): string[] {
  if (kind === "binary") return ["no", "yes"];
  if (kind === "ordinal") return ["low", "moderate", "high"];
  if (kind === "categorical") return ["category A", "category B", "category C"];
  return [];
}

function mechanismFor(kind: VariableValueType, hasParents: boolean): Partial<NodeMechanism> {
  if (kind === "binary") return hasParents
    ? { combiner: "bernoulli_logit", intercept: -0.4, noise: ZERO_NOISE }
    : { distribution: { kind: "bernoulli", p: 0.4 }, noise: ZERO_NOISE };
  if (kind === "count") return hasParents
    ? { combiner: "poisson_log", intercept: 0.5, noise: ZERO_NOISE }
    : { distribution: { kind: "poisson", lambda: 2 }, noise: ZERO_NOISE };
  if (kind === "positive") return hasParents
    ? { combiner: "gamma_log", intercept: 0.4, noise: { kind: "normal", mean: 0, sd: 0.25 } }
    : { distribution: { kind: "gamma", shape: 3, scale: 1 }, noise: ZERO_NOISE };
  if (kind === "proportion") return hasParents
    ? { combiner: "bounded_logistic", noise: { kind: "normal", mean: 0, sd: 0.25 } }
    : { distribution: { kind: "beta", alpha: 2, beta: 2 }, noise: ZERO_NOISE };
  if (kind === "semicontinuous") return {
    combiner: "positive_softplus",
    intercept: 1,
    noise: { kind: "gamma", shape: 4, scale: 0.25 },
    gate: { intercept: -0.5, coefficients: {} }
  };
  if (kind === "categorical" || kind === "ordinal") return hasParents
    ? { combiner: "additive", intercept: 0, noise: { kind: "normal", mean: 0, sd: 0.6 } }
    : { distribution: { kind: "categorical", weights: [1, 1, 1] }, noise: ZERO_NOISE };
  return hasParents
    ? { combiner: "additive", noise: { kind: "normal", mean: 0, sd: 1 } }
    : { distribution: { kind: "normal", mean: 0, sd: 1 }, noise: ZERO_NOISE };
}

/** Give review drafts inspectable response families without pretending their numerical DGPs are approved. */
export function configurePendingReviewExample(document: LegacyGraphDocument, example: ExampleModel): LegacyGraphDocument {
  const draft = example.draft;
  if (!draft) return document;
  // SUPPORT is a real observed-row replay configured with exact response families and table attachments.
  // Replacing those mechanisms with generic WIP placeholders would simulate on top of the patient records.
  if (example.id === "wip-support-rhc") return document;
  const targets = new Set(document.graph.edges.map((edge) => edge.target));
  for (const [id, kind] of Object.entries(draft.nodeTypes)) {
    const categories = categoriesFor(kind);
    setVariable(document, id, {
      valueType: kind,
      categories,
      simulation: { mode: categories.length > 0 || kind === "binary" || kind === "count" ? "single_draw" : "expected_value" }
    });
    setNode(document, id, mechanismFor(kind, targets.has(id)));
  }
  if (example.id === "wip-dose-schedule") configureDoseScheduleQuestionPrototype(document);
  if (example.outputModule?.startsWith("literature-")) {
    configureLiteratureObservedReplay(document, example.id);
    configureLiteratureCausalBasis(document, example.outputModule);
  }
  return document;
}

function configureLiteratureObservedReplay(document: LegacyGraphDocument, exampleId: string): void {
  const replay = (dataset: string, columns: Array<{ id: string; column: string }>) => {
    setExampleSampleSize(document, 1600);
    setVariable(document, "Row_source", {
      description: `Shared row index into the embedded ${dataset} analysis table. This is replay plumbing, not a study variable.`,
      valueType: "continuous",
      unit: "row"
    });
    addPlasmodeCovariates(document, "Row_source", dataset, columns);
  };

  if (exampleId === "wip-literature-fisher-tea") {
    // There is no realized cup-level dataset in Fisher's prospective example. Keep the canvas variables
    // non-degenerate, but independent: the exact assignment calculation below is the study result, and no
    // causal response function or observed classification has been supplied.
    for (const node of document.graph.nodes) setNode(document, node.id, mechanismFor(node.variable.valueType, false));
  }

  if (exampleId === "wip-literature-lalonde-1986") {
    replay("lalonde-psid1", [
      { id: "Age", column: "age" },
      { id: "Education", column: "education" },
      { id: "Black", column: "black" },
      { id: "Hispanic", column: "hispanic" },
      { id: "Married", column: "married" },
      { id: "No_degree", column: "nodegree" },
      { id: "Earnings_1975", column: "re75" },
      { id: "NSW_program", column: "treat" },
      { id: "Earnings_1978", column: "re78" }
    ]);
    setVariable(document, "Age", { description: "Age at baseline.", unit: "years" });
    setVariable(document, "Education", { description: "Completed years of education at baseline.", unit: "years" });
    setVariable(document, "Black", { categories: ["No", "Yes"], description: "Black race indicator in the released analysis table." });
    setVariable(document, "Hispanic", { categories: ["No", "Yes"], description: "Hispanic ethnicity indicator in the released analysis table." });
    setVariable(document, "Married", { categories: ["No", "Yes"], description: "Married at baseline." });
    setVariable(document, "No_degree", { categories: ["Has degree", "No degree"], description: "No high-school degree at baseline." });
    setVariable(document, "Earnings_1975", { description: "Pre-program earnings in 1975 dollars as represented in the paper file.", unit: "1982 USD" });
    setVariable(document, "NSW_program", { categories: ["PSID comparison", "NSW participant"], description: "NSW participation indicator in the observational comparison." });
    setVariable(document, "Earnings_1978", { description: "Post-program earnings in 1978 as represented in the paper file.", unit: "1982 USD" });
  } else if (exampleId === "wip-literature-card-krueger") {
    replay("card-krueger-analysis", [
      { id: "Minimum_wage_increase", column: "state" },
      { id: "Baseline_FTE", column: "fte1" },
      { id: "Post_FTE", column: "fte2" }
    ]);
    setVariable(document, "Minimum_wage_increase", {
      categories: ["Pennsylvania comparison", "New Jersey policy"],
      description: "State/policy-group indicator: New Jersey stores were exposed to the 1992 minimum-wage increase.",
      unit: ""
    });
    setVariable(document, "Baseline_FTE", { description: "Wave-one full-time-equivalent staffing: full-time + 0.5 × part-time + managers.", unit: "FTE" });
    setVariable(document, "Post_FTE", { description: "Wave-two full-time-equivalent staffing on the same definition.", unit: "FTE" });
  } else if (exampleId === "wip-literature-nhefs-ch12") {
    replay("nhefs", [
      { id: "Sex", column: "sex" },
      { id: "Age", column: "age" },
      { id: "Race", column: "race" },
      { id: "Education", column: "education" },
      { id: "Smoking_intensity", column: "smokeintensity" },
      { id: "Years_smoking", column: "smokeyrs" },
      { id: "Activity", column: "active" },
      { id: "Exercise", column: "exercise" },
      { id: "Baseline_weight", column: "wt71" },
      { id: "Smoking_cessation", column: "qsmk" },
      { id: "Weight_gain", column: "wt82_71" }
    ]);
    setVariable(document, "Sex", { categories: ["Male", "Female"], description: "Baseline sex (1 = female).", unit: "" });
    setVariable(document, "Age", { description: "Age at baseline.", unit: "years" });
    setVariable(document, "Race", { categories: ["0", "1"], description: "Race indicator as coded in the chapter analysis table.", unit: "" });
    // The source uses codes 1–5. Treating them as a three-level ordinal silently clipped observed rows.
    setVariable(document, "Education", { valueType: "continuous", categories: [], description: "Ordered education code (1–5) in the chapter analysis table.", unit: "level code" });
    setVariable(document, "Smoking_intensity", { description: "Cigarettes smoked per day at baseline.", unit: "cigarettes/day" });
    setVariable(document, "Years_smoking", { description: "Years of smoking at baseline.", unit: "years" });
    setVariable(document, "Activity", { categories: ["0", "1", "2"], description: "Baseline activity code in the chapter analysis table.", unit: "level code" });
    setVariable(document, "Exercise", { categories: ["Much", "Some", "Little or none"], description: "Recreational exercise at baseline (0 = much, 1 = some, 2 = little or none).", unit: "" });
    setVariable(document, "Baseline_weight", { description: "Body weight at the baseline visit.", unit: "kg" });
    setVariable(document, "Smoking_cessation", { categories: ["Continued smoking", "Quit smoking"], description: "Quit smoking between baseline and follow-up.", unit: "" });
    setVariable(document, "Weight_gain", { description: "Weight change from baseline to the 1982 follow-up.", unit: "kg" });
  }

  // Literature arrows describe the assumptions map. Unless an arrow belongs to the joint-row source,
  // the cited analyses do not supply a numerical data-generating response function for it.
  for (const edge of document.graph.edges) {
    if (edge.source === "Row_source") continue;
    const mechanism = normalizeEdgeMechanism(document.simulation.edges[edge.id]);
    document.simulation.edges[edge.id] = { ...mechanism, enabled: false };
  }
}

function configureLiteratureCausalBasis(document: LegacyGraphDocument, moduleId: string): void {
  const sourceByModule: Record<string, string> = {
    "literature-fisher-tea": "fisher-1935-doe",
    "literature-lalonde-1986": "lalonde-1986-aer",
    "literature-card-krueger": "card-krueger-1994-aer",
    "literature-nhefs-ch12": "hernan-robins-whatif"
  };
  const sourceId = sourceByModule[moduleId] ?? "literature-source";
  document.metadata = normalizeGraphDocumentMetadata({
    ...document.metadata,
    causal: {
      status: "partial",
      completeFor: [],
      edgeAssertions: Object.fromEntries(document.graph.edges
        .filter((edge) => edge.source !== "Row_source")
        .map((edge) => [edge.id, {
        origin: "analyst_authored" as const,
        support: "interpretive" as const,
        certainty: "asserted" as const,
        sourceIds: [sourceId],
        note: "Working causal interpretation for the WIP example; the source did not publish this arrow-by-arrow DAG."
      }]))
    }
  });
}

const SUPPORT_RHC_CONFOUNDERS = [
  "Age", "Sex", "Primary_disease", "Predicted_survival", "Functional_status", "APACHE_score", "Coma_score", "DNR_day1"
] as const;
const SUPPORT_RHC_OUTCOMES = ["Death_30d", "Days_alive_30d", "Death_180d"] as const;
const SUPPORT_RHC_CODE = [
  "dag {",
  '  Row_source [latent,label="SUPPORT rows (replay)",pos="0,5.4"]',
  '  Age [adjusted,label="age",pos="-3.5,3.7"]',
  '  Sex [adjusted,label="sex",pos="-2.5,4.0"]',
  '  Primary_disease [adjusted,label="primary disease",pos="-1.5,4.15"]',
  '  Predicted_survival [adjusted,label="predicted 2m survival",pos="-0.5,4.2"]',
  '  Functional_status [adjusted,label="functional status",pos="0.5,4.2"]',
  '  APACHE_score [adjusted,label="APACHE III",pos="1.5,4.15"]',
  '  Coma_score [adjusted,label="coma score",pos="2.5,4.0"]',
  '  DNR_day1 [adjusted,label="DNR day 1",pos="3.5,3.7"]',
  '  Unrecorded_judgment [latent,label="unrecorded clinical judgment",pos="-3.4,1.8"]',
  '  RHC_24h [exposure,label="RHC within 24h",pos="0,0.8"]',
  '  Death_30d [outcome,label="death by 30d",pos="-2.0,-2.0"]',
  '  Days_alive_30d [outcome,label="days alive through 30d",pos="0,-2.2"]',
  '  Death_180d [outcome,label="death by 180d",pos="2.0,-2.0"]',
  ...SUPPORT_RHC_CONFOUNDERS.map((node) => `  Row_source -> ${node}`),
  "  Row_source -> RHC_24h",
  ...SUPPORT_RHC_OUTCOMES.map((node) => `  Row_source -> ${node}`),
  ...SUPPORT_RHC_CONFOUNDERS.flatMap((node) => [
    `  ${node} -> RHC_24h`,
    ...SUPPORT_RHC_OUTCOMES.map((outcome) => `  ${node} -> ${outcome}`)
  ]),
  "  Unrecorded_judgment -> RHC_24h",
  ...SUPPORT_RHC_OUTCOMES.map((node) => `  Unrecorded_judgment -> ${node}`),
  ...SUPPORT_RHC_OUTCOMES.map((node) => `  RHC_24h -> ${node}`),
  "}"
].join("\n");

function configureDoseScheduleQuestionPrototype(document: LegacyGraphDocument): void {
  const always = {
    id: "dose-always",
    label: "dose at every visit",
    description: "Set Dose_t1, Dose_t2, and Dose_t3 to 1.",
    kind: "static" as const,
    assignments: ["Dose_t1", "Dose_t2", "Dose_t3"].map((variable) => ({ variable, value: 1 })),
    rules: []
  };
  const never = {
    id: "dose-never",
    label: "no dose",
    description: "Set every scheduled dose to 0.",
    kind: "static" as const,
    assignments: ["Dose_t1", "Dose_t2", "Dose_t3"].map((variable) => ({ variable, value: 0 })),
    rules: []
  };
  const firstOnly = {
    id: "dose-first-only",
    label: "first visit only",
    description: "Set Dose_t1=1 and later doses to 0.",
    kind: "static" as const,
    assignments: [
      { variable: "Dose_t1", value: 1 },
      { variable: "Dose_t2", value: 0 },
      { variable: "Dose_t3", value: 0 }
    ],
    rules: []
  };
  document.metadata = normalizeGraphDocumentMetadata({
    ...document.metadata,
    longitudinal: {
      timePoints: [
        { id: "t0", label: "visit 1", order: 0 },
        { id: "t1", label: "visit 2", order: 1 },
        { id: "t2", label: "visit 3", order: 2 },
        { id: "t3", label: "endpoint", order: 3 }
      ],
      variables: {
        Baseline_risk: { series: "risk", time: "t0", role: "baseline" },
        Dose_t1: { series: "dose", time: "t0", role: "treatment" },
        Toxicity_t1: { series: "toxicity", time: "t1", role: "time_varying_confounder" },
        Response_t1: { series: "response", time: "t1", role: "time_varying_confounder" },
        Dose_t2: { series: "dose", time: "t1", role: "treatment" },
        Toxicity_t2: { series: "toxicity", time: "t2", role: "time_varying_confounder" },
        Response_t2: { series: "response", time: "t2", role: "time_varying_confounder" },
        Dose_t3: { series: "dose", time: "t2", role: "treatment" },
        Final_response: { series: "endpoint", time: "t3", role: "outcome" },
        Severe_toxicity: { series: "endpoint", time: "t3", role: "outcome" },
        Quality_of_life: { series: "endpoint", time: "t3", role: "outcome" },
        Treatment_cost: { series: "endpoint", time: "t3", role: "outcome" }
      },
      treatmentStrategies: [always, never, firstOnly],
      estimands: [
        { id: "dose-always-vs-never", label: "every visit vs none", type: "mean_difference", outcome: "Final_response", strategies: [always.id, never.id], population: "all patients", horizon: "endpoint" },
        { id: "dose-first-vs-never", label: "first visit only vs none", type: "mean_difference", outcome: "Final_response", strategies: [firstOnly.id, never.id], population: "all patients", horizon: "endpoint" }
      ],
      censoring: [],
      survivalOutputs: []
    }
  });
}

export const PENDING_REVIEW_EXAMPLES: ExampleModel[] = [
  pending({
    id: "wip-weight-loss-benefit-risk",
    title: "Weight-loss drug: benefit, harm, and cost",
    domain: "outcomes",
    summary: "One treatment decision with weight, adverse-event, discontinuation, hospitalization, and cost endpoints.",
    draft: {
      dataShape: "Patient-level trial or registry; continuous, ordinal, binary, and two-part outcomes with discontinuation.",
      logic: "Early weight change carries benefit while nausea can cause discontinuation; baseline risk jointly affects treatment and every downstream endpoint.",
      userValue: "Lets users ask whether an intervention is worthwhile without reducing benefit, tolerability, safety, and cost to one artificial score.",
      nodeTypes: { Baseline_risk: "continuous", Drug: "binary", Early_weight_change: "continuous", Nausea_grade: "ordinal", Discontinuation: "binary", Weight_12m: "continuous", Hospitalization: "binary", Healthcare_cost: "semicontinuous" }
    },
    code: `dag {
  Baseline_risk [adjusted,label="baseline metabolic risk"]
  Drug [exposure,label="weight-loss drug"]
  Early_weight_change [label="early weight change"]
  Nausea_grade [outcome,label="nausea grade"]
  Discontinuation [selected,label="discontinued treatment"]
  Weight_12m [outcome,label="weight at 12 months"]
  Hospitalization [outcome,label="hospitalized"]
  Healthcare_cost [outcome,label="healthcare cost"]
  Baseline_risk -> Drug
  Baseline_risk -> Early_weight_change
  Baseline_risk -> Nausea_grade
  Baseline_risk -> Weight_12m
  Baseline_risk -> Hospitalization
  Baseline_risk -> Healthcare_cost
  Drug -> Early_weight_change
  Drug -> Nausea_grade
  Drug -> Discontinuation
  Drug -> Weight_12m
  Drug -> Hospitalization
  Drug -> Healthcare_cost
  Early_weight_change -> Weight_12m
  Nausea_grade -> Discontinuation
  Discontinuation -> Weight_12m
}`
  }),
  pending({
    id: "wip-oncology-response-toxicity-survival",
    title: "Cancer treatment: response, toxicity, and survival",
    domain: "outcomes",
    summary: "Treatment response, toxicity grades, later dosing, progression, mortality, and quality of life in one temporal graph.",
    draft: {
      dataShape: "Repeated oncology visits with ordinal grades, binary events, and a continuous patient-reported endpoint.",
      logic: "Early tumor response and toxicity change later dose; both disease and treatment then shape progression, death, and quality of life.",
      userValue: "Shows why the treatment with the best tumor response need not be the best patient-level decision.",
      nodeTypes: { Baseline_disease: "continuous", Treatment: "categorical", Tumor_3m: "continuous", Response_category: "ordinal", Toxicity_grade: "ordinal", Later_dose: "continuous", Progression: "binary", Death: "binary", Quality_of_life: "continuous" }
    },
    code: `dag {
  Baseline_disease [adjusted,label="baseline disease burden"]
  Treatment [exposure,label="treatment regimen"]
  Tumor_3m [label="tumor burden at 3m"]
  Response_category [outcome,label="response category"]
  Toxicity_grade [outcome,label="toxicity grade"]
  Later_dose [label="later dose intensity"]
  Progression [outcome,label="progression"]
  Death [outcome,label="death"]
  Quality_of_life [outcome,label="quality of life"]
  Baseline_disease -> Treatment
  Baseline_disease -> Tumor_3m
  Baseline_disease -> Toxicity_grade
  Baseline_disease -> Progression
  Baseline_disease -> Death
  Baseline_disease -> Quality_of_life
  Treatment -> Tumor_3m
  Treatment -> Toxicity_grade
  Treatment -> Later_dose
  Treatment -> Progression
  Treatment -> Death
  Treatment -> Quality_of_life
  Tumor_3m -> Response_category
  Tumor_3m -> Later_dose
  Tumor_3m -> Progression
  Toxicity_grade -> Later_dose
  Toxicity_grade -> Quality_of_life
  Later_dose -> Progression
  Later_dose -> Death
  Progression -> Death
  Progression -> Quality_of_life
}`
  }),
  pending({
    id: "wip-icu-survival-recovery",
    title: "ICU care: survival versus recovery",
    domain: "outcomes",
    summary: "Death, length of stay, discharge destination, readmission, and functional recovery expose truncation by death.",
    draft: {
      dataShape: "Critical-care episode plus follow-up; mortality, positive duration, destination category, count, and ordinal function.",
      logic: "Aggressive care can affect survival and recovery differently; death determines whether several recovery outcomes are even defined.",
      userValue: "Makes survivor-only comparisons and competing clinical goals visible before users choose an estimand.",
      nodeTypes: { Severity: "continuous", Aggressive_care: "binary", Death: "binary", Length_of_stay: "positive", Discharge_destination: "categorical", Readmissions: "count", Functional_status: "ordinal" }
    },
    code: `dag {
  Severity [adjusted,label="admission severity"]
  Aggressive_care [exposure,label="aggressive ICU care"]
  Death [outcome,label="death in hospital"]
  Length_of_stay [outcome,label="length of stay"]
  Discharge_destination [outcome,label="discharge destination"]
  Readmissions [outcome,label="90-day readmissions"]
  Functional_status [outcome,label="90-day functional status"]
  Severity -> Aggressive_care
  Severity -> Death
  Severity -> Length_of_stay
  Severity -> Discharge_destination
  Severity -> Readmissions
  Severity -> Functional_status
  Aggressive_care -> Death
  Aggressive_care -> Length_of_stay
  Aggressive_care -> Discharge_destination
  Aggressive_care -> Readmissions
  Aggressive_care -> Functional_status
  Death -> Length_of_stay
  Death -> Discharge_destination
  Death -> Functional_status
  Discharge_destination -> Readmissions
  Discharge_destination -> Functional_status
}`
  }),
  pending({
    id: "wip-school-multilevel-outcomes",
    title: "School intervention across outcome levels",
    domain: "outcomes",
    summary: "School context and teacher support feed student achievement, attendance, graduation, incidents, and attrition.",
    draft: {
      dataShape: "Students nested in classrooms and schools; continuous, proportion, binary, and count outcomes plus attrition.",
      logic: "Cluster context affects program uptake and student endpoints; engagement is an intermediate response, not a baseline adjustment variable.",
      userValue: "Helps education users keep student and school-level questions distinct while seeing trade-offs beyond test scores.",
      nodeTypes: { School_context: "continuous", Teacher_support: "continuous", Baseline_achievement: "continuous", Program: "binary", Engagement: "continuous", Test_score: "continuous", Attendance: "proportion", Graduation: "binary", Incidents: "count", Attrition: "binary" }
    },
    code: `dag {
  School_context [adjusted,label="school context"]
  Teacher_support [adjusted,label="teacher support"]
  Baseline_achievement [adjusted,label="baseline achievement"]
  Program [exposure,label="school program"]
  Engagement [label="student engagement"]
  Test_score [outcome,label="test score"]
  Attendance [outcome,label="attendance rate"]
  Graduation [outcome,label="graduated"]
  Incidents [outcome,label="disciplinary incidents"]
  Attrition [selected,label="lost to follow-up"]
  School_context -> Program
  School_context -> Engagement
  School_context -> Test_score
  School_context -> Attendance
  School_context -> Graduation
  School_context -> Incidents
  Teacher_support -> Program
  Teacher_support -> Engagement
  Teacher_support -> Test_score
  Baseline_achievement -> Program
  Baseline_achievement -> Test_score
  Baseline_achievement -> Graduation
  Baseline_achievement -> Attrition
  Program -> Engagement
  Program -> Test_score
  Program -> Attendance
  Program -> Graduation
  Program -> Incidents
  Program -> Attrition
  Engagement -> Test_score
  Engagement -> Attendance
  Engagement -> Graduation
}`
  }),
  pending({
    id: "wip-product-funnel-outcomes",
    title: "Product experiment: funnel and guardrails",
    domain: "outcomes",
    summary: "Click, feature use, revenue, latency, churn, and support contacts connect the funnel to user costs.",
    draft: {
      dataShape: "User-level experiment with binary, count, two-part revenue, positive latency, and eventual churn outcomes.",
      logic: "The campaign changes early funnel behavior and technical load, which can lift revenue while worsening churn or support burden.",
      userValue: "Gives product teams one causal picture for conversion metrics and guardrails instead of separate dashboards with unclear relationships.",
      nodeTypes: { User_intent: "continuous", Device: "categorical", Campaign: "binary", Click: "binary", Feature_use: "count", Revenue: "semicontinuous", Latency: "positive", Churn: "binary", Support_contacts: "count" }
    },
    code: `dag {
  User_intent [adjusted,label="user intent"]
  Device [adjusted,label="device class"]
  Campaign [exposure,label="campaign assignment"]
  Click [label="clicked"]
  Feature_use [label="feature uses"]
  Revenue [outcome,label="revenue"]
  Latency [outcome,label="latency"]
  Churn [outcome,label="churned"]
  Support_contacts [outcome,label="support contacts"]
  User_intent -> Campaign
  User_intent -> Click
  User_intent -> Feature_use
  User_intent -> Revenue
  User_intent -> Churn
  Device -> Campaign
  Device -> Click
  Device -> Latency
  Device -> Churn
  Campaign -> Click
  Campaign -> Feature_use
  Campaign -> Revenue
  Campaign -> Latency
  Campaign -> Churn
  Campaign -> Support_contacts
  Click -> Feature_use
  Click -> Revenue
  Feature_use -> Revenue
  Feature_use -> Churn
  Latency -> Churn
  Latency -> Support_contacts
}`
  }),
  pending({
    id: "wip-regional-policy-outcomes",
    title: "Regional policy: gains and displacement",
    domain: "outcomes",
    summary: "Employment, earnings, rent, displacement, tax revenue, and migration show who gains and who moves.",
    draft: {
      dataShape: "Region-by-period panel summarized here as baseline, policy, migration, and several region-level endpoint families.",
      logic: "Policy changes local labor demand and migration; migration then changes rents, displacement, and the composition behind aggregate outcomes.",
      userValue: "Helps policy users distinguish local prosperity from incumbent welfare and recognize displacement as an outcome, not noise.",
      nodeTypes: { Region_baseline: "continuous", Pretrend: "continuous", Policy: "binary", Migration: "proportion", Employment: "proportion", Earnings: "positive", Rent: "positive", Displacement: "proportion", Tax_revenue: "continuous" }
    },
    code: `dag {
  Region_baseline [adjusted,label="regional baseline"]
  Pretrend [adjusted,label="pre-policy trend"]
  Policy [exposure,label="regional policy"]
  Migration [label="net migration rate"]
  Employment [outcome,label="employment rate"]
  Earnings [outcome,label="earnings"]
  Rent [outcome,label="rent"]
  Displacement [outcome,label="resident displacement"]
  Tax_revenue [outcome,label="tax revenue"]
  Region_baseline -> Policy
  Region_baseline -> Migration
  Region_baseline -> Employment
  Region_baseline -> Earnings
  Region_baseline -> Rent
  Region_baseline -> Displacement
  Region_baseline -> Tax_revenue
  Pretrend -> Policy
  Pretrend -> Migration
  Pretrend -> Employment
  Pretrend -> Earnings
  Pretrend -> Rent
  Policy -> Migration
  Policy -> Employment
  Policy -> Earnings
  Policy -> Rent
  Policy -> Displacement
  Policy -> Tax_revenue
  Migration -> Employment
  Migration -> Earnings
  Migration -> Rent
  Migration -> Displacement
  Migration -> Tax_revenue
}`
  }),
  pending({
    id: "wip-air-pollution-panel",
    title: "Air pollution across sites and time",
    domain: "outcomes",
    summary: "Site risk, weather, current and lagged pollution connect acute events to longer-run lung function.",
    draft: {
      dataShape: "Monitoring-site-by-day panel with explicit lags and count, continuous, and binary health endpoints.",
      logic: "Weather affects pollution and health; lagged exposure separates immediate asthma visits from later function, hospitalization, and mortality.",
      userValue: "Teaches environmental-health users to express timing and multiple health burdens rather than treating every reading as exchangeable.",
      nodeTypes: { Weather: "continuous", Neighborhood_risk: "continuous", Pollution: "continuous", Pollution_lag1: "continuous", Asthma_visits: "count", Lung_function: "continuous", Hospitalization: "binary", Mortality: "binary" }
    },
    code: `dag {
  Weather [adjusted,label="weather"]
  Neighborhood_risk [adjusted,label="neighborhood risk"]
  Pollution [exposure,label="pollution today"]
  Pollution_lag1 [label="lagged pollution"]
  Asthma_visits [outcome,label="asthma visits"]
  Lung_function [outcome,label="lung function"]
  Hospitalization [outcome,label="hospitalized"]
  Mortality [outcome,label="mortality"]
  Weather -> Pollution
  Weather -> Pollution_lag1
  Weather -> Asthma_visits
  Weather -> Lung_function
  Weather -> Hospitalization
  Neighborhood_risk -> Pollution
  Neighborhood_risk -> Asthma_visits
  Neighborhood_risk -> Lung_function
  Neighborhood_risk -> Hospitalization
  Neighborhood_risk -> Mortality
  Pollution -> Pollution_lag1
  Pollution -> Asthma_visits
  Pollution -> Lung_function
  Pollution -> Hospitalization
  Pollution_lag1 -> Asthma_visits
  Pollution_lag1 -> Lung_function
  Pollution_lag1 -> Hospitalization
  Pollution_lag1 -> Mortality
}`
  }),
  pending({
    id: "wip-mental-health-measurement",
    title: "Mental health as a measurement system",
    domain: "outcomes",
    summary: "Latent state, reporting style, survey items, diagnosis, cognition, and activity separate constructs from measurements.",
    draft: {
      dataShape: "One latent construct measured by ordinal items, a binary clinical judgment, and continuous behavioral outcomes.",
      logic: "Treatment acts on the underlying state while reporting style affects self-report and diagnosis, so measurements are not interchangeable outcomes.",
      userValue: "Helps users avoid drawing causal arrows among scales merely because they all receive the same clinical label.",
      nodeTypes: { Latent_depression: "continuous", Reporting_style: "continuous", Treatment: "binary", Survey_item_1: "ordinal", Survey_item_2: "ordinal", Clinician_diagnosis: "binary", Cognitive_score: "continuous", Activity_level: "continuous" }
    },
    code: `dag {
  Latent_depression [latent,label="latent depression state"]
  Reporting_style [latent,label="reporting style"]
  Treatment [exposure,label="mental health treatment"]
  Survey_item_1 [outcome,label="survey item: mood"]
  Survey_item_2 [outcome,label="survey item: sleep"]
  Clinician_diagnosis [outcome,label="clinician diagnosis"]
  Cognitive_score [outcome,label="cognitive score"]
  Activity_level [outcome,label="activity level"]
  Latent_depression -> Treatment
  Latent_depression -> Survey_item_1
  Latent_depression -> Survey_item_2
  Latent_depression -> Clinician_diagnosis
  Latent_depression -> Cognitive_score
  Latent_depression -> Activity_level
  Reporting_style -> Survey_item_1
  Reporting_style -> Survey_item_2
  Reporting_style -> Clinician_diagnosis
  Treatment -> Survey_item_1
  Treatment -> Survey_item_2
  Treatment -> Clinician_diagnosis
  Treatment -> Cognitive_score
  Treatment -> Activity_level
}`
  }),
  pending({
    id: "wip-healthcare-utilization-events",
    title: "Healthcare utilization: occurrence and intensity",
    domain: "outcomes",
    summary: "Any care, visit counts, hospital days, spending, readmission, and follow-up encode different event-process margins.",
    draft: {
      dataShape: "Patient event history with binary occurrence, counts, positive follow-up, and zero-heavy spending.",
      logic: "Insurance changes whether care happens and how intensive it is; hospital use then drives spending and readmission.",
      userValue: "Shows health-services users why a single linear spending outcome cannot answer access and intensity questions together.",
      nodeTypes: { Baseline_need: "continuous", Insurance_plan: "categorical", Any_care: "binary", Visit_count: "count", Hospital_days: "count", Spending: "semicontinuous", Readmission: "binary", Followup_time: "positive" }
    },
    code: `dag {
  Baseline_need [adjusted,label="baseline care need"]
  Insurance_plan [exposure,label="insurance plan"]
  Any_care [label="any care"]
  Visit_count [outcome,label="visit count"]
  Hospital_days [outcome,label="hospital days"]
  Spending [outcome,label="healthcare spending"]
  Readmission [outcome,label="readmitted"]
  Followup_time [outcome,label="observed follow-up"]
  Baseline_need -> Insurance_plan
  Baseline_need -> Any_care
  Baseline_need -> Visit_count
  Baseline_need -> Hospital_days
  Baseline_need -> Spending
  Baseline_need -> Readmission
  Baseline_need -> Followup_time
  Insurance_plan -> Any_care
  Insurance_plan -> Visit_count
  Insurance_plan -> Hospital_days
  Insurance_plan -> Spending
  Insurance_plan -> Readmission
  Insurance_plan -> Followup_time
  Any_care -> Visit_count
  Any_care -> Hospital_days
  Any_care -> Spending
  Hospital_days -> Spending
  Hospital_days -> Readmission
}`
  }),
  pending({
    id: "wip-agricultural-plot-season",
    title: "Agricultural plots across seasons",
    domain: "outcomes",
    summary: "Weather and soil drive treatment choice and germination, yield, disease grade, pests, and crop failure.",
    draft: {
      dataShape: "Plots nested in farms and repeated by season; proportion, positive, ordinal, count, and binary endpoints.",
      logic: "The intervention can improve germination while changing disease and pest pathways that ultimately determine yield and failure.",
      userValue: "Lets agricultural users represent harvest quantity and failure risk together while retaining farm and season grouping.",
      nodeTypes: { Weather: "continuous", Soil_quality: "continuous", Intervention: "binary", Germination: "proportion", Yield: "positive", Disease_grade: "ordinal", Pest_burden: "count", Crop_failure: "binary" }
    },
    code: `dag {
  Weather [adjusted,label="season weather"]
  Soil_quality [adjusted,label="soil quality"]
  Intervention [exposure,label="plot intervention"]
  Germination [outcome,label="germination rate"]
  Disease_grade [outcome,label="disease grade"]
  Pest_burden [outcome,label="pest burden"]
  Yield [outcome,label="crop yield"]
  Crop_failure [outcome,label="crop failure"]
  Weather -> Intervention
  Weather -> Germination
  Weather -> Disease_grade
  Weather -> Pest_burden
  Weather -> Yield
  Weather -> Crop_failure
  Soil_quality -> Intervention
  Soil_quality -> Germination
  Soil_quality -> Disease_grade
  Soil_quality -> Pest_burden
  Soil_quality -> Yield
  Intervention -> Germination
  Intervention -> Disease_grade
  Intervention -> Pest_burden
  Intervention -> Yield
  Intervention -> Crop_failure
  Germination -> Yield
  Disease_grade -> Yield
  Disease_grade -> Crop_failure
  Pest_burden -> Yield
  Pest_burden -> Crop_failure
}`
  }),
  pending({
    id: "wip-ecosystem-restoration",
    title: "Ecosystem restoration with coupled outcomes",
    domain: "outcomes",
    summary: "Richness, occupancy, biomass, and local extinction respond to site restoration and neighboring conditions.",
    draft: {
      dataShape: "Sites grouped within watersheds and revisited over seasons; count, proportion, positive, and binary ecology outcomes.",
      logic: "Restoration has direct local effects and indirect effects through neighboring restoration and recolonization conditions.",
      userValue: "Helps ecology users avoid choosing one biodiversity proxy and makes site-versus-watershed claims explicit.",
      nodeTypes: { Watershed: "continuous", Baseline_degradation: "continuous", Neighbor_restoration: "proportion", Restoration: "binary", Species_richness: "count", Occupancy: "proportion", Biomass: "positive", Local_extinction: "binary" }
    },
    code: `dag {
  Watershed [adjusted,label="watershed context"]
  Baseline_degradation [adjusted,label="baseline degradation"]
  Neighbor_restoration [adjusted,label="neighbor restoration share"]
  Restoration [exposure,label="site restoration"]
  Species_richness [outcome,label="species richness"]
  Occupancy [outcome,label="occupancy rate"]
  Biomass [outcome,label="biomass"]
  Local_extinction [outcome,label="local extinction"]
  Watershed -> Neighbor_restoration
  Watershed -> Restoration
  Watershed -> Species_richness
  Watershed -> Occupancy
  Watershed -> Biomass
  Watershed -> Local_extinction
  Baseline_degradation -> Restoration
  Baseline_degradation -> Species_richness
  Baseline_degradation -> Occupancy
  Baseline_degradation -> Biomass
  Baseline_degradation -> Local_extinction
  Neighbor_restoration -> Restoration
  Neighbor_restoration -> Species_richness
  Neighbor_restoration -> Occupancy
  Restoration -> Species_richness
  Restoration -> Occupancy
  Restoration -> Biomass
  Restoration -> Local_extinction
}`
  }),
  pending({
    id: "wip-gene-program-outcomes",
    title: "Gene perturbation with grouped molecular outcomes",
    domain: "outcomes",
    summary: "Gene programs connect perturbation to expression, cell state, protein abundance, and multiple organismal traits.",
    draft: {
      dataShape: "Cells nested in donors with genes grouped into programs; scalar proxies stand in for review-pending vector outcomes.",
      logic: "Perturbation changes shared gene programs that jointly influence cell state and several molecular and organismal endpoints.",
      userValue: "Lets genetics users reason at the program level instead of drawing an unreadable node for every transcript.",
      nodeTypes: { Ancestry: "continuous", Perturbation: "categorical", Program_A: "continuous", Program_B: "continuous", Expression_score: "continuous", Cell_state: "categorical", Protein_abundance: "positive", Trait_A: "continuous", Trait_B: "continuous" }
    },
    code: `dag {
  Ancestry [adjusted,label="ancestry structure"]
  Perturbation [exposure,label="gene perturbation"]
  Program_A [label="gene program A"]
  Program_B [label="gene program B"]
  Expression_score [outcome,label="expression signature"]
  Cell_state [outcome,label="cell state"]
  Protein_abundance [outcome,label="protein abundance"]
  Trait_A [outcome,label="trait A"]
  Trait_B [outcome,label="trait B"]
  Ancestry -> Perturbation
  Ancestry -> Cell_state
  Ancestry -> Trait_A
  Ancestry -> Trait_B
  Perturbation -> Program_A
  Perturbation -> Program_B
  Perturbation -> Expression_score
  Perturbation -> Cell_state
  Perturbation -> Protein_abundance
  Program_A -> Expression_score
  Program_A -> Cell_state
  Program_A -> Protein_abundance
  Program_A -> Trait_A
  Program_B -> Expression_score
  Program_B -> Cell_state
  Program_B -> Protein_abundance
  Program_B -> Trait_B
}`
  }),
  pending({
    id: "wip-household-vaccination-interference",
    title: "Household vaccination with interference",
    domain: "structured",
    summary: "Two household members' vaccinations and infections allow one person's treatment to change another person's outcome.",
    draft: {
      dataShape: "People grouped in households, with member-specific treatments, infections, and symptom grades.",
      logic: "Shared household risk confounds uptake and infection, while each vaccination can protect both the treated member and their contact.",
      userValue: "Shows users when the usual one-row-one-independent-unit treatment effect is the wrong scientific question.",
      nodeTypes: { Household_risk: "continuous", Vaccine_A: "binary", Vaccine_B: "binary", Infection_A: "binary", Infection_B: "binary", Symptoms_A: "ordinal", Symptoms_B: "ordinal" }
    },
    code: `dag {
  Household_risk [adjusted,label="household infection risk"]
  Vaccine_A [exposure,label="member A vaccinated"]
  Vaccine_B [exposure,label="member B vaccinated"]
  Infection_A [outcome,label="member A infected"]
  Infection_B [outcome,label="member B infected"]
  Symptoms_A [outcome,label="member A symptom grade"]
  Symptoms_B [outcome,label="member B symptom grade"]
  Household_risk -> Vaccine_A
  Household_risk -> Vaccine_B
  Household_risk -> Infection_A
  Household_risk -> Infection_B
  Vaccine_A -> Infection_A
  Vaccine_A -> Infection_B
  Vaccine_B -> Infection_A
  Vaccine_B -> Infection_B
  Infection_A -> Symptoms_A
  Infection_B -> Symptoms_B
}`
  }),
  pending({
    id: "wip-paired-eye-trial",
    title: "Paired-eye trial",
    domain: "structured",
    summary: "Two eyes share patient causes but receive eye-specific treatment and produce paired outcomes.",
    draft: {
      dataShape: "Two organ-level records nested within each patient, with continuous vision and positive pressure outcomes.",
      logic: "Patient risk induces within-pair dependence; treatment remains eye-specific and should not be mistaken for a patient-level exposure.",
      userValue: "Gives users a compact template for paired organs, matched body sites, and other within-person experiments.",
      nodeTypes: { Patient_risk: "continuous", Treatment_left: "binary", Treatment_right: "binary", Vision_left: "continuous", Vision_right: "continuous", Pressure_left: "positive", Pressure_right: "positive" }
    },
    code: `dag {
  Patient_risk [adjusted,label="patient-level risk"]
  Treatment_left [exposure,label="left-eye treatment"]
  Treatment_right [exposure,label="right-eye treatment"]
  Vision_left [outcome,label="left-eye vision"]
  Vision_right [outcome,label="right-eye vision"]
  Pressure_left [outcome,label="left-eye pressure"]
  Pressure_right [outcome,label="right-eye pressure"]
  Patient_risk -> Treatment_left
  Patient_risk -> Treatment_right
  Patient_risk -> Vision_left
  Patient_risk -> Vision_right
  Patient_risk -> Pressure_left
  Patient_risk -> Pressure_right
  Treatment_left -> Vision_left
  Treatment_left -> Pressure_left
  Treatment_right -> Vision_right
  Treatment_right -> Pressure_right
}`
  }),
  pending({
    id: "wip-n-of-1-wearable-crossover",
    title: "N-of-1 wearable crossover",
    domain: "structured",
    summary: "Repeated treatment, symptoms, and sensor measurements expose carryover and treatment-confounder feedback within one person.",
    draft: {
      dataShape: "A single person's ordered periods, with treatment, subjective symptoms, and wearable sensor values at each time.",
      logic: "Prior symptoms affect later treatment, and earlier treatment carries into later symptoms and sensor measurements.",
      userValue: "Lets users reason about personalized crossover data without flattening time into independent rows.",
      nodeTypes: { Baseline_state: "continuous", Treatment_t1: "binary", Symptom_t1: "continuous", Sensor_t1: "continuous", Treatment_t2: "binary", Symptom_t2: "continuous", Sensor_t2: "continuous", Treatment_t3: "binary", Symptom_t3: "continuous", Sensor_t3: "continuous" }
    },
    code: `dag {
  Baseline_state [adjusted,label="baseline state"]
  Treatment_t1 [exposure,label="treatment period 1"]
  Symptom_t1 [label="symptom period 1"]
  Sensor_t1 [label="sensor period 1"]
  Treatment_t2 [label="treatment period 2"]
  Symptom_t2 [label="symptom period 2"]
  Sensor_t2 [label="sensor period 2"]
  Treatment_t3 [label="treatment period 3"]
  Symptom_t3 [outcome,label="symptom period 3"]
  Sensor_t3 [outcome,label="sensor period 3"]
  Baseline_state -> Treatment_t1
  Baseline_state -> Symptom_t1
  Baseline_state -> Sensor_t1
  Treatment_t1 -> Symptom_t1
  Treatment_t1 -> Sensor_t1
  Treatment_t1 -> Symptom_t2
  Symptom_t1 -> Treatment_t2
  Symptom_t1 -> Symptom_t2
  Sensor_t1 -> Sensor_t2
  Treatment_t2 -> Symptom_t2
  Treatment_t2 -> Sensor_t2
  Treatment_t2 -> Symptom_t3
  Symptom_t2 -> Treatment_t3
  Symptom_t2 -> Symptom_t3
  Sensor_t2 -> Sensor_t3
  Treatment_t3 -> Symptom_t3
  Treatment_t3 -> Sensor_t3
}`
  }),
  pending({
    id: "wip-multicenter-clinical",
    title: "Multicenter clinical treatment",
    domain: "structured",
    summary: "Hospitals, providers, and patients occupy distinct levels around treatment and clinical outcomes.",
    draft: {
      dataShape: "Patients nested within providers and hospitals, with a provider-preference instrument candidate.",
      logic: "Hospital quality affects both assignment and outcomes; provider preference shifts treatment and is only a valid instrument under extra assumptions.",
      userValue: "Helps clinical users separate clustering from confounding and inspect whether a center- or provider-level variable can support identification.",
      nodeTypes: { Hospital_quality: "continuous", Provider_preference: "continuous", Patient_risk: "continuous", Treatment: "binary", Clinical_response: "continuous", Complication: "binary", Length_of_stay: "positive" }
    },
    code: `dag {
  Hospital_quality [adjusted,label="hospital quality"]
  Provider_preference [instrument,label="provider preference"]
  Patient_risk [adjusted,label="patient risk"]
  Treatment [exposure,label="treatment received"]
  Clinical_response [outcome,label="clinical response"]
  Complication [outcome,label="complication"]
  Length_of_stay [outcome,label="length of stay"]
  Hospital_quality -> Treatment
  Hospital_quality -> Clinical_response
  Hospital_quality -> Complication
  Hospital_quality -> Length_of_stay
  Provider_preference -> Treatment
  Patient_risk -> Treatment
  Patient_risk -> Clinical_response
  Patient_risk -> Complication
  Patient_risk -> Length_of_stay
  Treatment -> Clinical_response
  Treatment -> Complication
  Treatment -> Length_of_stay
}`
  }),
  pending({
    id: "wip-survey-attrition-panel",
    title: "Longitudinal survey with attrition",
    domain: "structured",
    summary: "Outcomes, response, and later treatment evolve together across survey waves.",
    draft: {
      dataShape: "Person-wave panel with time-varying treatment, outcomes, income, and explicit response indicators.",
      logic: "Earlier outcomes drive both later treatment and response; conditioning on observed later waves selects a post-treatment population.",
      userValue: "Shows survey users exactly when complete-case analysis changes the population represented by their estimate.",
      nodeTypes: { Baseline_income: "continuous", Treatment_t0: "binary", Outcome_t0: "continuous", Response_t1: "binary", Income_t1: "continuous", Outcome_t1: "continuous", Treatment_t1: "binary", Response_t2: "binary", Outcome_t2: "continuous" }
    },
    code: `dag {
  Baseline_income [adjusted,label="baseline income"]
  Treatment_t0 [exposure,label="treatment wave 0"]
  Outcome_t0 [label="outcome wave 0"]
  Response_t1 [selected,label="responded wave 1"]
  Income_t1 [label="income wave 1"]
  Outcome_t1 [label="outcome wave 1"]
  Treatment_t1 [label="treatment wave 1"]
  Response_t2 [selected,label="responded wave 2"]
  Outcome_t2 [outcome,label="outcome wave 2"]
  Baseline_income -> Treatment_t0
  Baseline_income -> Outcome_t0
  Baseline_income -> Response_t1
  Baseline_income -> Income_t1
  Treatment_t0 -> Outcome_t0
  Treatment_t0 -> Response_t1
  Treatment_t0 -> Income_t1
  Treatment_t0 -> Outcome_t1
  Outcome_t0 -> Response_t1
  Outcome_t0 -> Income_t1
  Outcome_t0 -> Outcome_t1
  Outcome_t0 -> Treatment_t1
  Response_t1 -> Treatment_t1
  Income_t1 -> Treatment_t1
  Income_t1 -> Outcome_t1
  Outcome_t1 -> Treatment_t1
  Outcome_t1 -> Response_t2
  Outcome_t1 -> Outcome_t2
  Treatment_t1 -> Response_t2
  Treatment_t1 -> Outcome_t2
  Response_t2 -> Outcome_t2
}`
  }),
  pending({
    id: "wip-diet-composition",
    title: "Diet as a composition",
    domain: "structured",
    summary: "Macronutrient shares and total calories prevent a part from being interpreted independently of the whole.",
    draft: {
      dataShape: "Daily or person-level composition whose nutrient shares sum to one, plus total energy and health endpoints.",
      logic: "Increasing one nutrient share necessarily replaces others; health consciousness and calories affect both composition and outcomes.",
      userValue: "Prompts nutrition users to state the actual substitution intervention instead of asking for an impossible isolated share increase.",
      nodeTypes: { Health_consciousness: "continuous", Calories: "positive", Carb_share: "proportion", Fat_share: "proportion", Protein_share: "proportion", Alcohol_share: "proportion", Biomarker: "continuous", Disease: "binary" }
    },
    code: `dag {
  Health_consciousness [adjusted,label="health consciousness"]
  Calories [adjusted,label="total calories"]
  Carb_share [exposure,label="carbohydrate share"]
  Fat_share [label="fat share"]
  Protein_share [label="protein share"]
  Alcohol_share [label="alcohol share"]
  Biomarker [outcome,label="metabolic biomarker"]
  Disease [outcome,label="incident disease"]
  Health_consciousness -> Calories
  Health_consciousness -> Carb_share
  Health_consciousness -> Fat_share
  Health_consciousness -> Protein_share
  Health_consciousness -> Alcohol_share
  Health_consciousness -> Biomarker
  Health_consciousness -> Disease
  Calories -> Carb_share
  Calories -> Fat_share
  Calories -> Protein_share
  Calories -> Alcohol_share
  Calories -> Biomarker
  Calories -> Disease
  Carb_share -> Biomarker
  Carb_share -> Disease
  Fat_share -> Biomarker
  Fat_share -> Disease
  Protein_share -> Biomarker
  Protein_share -> Disease
  Alcohol_share -> Biomarker
  Alcohol_share -> Disease
}`
  }),
  pending({
    id: "wip-machine-maintenance-events",
    title: "Machine maintenance and recurrent failures",
    domain: "structured",
    summary: "Warnings, adaptive maintenance, repeated failures, failure counts, and downtime form an event history.",
    draft: {
      dataShape: "Machine-period event panel nested within plants, ending in recurrent-event count and positive downtime.",
      logic: "Warnings trigger maintenance and predict failure; prior maintenance changes later warnings, treatment, and failure risk.",
      userValue: "Helps reliability teams distinguish preventive-maintenance effects from the fact that the riskiest machines are maintained most often.",
      nodeTypes: { Machine_age: "positive", Load: "continuous", Warning_t1: "binary", Maintenance_t1: "binary", Failure_t1: "binary", Warning_t2: "binary", Maintenance_t2: "binary", Failure_count: "count", Downtime: "positive" }
    },
    code: `dag {
  Machine_age [adjusted,label="machine age"]
  Load [adjusted,label="operating load"]
  Warning_t1 [label="warning period 1"]
  Maintenance_t1 [exposure,label="maintenance period 1"]
  Failure_t1 [label="failure period 1"]
  Warning_t2 [label="warning period 2"]
  Maintenance_t2 [label="maintenance period 2"]
  Failure_count [outcome,label="later failure count"]
  Downtime [outcome,label="total downtime"]
  Machine_age -> Warning_t1
  Machine_age -> Maintenance_t1
  Machine_age -> Failure_t1
  Machine_age -> Failure_count
  Machine_age -> Downtime
  Load -> Warning_t1
  Load -> Maintenance_t1
  Load -> Failure_t1
  Load -> Failure_count
  Load -> Downtime
  Warning_t1 -> Maintenance_t1
  Warning_t1 -> Failure_t1
  Maintenance_t1 -> Failure_t1
  Maintenance_t1 -> Warning_t2
  Maintenance_t1 -> Failure_count
  Failure_t1 -> Warning_t2
  Failure_t1 -> Maintenance_t2
  Failure_t1 -> Failure_count
  Failure_t1 -> Downtime
  Warning_t2 -> Maintenance_t2
  Warning_t2 -> Failure_count
  Maintenance_t2 -> Failure_count
  Maintenance_t2 -> Downtime
  Failure_count -> Downtime
}`
  }),
  pending({
    id: "wip-linked-health-data",
    title: "Linked EHR, claims, and survey data",
    domain: "structured",
    summary: "One latent health process creates different measurements and selective record linkage across data sources.",
    draft: {
      dataShape: "Person-level records linked across EHR, claims, and survey sources, with an explicit linkage/availability indicator.",
      logic: "Latent health and healthcare use cause discordant measurements; linkage depends on use and outcome-related factors.",
      userValue: "Helps users treat source disagreement and linkage as part of the causal problem rather than a mechanical merge task.",
      nodeTypes: { Latent_health: "continuous", Healthcare_use: "count", Treatment: "binary", EHR_measure: "continuous", Claims_diagnosis: "binary", Survey_score: "ordinal", Linkage: "binary", Outcome: "binary" }
    },
    code: `dag {
  Latent_health [latent,label="latent health state"]
  Healthcare_use [adjusted,label="healthcare use"]
  Treatment [exposure,label="treatment"]
  EHR_measure [outcome,label="EHR measurement"]
  Claims_diagnosis [outcome,label="claims diagnosis"]
  Survey_score [outcome,label="survey score"]
  Linkage [selected,label="records linked"]
  Outcome [outcome,label="clinical outcome"]
  Latent_health -> Healthcare_use
  Latent_health -> Treatment
  Latent_health -> EHR_measure
  Latent_health -> Claims_diagnosis
  Latent_health -> Survey_score
  Latent_health -> Linkage
  Latent_health -> Outcome
  Healthcare_use -> Treatment
  Healthcare_use -> EHR_measure
  Healthcare_use -> Claims_diagnosis
  Healthcare_use -> Linkage
  Healthcare_use -> Outcome
  Treatment -> EHR_measure
  Treatment -> Outcome
  Outcome -> Linkage
}`
  }),
  pending({
    id: "wip-spatial-neighborhood-policy",
    title: "Neighborhood policy with spatial spillovers",
    domain: "structured",
    summary: "Adjacent neighborhoods exchange people and policy effects, violating isolated-unit assumptions.",
    draft: {
      dataShape: "Neighborhood-period panel connected by an adjacency graph; paired nodes illustrate own and neighboring exposure.",
      logic: "A regional shock affects both places, while each neighborhood's policy can alter migration and outcomes across the boundary.",
      userValue: "Lets place-based policy users see when an untreated neighboring area is contaminated rather than a clean control.",
      nodeTypes: { Regional_shock: "continuous", Policy_A: "binary", Policy_B: "binary", Migration_A: "proportion", Migration_B: "proportion", Outcome_A: "continuous", Outcome_B: "continuous" }
    },
    code: `dag {
  Regional_shock [adjusted,label="regional shock"]
  Policy_A [exposure,label="policy in neighborhood A"]
  Policy_B [exposure,label="policy in neighborhood B"]
  Migration_A [label="migration into A"]
  Migration_B [label="migration into B"]
  Outcome_A [outcome,label="outcome in A"]
  Outcome_B [outcome,label="outcome in B"]
  Regional_shock -> Policy_A
  Regional_shock -> Policy_B
  Regional_shock -> Migration_A
  Regional_shock -> Migration_B
  Regional_shock -> Outcome_A
  Regional_shock -> Outcome_B
  Policy_A -> Migration_A
  Policy_A -> Migration_B
  Policy_A -> Outcome_A
  Policy_A -> Outcome_B
  Policy_B -> Migration_A
  Policy_B -> Migration_B
  Policy_B -> Outcome_A
  Policy_B -> Outcome_B
  Migration_A -> Outcome_A
  Migration_A -> Outcome_B
  Migration_B -> Outcome_A
  Migration_B -> Outcome_B
}`
  }),
  pending({
    id: "wip-dose-schedule",
    title: "Adaptive dose schedule",
    domain: "structured",
    summary: "Dose, response, and toxicity alternate over time so later treatment depends on earlier outcomes.",
    draft: {
      dataShape: "Patient-visit sequence with three continuous dose decisions, ordinal toxicities, responses, and four mixed terminal endpoints.",
      logic: "Clinicians adapt later dose to prior response and toxicity; those histories mediate early-dose effects but confound later-dose questions.",
      userValue: "Lets users compare every visit-specific question with whole-course strategies across efficacy, safety, quality of life, and cost.",
      nodeTypes: { Baseline_risk: "continuous", Dose_t1: "continuous", Toxicity_t1: "ordinal", Response_t1: "continuous", Dose_t2: "continuous", Toxicity_t2: "ordinal", Response_t2: "continuous", Dose_t3: "continuous", Final_response: "continuous", Severe_toxicity: "binary", Quality_of_life: "ordinal", Treatment_cost: "semicontinuous" }
    },
    code: `dag {
  Baseline_risk [adjusted,label="baseline risk"]
  Dose_t1 [exposure,label="dose visit 1"]
  Toxicity_t1 [label="toxicity visit 1"]
  Response_t1 [label="response visit 1"]
  Dose_t2 [exposure,label="dose visit 2"]
  Toxicity_t2 [label="toxicity visit 2"]
  Response_t2 [label="response visit 2"]
  Dose_t3 [exposure,label="dose visit 3"]
  Final_response [outcome,label="final response"]
  Severe_toxicity [outcome,label="severe toxicity"]
  Quality_of_life [outcome,label="quality of life"]
  Treatment_cost [outcome,label="treatment cost"]
  Baseline_risk -> Dose_t1
  Baseline_risk -> Toxicity_t1
  Baseline_risk -> Response_t1
  Baseline_risk -> Final_response
  Baseline_risk -> Severe_toxicity
  Baseline_risk -> Quality_of_life
  Baseline_risk -> Treatment_cost
  Dose_t1 -> Toxicity_t1
  Dose_t1 -> Response_t1
  Dose_t1 -> Final_response
  Dose_t1 -> Quality_of_life
  Dose_t1 -> Treatment_cost
  Toxicity_t1 -> Dose_t2
  Toxicity_t1 -> Severe_toxicity
  Toxicity_t1 -> Quality_of_life
  Toxicity_t1 -> Treatment_cost
  Response_t1 -> Dose_t2
  Response_t1 -> Response_t2
  Response_t1 -> Quality_of_life
  Dose_t2 -> Toxicity_t2
  Dose_t2 -> Response_t2
  Dose_t2 -> Final_response
  Dose_t2 -> Quality_of_life
  Dose_t2 -> Treatment_cost
  Toxicity_t2 -> Dose_t3
  Toxicity_t2 -> Severe_toxicity
  Toxicity_t2 -> Quality_of_life
  Toxicity_t2 -> Treatment_cost
  Response_t2 -> Dose_t3
  Response_t2 -> Final_response
  Response_t2 -> Quality_of_life
  Dose_t3 -> Final_response
  Dose_t3 -> Severe_toxicity
  Dose_t3 -> Quality_of_life
  Dose_t3 -> Treatment_cost
  Final_response -> Quality_of_life
  Severe_toxicity -> Quality_of_life
  Severe_toxicity -> Treatment_cost
}`
  }),
  pending({
    id: "wip-factorial-combination-trial",
    title: "Two-treatment factorial trial",
    domain: "designs",
    summary: "Two randomized components support separate main effects, their combination, and a shared safety endpoint.",
    draft: {
      dataShape: "A 2×2 randomized trial with two binary assignments and continuous benefit plus binary harm outcomes.",
      logic: "Each component can act alone and the scientific target includes their joint interaction, not merely two marginal treatment effects.",
      userValue: "Helps trial users state whether they want component effects or the value of deploying the combination.",
      nodeTypes: { Treatment_A: "binary", Treatment_B: "binary", Benefit: "continuous", Adverse_event: "binary" }
    },
    code: `dag {
  Treatment_A [exposure,label="component A"]
  Treatment_B [exposure,label="component B"]
  Benefit [outcome,label="benefit outcome"]
  Adverse_event [outcome,label="adverse event"]
  Treatment_A -> Benefit
  Treatment_B -> Benefit
  Treatment_A -> Adverse_event
  Treatment_B -> Adverse_event
}`
  }),
  pending({
    id: "wip-zero-association-nonzero-effect",
    title: "Zero association, nonzero causal effect",
    domain: "designs",
    summary: "Opposing confounding and treatment paths are intended to cancel in the observed marginal association.",
    draft: {
      dataShape: "Simple person-level continuous outcome with one measured confounder and binary treatment.",
      logic: "The treatment improves the outcome, but treatment selection through the confounder pushes the crude comparison equally in the opposite direction.",
      userValue: "Demonstrates that a null observational association can conceal a meaningful causal effect rather than prove no effect.",
      nodeTypes: { Confounder: "continuous", Treatment: "binary", Outcome: "continuous" }
    },
    code: `dag {
  Confounder [adjusted,label="baseline confounder"]
  Treatment [exposure,label="treatment"]
  Outcome [outcome,label="outcome"]
  Confounder -> Treatment
  Confounder -> Outcome
  Treatment -> Outcome
}`
  }),
  pending({
    id: "wip-variance-only-effect",
    title: "Mean unchanged, tails transformed",
    domain: "designs",
    summary: "Treatment is intended to preserve the mean while changing outcome dispersion and tail risk.",
    draft: {
      dataShape: "Randomized binary treatment with a continuous outcome and latent shock; distributional outcome authoring is pending.",
      logic: "Treatment interacts with latent susceptibility so gains and losses cancel on average even as the probability of extreme outcomes changes.",
      userValue: "Shows users why an average treatment effect can miss clinically or operationally important changes in risk.",
      nodeTypes: { Treatment: "binary", Latent_shock: "continuous", Outcome: "continuous" }
    },
    code: `dag {
  Treatment [exposure,label="treatment"]
  Latent_shock [latent,label="latent susceptibility"]
  Outcome [outcome,label="outcome"]
  Treatment -> Outcome
  Latent_shock -> Outcome
}`
  }),
  pending({
    id: "wip-trial-transportability",
    title: "Trial sample versus target population",
    domain: "designs",
    summary: "Trial participation, treatment, outcome, and an effect modifier separate internal validity from transport.",
    draft: {
      dataShape: "A combined trial-and-target dataset with participation, randomized treatment inside the trial, and baseline modifier.",
      logic: "The effect modifier changes participation and outcome response, so the trial average need not equal the target-population average.",
      userValue: "Helps users ask where a trial result applies and what target data are needed to move it.",
      nodeTypes: { Effect_modifier: "continuous", Trial_participation: "binary", Treatment: "binary", Outcome: "continuous" }
    },
    code: `dag {
  Effect_modifier [adjusted,label="effect modifier"]
  Trial_participation [selected,label="joined trial"]
  Treatment [exposure,label="randomized treatment"]
  Outcome [outcome,label="outcome"]
  Effect_modifier -> Trial_participation
  Effect_modifier -> Treatment
  Effect_modifier -> Outcome
  Trial_participation -> Treatment
  Treatment -> Outcome
}`
  }),
  pending({
    id: "wip-survey-nonresponse-selection",
    title: "Survey nonresponse as selection",
    domain: "designs",
    summary: "Response depends on treatment, outcome, and baseline risk, making the analyzed sample a collider-selected population.",
    draft: {
      dataShape: "Cross-sectional or follow-up survey with a response indicator and outcome unavailable for nonresponders.",
      logic: "Both treatment and the outcome affect response; restricting to responders opens a noncausal path even after baseline adjustment.",
      userValue: "Gives survey users a direct causal explanation for why response weighting assumptions matter.",
      nodeTypes: { Baseline_risk: "continuous", Treatment: "binary", Outcome: "continuous", Response: "binary" }
    },
    code: `dag {
  Baseline_risk [adjusted,label="baseline risk"]
  Treatment [exposure,label="treatment"]
  Outcome [outcome,label="outcome"]
  Response [selected,label="survey response"]
  Baseline_risk -> Treatment
  Baseline_risk -> Outcome
  Baseline_risk -> Response
  Treatment -> Outcome
  Treatment -> Response
  Outcome -> Response
}`
  }),
  pending({
    id: "wip-scholarship-cutoff-rdd",
    title: "Scholarship cutoff: sharp and fuzzy RD",
    domain: "designs",
    summary: "A running score determines eligibility, which may imperfectly change scholarship receipt and later outcomes.",
    draft: {
      dataShape: "Applicant-level running variable, cutoff eligibility, actual treatment, enrollment, and positive earnings.",
      logic: "Potential outcomes vary smoothly with score while eligibility jumps at the cutoff; fuzzy uptake separates assignment from receipt.",
      userValue: "Helps users see what regression discontinuity identifies and why bandwidth and manipulation checks belong to the design.",
      nodeTypes: { Running_score: "continuous", Eligibility: "binary", Scholarship: "binary", Enrollment: "binary", Earnings: "positive" }
    },
    code: `dag {
  Running_score [adjusted,label="running score"]
  Eligibility [label="above cutoff"]
  Scholarship [exposure,label="received scholarship"]
  Enrollment [outcome,label="enrolled"]
  Earnings [outcome,label="later earnings"]
  Running_score -> Eligibility
  Running_score -> Scholarship
  Running_score -> Enrollment
  Running_score -> Earnings
  Eligibility -> Scholarship
  Scholarship -> Enrollment
  Scholarship -> Earnings
  Enrollment -> Earnings
}`
  }),
  pending({
    id: "wip-negative-control-design",
    title: "Negative-control exposure and outcome",
    domain: "designs",
    summary: "A treatment, primary outcome, negative-control exposure, and negative-control outcome probe shared unmeasured bias.",
    draft: {
      dataShape: "Observational person-level study with primary and control variables chosen from the same measurement system.",
      logic: "Unmeasured risk affects all observed variables, but treatment causes only the primary outcome and the controls have no target causal paths.",
      userValue: "Shows users how negative controls can reveal residual bias without pretending they automatically repair it.",
      nodeTypes: { Unmeasured_risk: "continuous", Negative_control_exposure: "continuous", Treatment: "binary", Outcome: "continuous", Negative_control_outcome: "continuous" }
    },
    code: `dag {
  Unmeasured_risk [latent,label="unmeasured risk"]
  Negative_control_exposure [label="negative-control exposure"]
  Treatment [exposure,label="treatment"]
  Outcome [outcome,label="primary outcome"]
  Negative_control_outcome [outcome,label="negative-control outcome"]
  Unmeasured_risk -> Negative_control_exposure
  Unmeasured_risk -> Treatment
  Unmeasured_risk -> Outcome
  Unmeasured_risk -> Negative_control_outcome
  Treatment -> Outcome
}`
  }),
  pending({
    id: "wip-weak-encouragement-strata",
    title: "Weak encouragement and compliance strata",
    domain: "designs",
    summary: "Encouragement, latent compliance type, treatment receipt, and outcome distinguish assignment from uptake.",
    draft: {
      dataShape: "Randomized encouragement with imperfect treatment uptake and latent principal strata.",
      logic: "Encouragement changes receipt only for some people; latent compliance type drives uptake, and the IV effect concerns compliers rather than everyone.",
      userValue: "Helps users interpret weak-instrument estimates as a local effect tied to who changes treatment under encouragement.",
      nodeTypes: { Encouragement: "binary", Compliance_type: "categorical", Treatment: "binary", Outcome: "continuous" }
    },
    code: `dag {
  Encouragement [instrument,label="randomized encouragement"]
  Compliance_type [latent,label="compliance type"]
  Treatment [exposure,label="treatment received"]
  Outcome [outcome,label="outcome"]
  Encouragement -> Treatment
  Compliance_type -> Treatment
  Compliance_type -> Outcome
  Treatment -> Outcome
}`
  }),
  pending({
    id: "wip-literature-fisher-tea",
    title: "Fisher: the lady tasting tea",
    domain: "designs",
    outputModule: "literature-fisher-tea",
    summary: "WIP pending manual review — exact enumeration of Fisher's eight-cup constrained randomization design, kept separate from average-effect estimation.",
    draft: {
      dataShape: "No row dataset: eight cups, four assigned to each preparation order, with a constrained four/four classification.",
      logic: "Random assignment supplies the exact null distribution; the arrow is the experimental manipulation, not a fitted association.",
      userValue: "Shows why a design can identify a hypothesis test without a complete observational DAG or an adjustment model.",
      nodeTypes: { Random_assignment: "categorical", Preparation_order: "binary", Classification: "binary", Correct: "binary" }
    },
    code: `dag {
  Random_assignment [label="random cup order"]
  Preparation_order [exposure,label="milk or tea first"]
  Classification [label="subject classification"]
  Correct [outcome,label="correctly classified"]
  Random_assignment -> Preparation_order
  Preparation_order -> Correct
  Classification -> Correct
}`
  }),
  pending({
    id: "wip-literature-lalonde-1986",
    title: "LaLonde (1986): experiment versus PSID",
    domain: "econometrics",
    outputModule: "literature-lalonde-1986",
    summary: "WIP pending manual review — the original 297/425 NSW experiment beside the paper's PSID-1 observational regression and a common-scale exploratory method comparison.",
    draft: {
      dataShape: "Original NSW male experiment plus the original treated men paired with 2,490 PSID-1 comparison rows.",
      logic: "The canvas replays the PSID-1 observational comparison. Its measured baseline variables and unmeasured motivation can drive both program selection and earnings; the separately computed randomized contrast supplies the benchmark.",
      userValue: "Lets users see the same earnings question move from an experimental benchmark to a badly confounded observational comparison.",
      nodeTypes: {
        Row_source: "continuous", Age: "continuous", Education: "continuous", Black: "binary", Hispanic: "binary",
        Married: "binary", No_degree: "binary", Earnings_1975: "semicontinuous", NSW_program: "binary",
        Earnings_1978: "semicontinuous", Unmeasured_motivation: "continuous"
      }
    },
    code: `dag {
  Row_source [latent,label="PSID-1 rows (replay)"]
  Age [adjusted,label="age"]
  Education [adjusted,label="education"]
  Black [adjusted,label="Black"]
  Hispanic [adjusted,label="Hispanic"]
  Married [adjusted,label="married"]
  No_degree [adjusted,label="no degree"]
  Earnings_1975 [adjusted,label="1975 earnings"]
  Unmeasured_motivation [latent,label="unmeasured motivation"]
  NSW_program [exposure,label="NSW program"]
  Earnings_1978 [outcome,label="1978 earnings"]
  Row_source -> Age
  Row_source -> Education
  Row_source -> Black
  Row_source -> Hispanic
  Row_source -> Married
  Row_source -> No_degree
  Row_source -> Earnings_1975
  Row_source -> NSW_program
  Row_source -> Earnings_1978
  Age -> NSW_program
  Age -> Earnings_1978
  Education -> NSW_program
  Education -> Earnings_1978
  Black -> NSW_program
  Black -> Earnings_1978
  Hispanic -> NSW_program
  Hispanic -> Earnings_1978
  Married -> NSW_program
  Married -> Earnings_1978
  No_degree -> NSW_program
  No_degree -> Earnings_1978
  Earnings_1975 -> NSW_program
  Earnings_1975 -> Earnings_1978
  Unmeasured_motivation -> NSW_program
  Unmeasured_motivation -> Earnings_1978
  NSW_program -> Earnings_1978
}`
  }),
  pending({
    id: "wip-literature-card-krueger",
    title: "Card–Krueger: minimum wage and employment",
    domain: "econometrics",
    outputModule: "literature-card-krueger",
    summary: "WIP pending manual review — the author-hosted 410-store panel reproduces the balanced-sample difference in differences and keeps parallel trends explicit.",
    draft: {
      dataShape: "Two survey waves for New Jersey and eastern Pennsylvania fast-food stores, including staffing, wages, chain, ownership, and location.",
      logic: "The canvas replays each store's NJ/PA policy exposure and derived pre/post full-time-equivalent staffing. Baseline staffing and market trends shape post-period employment; the DiD computation supplies the time contrast.",
      userValue: "Shows that regression does not manufacture a DiD design: parallel trends and comparison-group assumptions remain visible beside the estimate.",
      nodeTypes: { Row_source: "continuous", Minimum_wage_increase: "binary", Baseline_FTE: "continuous", Market_trend: "continuous", Post_FTE: "continuous" }
    },
    code: `dag {
  Row_source [latent,label="store rows (replay)"]
  Minimum_wage_increase [exposure,label="minimum-wage increase"]
  Baseline_FTE [adjusted,label="baseline FTE"]
  Market_trend [latent,label="market trend"]
  Post_FTE [outcome,label="post-period FTE"]
  Row_source -> Minimum_wage_increase
  Row_source -> Baseline_FTE
  Row_source -> Post_FTE
  Baseline_FTE -> Post_FTE
  Market_trend -> Post_FTE
  Minimum_wage_increase -> Post_FTE
}`
  }),
  pending({
    id: "wip-literature-nhefs-ch12",
    title: "NHEFS: smoking cessation and weight gain",
    domain: "epidemiology",
    outputModule: "literature-nhefs-ch12",
    summary: "WIP pending manual review — the full 1,566-person chapter 12 cohort reproduces the crude contrast and stabilized-IPW neighborhood without calling the partial graph complete.",
    draft: {
      dataShape: "Baseline demographics, smoking history, activity, exercise, weight, cessation status, and ten-year weight change for 1,566 baseline smokers.",
      logic: "The canvas replays all nine baseline adjustment columns, cessation, and weight change from the chapter analysis table. Each baseline covariate may affect both quitting and weight gain; follow-up survival/response remains a target-trial limitation rather than a fictitious measured column.",
      userValue: "Shows how IP weighting changes the marginal contrast while exchangeability and time-zero alignment remain substantive assumptions.",
      nodeTypes: {
        Row_source: "continuous", Sex: "binary", Age: "continuous", Race: "binary", Education: "continuous",
        Smoking_intensity: "continuous", Years_smoking: "continuous", Activity: "ordinal", Exercise: "ordinal",
        Baseline_weight: "continuous", Smoking_cessation: "binary", Weight_gain: "continuous"
      }
    },
    code: `dag {
  Row_source [latent,label="NHEFS rows (replay)"]
  Sex [adjusted,label="sex"]
  Age [adjusted,label="age"]
  Race [adjusted,label="race"]
  Education [adjusted,label="education"]
  Smoking_intensity [adjusted,label="cigarettes/day"]
  Years_smoking [adjusted,label="years smoking"]
  Activity [adjusted,label="activity"]
  Exercise [adjusted,label="exercise"]
  Baseline_weight [adjusted,label="1971 weight"]
  Smoking_cessation [exposure,label="quit smoking"]
  Weight_gain [outcome,label="10-year weight gain"]
  Row_source -> Sex
  Row_source -> Age
  Row_source -> Race
  Row_source -> Education
  Row_source -> Smoking_intensity
  Row_source -> Years_smoking
  Row_source -> Activity
  Row_source -> Exercise
  Row_source -> Baseline_weight
  Row_source -> Smoking_cessation
  Row_source -> Weight_gain
  Sex -> Smoking_cessation
  Sex -> Weight_gain
  Age -> Smoking_cessation
  Age -> Weight_gain
  Race -> Smoking_cessation
  Race -> Weight_gain
  Education -> Smoking_cessation
  Education -> Weight_gain
  Smoking_intensity -> Smoking_cessation
  Smoking_intensity -> Weight_gain
  Years_smoking -> Smoking_cessation
  Years_smoking -> Weight_gain
  Activity -> Smoking_cessation
  Activity -> Weight_gain
  Exercise -> Smoking_cessation
  Exercise -> Weight_gain
  Baseline_weight -> Smoking_cessation
  Baseline_weight -> Weight_gain
  Smoking_cessation -> Weight_gain
}`
  }),
  pending({
    id: "wip-support-rhc",
    title: "SUPPORT: right-heart catheterization",
    domain: "epidemiology",
    outputModule: "support-rhc",
    summary: "Observed replay of the 5,735-patient SUPPORT RHC cohort: multiple mortality outcomes, rich treatment-selection covariates, and no causal oracle.",
    draft: {
      dataShape: "The canonical 5,735-row, 62-column RHC analysis table; eight complete baseline columns are mapped onto the canvas and all source columns remain available through the built-in dataset.",
      logic: "Measured disease, physiology, function, and prognosis affect both catheterization and mortality, while unrecorded clinical judgment leaves the causal effect unresolved after measured adjustment.",
      userValue: "Lets users inspect a consequential observational study, switch mortality estimands, see who matching retained, and distinguish improved measured balance from proof that catheterization caused harm.",
      nodeTypes: {
        Row_source: "continuous", Age: "continuous", Sex: "binary", Primary_disease: "categorical",
        Predicted_survival: "continuous", Functional_status: "continuous", APACHE_score: "continuous",
        Coma_score: "continuous", DNR_day1: "binary", Unrecorded_judgment: "continuous", RHC_24h: "binary",
        Death_30d: "binary", Days_alive_30d: "continuous", Death_180d: "binary"
      }
    },
    code: SUPPORT_RHC_CODE
  }),
];
