/** Runtime contracts shared by observed-data, simulated, and design-based analyses. */

export type AnalysisInput =
  | { kind: "observed_cohort"; datasetId: string; cohortId: string }
  | { kind: "simulated_population"; simulationId: string }
  | { kind: "assignment_design"; designId: string; observedResult?: unknown };

export type EffectScale =
  | "mean_difference"
  | "risk_difference"
  | "odds_ratio"
  | "difference_in_differences"
  | "exact_p_value";

export type IdentificationRoute =
  | "randomized_design"
  | "dag_adjustment"
  | "difference_in_differences"
  | "instrumental_variable"
  | "design_test"
  | "none";

export type AssumptionStatus = "verified" | "accepted" | "unassessed" | "violated";

export interface AssumptionAssessment {
  id: string;
  label: string;
  status: AssumptionStatus;
  detail: string;
  sourceIds?: string[];
}

export type IdentificationClaim =
  | "descriptive"
  | "adjusted_association"
  | "causal_under_assumptions"
  | "design_test";

export interface IdentificationAssessment {
  route: IdentificationRoute;
  claim: IdentificationClaim;
  graphStatus: "not_required" | "partial" | "working_complete";
  assumptions: AssumptionAssessment[];
  openPaths: string[];
  summary: string;
}

export interface AnalysisRunProvenance {
  inputKind: AnalysisInput["kind"];
  datasetIds: string[];
  cohort: string;
  pipeline: string[];
  implementation: string;
  deterministic: boolean;
  seed?: number;
  sourceIds: string[];
  fidelity: Partial<Record<"data" | "cohort" | "design" | "model" | "estimator" | "inference" | "reproducibility", string>>;
}

export interface EstimateUncertainty {
  standardError?: number;
  confidenceInterval?: [number, number];
  confidenceLevel?: number;
  pValue?: number;
  method: string;
}

export interface AnalysisEstimate {
  id: string;
  label: string;
  role: "unadjusted" | "faithful" | "exploratory";
  origin: "computed" | "published_reference";
  scale: EffectScale;
  unit: string;
  estimate: number | null;
  uncertainty?: EstimateUncertainty;
  identification: IdentificationAssessment;
  provenance: AnalysisRunProvenance;
  diagnostics: string[];
}

export type MethodFamily =
  | "unadjusted"
  | "randomization_inference"
  | "outcome_standardization"
  | "stratification"
  | "ipw"
  | "matching"
  | "aipw"
  | "difference_in_differences"
  | "event_study"
  | "instrumental_variable"
  | "g_formula"
  | "g_estimation"
  | "survival_weighting";

export interface MethodCapability {
  id: MethodFamily;
  label: string;
  inputs: AnalysisInput["kind"][];
  scales: EffectScale[];
  status: "implemented" | "partial" | "planned";
  note: string;
}

/** Deliberately broader than the methods currently runnable in every example. */
export const METHOD_CAPABILITIES: MethodCapability[] = [
  { id: "unadjusted", label: "Unadjusted contrast", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference", "risk_difference", "difference_in_differences"], status: "implemented", note: "Names the actual contrast; it is not automatically causal." },
  { id: "randomization_inference", label: "Randomization inference", inputs: ["assignment_design", "observed_cohort"], scales: ["exact_p_value", "mean_difference"], status: "implemented", note: "Exact enumeration is implemented for finite constrained designs." },
  { id: "outcome_standardization", label: "Outcome standardization", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference", "risk_difference"], status: "implemented", note: "Linear or logistic nuisance models; richer learners remain separate capabilities." },
  { id: "stratification", label: "Stratification", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference", "risk_difference"], status: "implemented", note: "Practical only for a modest discrete adjustment set." },
  { id: "ipw", label: "Inverse-probability weighting", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference", "risk_difference"], status: "implemented", note: "Point-treatment logistic propensity and existing longitudinal weighting are available." },
  { id: "matching", label: "Matching", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference", "risk_difference", "odds_ratio"], status: "implemented", note: "Generic deterministic propensity matching is exploratory; paper-specific algorithms retain their own fidelity notes." },
  { id: "aipw", label: "Augmented IPW", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference", "risk_difference"], status: "implemented", note: "Point-treatment and existing longitudinal implementations are available." },
  { id: "difference_in_differences", label: "Difference in differences", inputs: ["observed_cohort"], scales: ["difference_in_differences"], status: "implemented", note: "Two-period designs are implemented; identification still requires explicit design assumptions." },
  { id: "event_study", label: "Event study / staggered DiD", inputs: ["observed_cohort"], scales: ["difference_in_differences"], status: "planned", note: "Requires multi-period cohorts and cohort-specific treatment timing." },
  { id: "instrumental_variable", label: "Instrumental variables", inputs: ["observed_cohort", "simulated_population"], scales: ["mean_difference"], status: "partial", note: "Graph checks and simple IV estimates exist; a common observed-data pipeline is still incomplete." },
  { id: "g_formula", label: "Parametric g-formula", inputs: ["simulated_population", "observed_cohort"], scales: ["mean_difference", "risk_difference"], status: "partial", note: "Simulation oracle and selected observed longitudinal examples exist; general observed execution remains incomplete." },
  { id: "g_estimation", label: "G-estimation", inputs: ["simulated_population", "observed_cohort"], scales: ["mean_difference"], status: "partial", note: "Implemented for selected longitudinal structures, not as a universal point-treatment row." },
  { id: "survival_weighting", label: "Survival / censoring weighting", inputs: ["simulated_population", "observed_cohort"], scales: ["risk_difference"], status: "partial", note: "IPCW and survival summaries exist for selected longitudinal examples." }
];

export interface IdentificationRequest {
  route: IdentificationRoute;
  graphStatus?: "partial" | "working_complete";
  assumptions?: AssumptionAssessment[];
  openPaths?: string[];
}

/** A method name never upgrades the claim: the route and its assumptions do. */
export function assessIdentification(request: IdentificationRequest): IdentificationAssessment {
  const assumptions = request.assumptions ?? [];
  const openPaths = request.openPaths ?? [];
  const blocked = assumptions.some((item) => item.status === "unassessed" || item.status === "violated");
  const graphStatus = request.route === "dag_adjustment" ? request.graphStatus ?? "partial" : "not_required";
  if (request.route === "design_test") {
    return { route: request.route, claim: "design_test", graphStatus, assumptions, openPaths, summary: blocked ? "Design test assumptions remain unresolved." : "Exact design-based hypothesis test." };
  }
  const designRoute = request.route === "randomized_design" || request.route === "difference_in_differences" || request.route === "instrumental_variable";
  const graphReady = request.route !== "dag_adjustment" || graphStatus === "working_complete";
  if (request.route !== "none" && graphReady && !blocked && openPaths.length === 0) {
    return { route: request.route, claim: "causal_under_assumptions", graphStatus, assumptions, openPaths, summary: designRoute ? "Causal interpretation under the stated design assumptions." : "Causal interpretation under the adopted working DAG and stated assumptions." };
  }
  const adjusted = request.route === "dag_adjustment" || request.route === "difference_in_differences" || request.route === "instrumental_variable";
  return {
    route: request.route,
    claim: adjusted ? "adjusted_association" : "descriptive",
    graphStatus,
    assumptions,
    openPaths,
    summary: openPaths.length ? `Association only; ${openPaths.length} biasing path${openPaths.length === 1 ? " remains" : "s remain"}.` : blocked ? "Association only; identifying assumptions remain unresolved." : "Descriptive association; no identification route is asserted."
  };
}
