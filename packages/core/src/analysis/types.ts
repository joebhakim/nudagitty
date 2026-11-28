export type EffectKind = "total" | "direct" | "causalOdds" | "instrument";

export interface ConditionalIndependence {
  left: string;
  right: string;
  given: string[];
}

export interface AdjustmentReport {
  valid: boolean;
  message: string;
  minimalSets: string[][];
}

export interface InstrumentReport {
  instruments: Array<{ instrument: string; conditionedOn: string[] }>;
  message: string;
}

// How a conditioned-on variable relates to the exposure -> outcome estimand.
//  - "backdoor": conditioning on it CLOSES an otherwise-open biasing path (a valid adjuster)
//  - "collider": conditioning on it OPENS a biasing path (a bad control)
//  - "neutral":  conditioning on it neither opens nor closes any exposure->outcome path
export type ConditionedClassification = "backdoor" | "neutral" | "collider";

// The estimand operation applied to a variable. See docs/causal-operations.md.
//  intervene = do(V=v); select = condition on one stratum (sample inclusion);
//  condition = stratify and show every stratum; adjust = stratify and standardize.
export type AnalysisOperation = "none" | "intervene" | "select" | "condition" | "adjust";

export interface ConditioningRole {
  node: string;
  operation: AnalysisOperation;
  classification: ConditionedClassification;
  opensBiasingPath: boolean;
  blocksBiasingPath: boolean;
}

/** Endpoints for one structural question. Arrays preserve set-valued queries for grouped exposures. */
export interface AnalysisQuery {
  exposures: string[];
  outcomes: string[];
}

export interface AnalysisReport {
  cycle: string[] | null;
  semiCycle: string[] | null;
  exposures: string[];
  outcomes: string[];
  adjusted: string[];
  selected: string[];
  latent: string[];
  covariateCount: number;
  causalPathCount: number;
  openBiasingPathCount: number;
  causalPaths: string[][];
  biasingPaths: string[][];
  conditioningRoles: ConditioningRole[];
  totalEffect: AdjustmentReport;
  directEffect: AdjustmentReport;
  causalOdds: AdjustmentReport;
  instruments: InstrumentReport;
  implications: ConditionalIndependence[];
}

export interface AtomicPairAnalysis {
  key: string;
  exposure: string;
  outcome: string;
  analysis: AnalysisReport;
}

/** The complete atomic Cartesian product implied by the graph's declared roles. */
export interface AtomicAnalysisQuestionSpace {
  exposures: string[];
  outcomes: string[];
  pairs: AtomicPairAnalysis[];
}
