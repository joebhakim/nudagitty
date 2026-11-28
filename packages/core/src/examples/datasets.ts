import { DATASETS } from "../data/registry";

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
  "severity-confounding": {
    label: "Severity & recovery — confounding",
    blurb: "200 fictional patients: severity before treatment (mild/severe), treatment (0/1), and subsequent recovery (0/1). A fixed teaching table. Opens with observations only; build the graph and compare crude with severity-adjusted recovery rates."
  },
  "auto-mpg": {
    label: "Auto MPG — vehicle fuel economy",
    blurb: "398 cars from UCI Auto MPG (Quinlan, 1993; CC BY 4.0). Model mpg from weight, horsepower and model_year; compare predictions with recorded fuel economy. Six horsepower values are missing. Opens with observations attached, ready to model."
  },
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
  },
  "two-thermometers": {
    label: "Two thermometers — paired readings",
    blurb: "160 fictional paired readings in °C. Import the two columns, then propose room temperature as their latent common cause. No true temperatures are included."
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
