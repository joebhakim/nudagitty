import { AUTO_MPG_DATASET } from "./auto-mpg";
import { CARD_KRUEGER_ANALYSIS_DATASET, CARD_KRUEGER_DATASET } from "./card-krueger";
import type { CovariateDataset } from "./dataset";
import { IHDP_DATASET } from "./ihdp";
import { LALONDE_DATASET } from "./lalonde";
import { LALONDE_OBS_DATASET } from "./lalonde-obs";
import { LALONDE_ORIGINAL_DATASET } from "./lalonde-original";
import { LALONDE_PSID1_DATASET } from "./lalonde-psid1";
import { LALONDE_SYNTHETIC } from "./lalonde-synthetic";
import { NHEFS_COVARIATES } from "./nhefs";
import { NHEFS_SYNTHETIC } from "./nhefs-synthetic";
import { OLD_FAITHFUL_DATASET } from "./old-faithful";
import { withPointMassIndicator } from "./pointMass";
import { SUPPORT_RHC_DATASET } from "./support-rhc";
import { TWINS_DATASET } from "./twins";
import { THERMOMETERS_DATASET } from "./two-thermometers";
import { SEVERITY_CONFOUNDING_DATASET } from "./severity-confounding";

// Registry of embedded canonical causal-inference datasets, available for plasmode / generative
// simulation and (where they carry ground truth) for benchmark examples. The `table_lookup` edge
// mechanism resolves rows/columns from here by name. See `data/build_datasets.py` to regenerate.
//   nhefs            — real NHEFS public-use analysis cohort (epi; cessation → weight gain).
//   nhefs-synthetic  — novel rows from a learned Gaussian copula (generative stand-in).
//   ihdp             — IHDP npci (CATE benchmark); real covariates, simulated outcome, true ITE.
//   twins            — US same-sex twins <2kg; both potential outcomes (the co-twin).
//   lalonde          — National Supported Work job-training RCT (econ); treatment + earnings.
export const DATASETS: Record<string, CovariateDataset> = {
  nhefs: NHEFS_COVARIATES,
  "nhefs-synthetic": NHEFS_SYNTHETIC,
  ihdp: IHDP_DATASET,
  twins: TWINS_DATASET,
  lalonde: LALONDE_DATASET,
  // u74/u75 = 1(re74 == 0), 1(re75 == 0). These are CANONICAL LaLonde columns, not an embellishment: every
  // paper in the literature carries them (DW 1999/2002, Smith-Todd, Diamond-Sekhon, Imbens 2015, Imbens-Xu
  // 2024), and the R `Matching::lalonde` dataset ships them. Their logit coefficient is 1.94-3.26 against a
  // dollar-slope of -0.00007 — the point mass carries the selection signal, the dollar amount carries none.
  // APPENDED, so every existing column index is unchanged and no example that ignores them is affected.
  "lalonde-obs": withPointMassIndicator(withPointMassIndicator(LALONDE_OBS_DATASET, "re74", { name: "u74" }), "re75", { name: "u75" }),
  "lalonde-synthetic": LALONDE_SYNTHETIC,
  "support-rhc": SUPPORT_RHC_DATASET,
  "lalonde-original": LALONDE_ORIGINAL_DATASET,
  "lalonde-psid1": LALONDE_PSID1_DATASET,
  "card-krueger": CARD_KRUEGER_DATASET,
  "card-krueger-analysis": CARD_KRUEGER_ANALYSIS_DATASET,
  "old-faithful": OLD_FAITHFUL_DATASET,
  "auto-mpg": AUTO_MPG_DATASET,
  "two-thermometers": THERMOMETERS_DATASET,
  "severity-confounding": SEVERITY_CONFOUNDING_DATASET
};


// User-imported tables live here (session-only, not embedded/persisted). Lookups check this first,
// so a `table_lookup` edge pointing at an imported dataset resolves just like an embedded one.
const runtimeDatasets: Record<string, CovariateDataset> = {};

export function registerRuntimeDataset(name: string, dataset: CovariateDataset): void {
  runtimeDatasets[name] = dataset;
}

export function lookupDataset(name: string | undefined): CovariateDataset | undefined {
  if (!name) return undefined;
  return runtimeDatasets[name] ?? DATASETS[name];
}


export function datasetRows(name: string | undefined): number[][] {
  return lookupDataset(name)?.rows ?? [];
}


export function datasetColumnIndex(name: string, column: string): number {
  return lookupDataset(name)?.columns.indexOf(column) ?? -1;
}
