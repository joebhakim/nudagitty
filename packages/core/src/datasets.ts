import type { CovariateDataset } from "./data/dataset";
import type { GraphDocument } from "./types";
import { NHEFS_COVARIATES } from "./data/nhefs";
import { NHEFS_SYNTHETIC } from "./data/nhefs-synthetic";
import { IHDP_DATASET } from "./data/ihdp";
import { TWINS_DATASET } from "./data/twins";
import { LALONDE_DATASET } from "./data/lalonde";
import { LALONDE_OBS_DATASET } from "./data/lalonde-obs";
import { LALONDE_SYNTHETIC } from "./data/lalonde-synthetic";
import { SUPPORT_RHC_DATASET } from "./data/support-rhc";
import { LALONDE_ORIGINAL_DATASET } from "./data/lalonde-original";
import { LALONDE_PSID1_DATASET } from "./data/lalonde-psid1";
import { CARD_KRUEGER_ANALYSIS_DATASET, CARD_KRUEGER_DATASET } from "./data/card-krueger";
import { OLD_FAITHFUL_DATASET } from "./data/old-faithful";
import { withPointMassIndicator } from "./data/pointMass";
import { documentObservedData } from "./data/observedData";

export type { CovariateDataset };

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
  "old-faithful": OLD_FAITHFUL_DATASET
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

// Attachment-backed data queries. Schema-v2 lookup edges are interpreted only by the legacy projection;
// these UI-facing helpers consume its explicit attachments and empirical source blocks.
export function plasmodeSources(document: GraphDocument): Array<{ sourceId: string; dataset: string; covariates: Array<{ nodeId: string; column: string }> }> {
  const observed = documentObservedData(document);
  return Object.values(observed.projection.empiricalBlocks).map((block) => ({
    sourceId: block.sourceNodeId ?? block.id,
    dataset: observed.projection.data.datasets[block.datasetId]?.legacyName ?? block.datasetId,
    covariates: block.members.map((member) => ({ nodeId: member.nodeId, column: member.column }))
  }));
}

export function documentDatasets(document: GraphDocument): Array<{ dataset: string; allColumns: string[]; wiredColumns: string[]; orphanColumns: string[] }> {
  const observed = documentObservedData(document);
  const wired = new Map<string, Set<string>>();
  for (const attachment of observed.projection.data.attachments) {
    const columns = wired.get(attachment.datasetId) ?? new Set<string>();
    columns.add(attachment.column);
    wired.set(attachment.datasetId, columns);
  }
  const out: Array<{ dataset: string; allColumns: string[]; wiredColumns: string[]; orphanColumns: string[] }> = [];
  for (const [datasetId, columns] of wired) {
    const descriptor = observed.projection.data.datasets[datasetId];
    if (!descriptor) continue;
    const dataset = descriptor.legacyName ?? descriptor.name;
    const allColumns = (document.simulation.datasets?.[dataset] ?? lookupDataset(dataset))?.columns ?? [];
    out.push({
      dataset,
      allColumns,
      wiredColumns: allColumns.filter((column) => columns.has(column)),
      orphanColumns: allColumns.filter((column) => !columns.has(column))
    });
  }
  return out;
}

/** Columns present in the document's source data but not represented by any node (across all datasets). */
export function orphanDataColumns(document: GraphDocument): string[] {
  return documentDatasets(document).flatMap((entry) => entry.orphanColumns);
}

// ---------- built-in datasets, offerable as a starting point ----------
//
// Every one of these is already compiled into the bundle (that is how `table_lookup` resolves them), so
// "hosting" them costs nothing: we just have to let a user START from one, the way they would from an
// uploaded CSV. Same code path, same type inference, same practitioner walkthrough — minus the upload.

export interface BuiltInDataset {
  id: string;
  label: string;
  blurb: string;
  rows: number;
  columns: number;
  treatment?: string;
  outcome?: string;
  /** The experimental benchmark, where one exists — the number an imposed effect would be set to. */
  trueAte?: number;
}

const BUILT_IN_BLURBS: Record<string, { label: string; blurb: string }> = {
  "lalonde-obs": {
    label: "LaLonde — NSW treated + PSID controls",
    blurb: "The canonical observational-methods benchmark. Job training vs earnings, with a comparison group so unlike the treated that no observational method reliably recovers the experimental answer. Carries u74/u75 (the zero-earnings indicators every paper in this literature uses)."
  },
  lalonde: {
    label: "LaLonde — the NSW randomised trial",
    blurb: "The experiment itself. Treatment is randomised, so the crude difference IS the causal effect — the yardstick the observational version is graded against."
  },
  nhefs: {
    label: "NHEFS — smoking cessation → weight gain",
    blurb: "The epidemiology workhorse (Hernán & Robins). Real covariates; quitting smoking vs 10-year weight change."
  },
  ihdp: {
    label: "IHDP — infant health, CATE benchmark",
    blurb: "Real covariates, simulated outcome, so the individual treatment effect is KNOWN. The standard heterogeneous-effect benchmark."
  },
  twins: {
    label: "Twins — both potential outcomes",
    blurb: "Same-sex twins under 2kg: the co-twin gives you Y(0) and Y(1) for the same pair. Ground truth without simulation."
  },
  "support-rhc": {
    label: "SUPPORT — right-heart catheterization",
    blurb: "The 5,735-patient observational RHC cohort from Connors et al. (1996): 62 columns spanning treatment selection, acute severity, prognosis, comorbidities, and mortality follow-up. No causal oracle."
  },
  "lalonde-original": {
    label: "LaLonde — original 722-person male experiment",
    blurb: "The original 297-treated/425-control randomized NSW sample used in LaLonde (1986), distinct from the later Dehejia-Wahba subset."
  },
  "lalonde-psid1": {
    label: "LaLonde — original treated men + PSID-1",
    blurb: "The 297 original NSW treated men compared with 2,490 PSID-1 controls for the paper's observational regression benchmark."
  },
  "card-krueger": {
    label: "Card–Krueger — NJ/PA fast-food panel",
    blurb: "The public 410-store two-wave panel used to study New Jersey's 1992 minimum-wage increase with difference in differences."
  },
  "old-faithful": {
    label: "Old Faithful — eruption and waiting times",
    blurb: "R's canonical 272-row geyser dataset: eruption duration and waiting time, useful for marginal, mixture, regression, and joint-model teaching."
  }
};

/** The datasets we offer as a starting point, with the metadata a user needs to choose between them. */
export function builtInDatasets(): BuiltInDataset[] {
  return Object.keys(BUILT_IN_BLURBS)
    .map((id) => {
      const ds = DATASETS[id];
      const meta = BUILT_IN_BLURBS[id];
      if (!ds || !meta) return null;
      return {
        id, label: meta.label, blurb: meta.blurb,
        rows: ds.rows.length, columns: ds.columns.length,
        ...(ds.treatment ? { treatment: ds.treatment } : {}),
        ...(ds.outcome ? { outcome: ds.outcome } : {}),
        ...(typeof ds.trueAte === "number" ? { trueAte: ds.trueAte } : {})
      };
    })
    .filter((d): d is BuiltInDataset => d !== null);
}

/**
 * A built-in dataset as CSV. Deliberately routed through the SAME text→DataFrame→document path an uploaded
 * file takes, rather than a shortcut: identical type inference, identical node construction, so anything
 * that works here works on the user's own file too. (If we short-circuited it, the built-ins would be a
 * privileged path that silently diverged.)
 */
export function csvFromDataset(name: string): string | null {
  const ds = lookupDataset(name);
  if (!ds) return null;
  const cell = (value: string | number) => {
    const raw = String(value);
    return /[",\r\n]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
  };
  const render = (value: number, column: string) => {
    if (!Number.isFinite(value)) return "";
    const level = ds.levels?.[column]?.[value];
    if (level !== undefined) return cell(level);
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
  };
  return [ds.columns.map(cell).join(","), ...ds.rows.map((row) => row.map((value, index) => render(value, ds.columns[index] ?? "")).join(","))].join("\n");
}
