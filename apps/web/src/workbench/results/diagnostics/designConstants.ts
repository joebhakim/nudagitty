import type { WorkbenchMode } from "../../../app/workbenchMode";
import type { BibliographyTopic, DesignModuleStatus } from "./designTypes";

export const DESIGN_MODULES: Array<{
  id: string;
  label: string;
  status: DesignModuleStatus;
  basic?: boolean;
  description: string;
}> = [
  {
    id: "adjustment",
    label: "Adjustment / backdoor",
    status: "usable",
    basic: true,
    description: "Use roles, biasing paths, and minimal adjustment sets to decide what belongs in the estimating equation."
  },
  {
    id: "target-trial",
    label: "Target trial",
    status: "todo",
    description: "TODO: specify eligibility, time zero, treatment strategies, follow-up, censoring, estimand, and analysis plan."
  },
  {
    id: "negative-controls",
    label: "Negative controls",
    status: "todo",
    description: "TODO: mark exposure/outcome controls that should have no effect and use violations as residual-bias warnings."
  },
  {
    id: "iv",
    label: "Instrumental variables",
    status: "usable",
    description: "Check relevance paths, exclusion restrictions, and unblocked backdoors from candidate instruments to outcomes."
  },
  {
    id: "did",
    label: "DiD / event study",
    status: "todo",
    description: "TODO: track policy timing, panel unit/time structure, pre-trends, staggered adoption, and placebo endpoints."
  },
  {
    id: "rd",
    label: "Regression discontinuity",
    status: "todo",
    description: "TODO: mark running variable, cutoff, manipulation risks, bandwidth choices, and continuity assumptions."
  },
  {
    id: "synthetic-control",
    label: "Synthetic control / CausalImpact",
    status: "todo",
    description: "TODO: define treated unit, donor pool, pre-period fit, unaffected control series, and placebo permutations."
  },
  {
    id: "experiment-uplift",
    label: "Experiment / uplift",
    status: "todo",
    description: "TODO: represent randomization, holdouts, geolift, guardrails, spillovers, and heterogeneous treatment effects."
  },
  {
    id: "mediation",
    label: "Mediation",
    status: "usable",
    basic: true,
    description: "Separate direct and indirect paths, then make post-treatment adjustment risks visible."
  },
  {
    id: "graph-refutation",
    label: "Graph refutation",
    status: "todo",
    description: "TODO: run conditional-independence checks implied by the graph and flag assumptions contradicted by data."
  },
  {
    id: "causal-discovery",
    label: "Discovery hypotheses",
    status: "todo",
    description: "TODO: import candidate structures from discovery tools as hypotheses, not automatic truth."
  },
  {
    id: "root-cause",
    label: "Root cause",
    status: "todo",
    description: "TODO: compare old/new mechanism behavior and attribute observed changes to upstream nodes."
  },
  {
    id: "distribution-change",
    label: "Distribution change",
    status: "todo",
    description: "TODO: attribute target distribution shifts to changed causal mechanisms, not only changed marginal correlations."
  },
  {
    id: "latent-measurement",
    label: "Latent measurement",
    status: "todo",
    description: "TODO: connect latent constructs, proxies, survey error, rounding, missingness, and attrition mechanisms."
  }
];

export const ROADMAP_TODOS = [
  {
    label: "Question-first analysis plan",
    description: "TODO mode for population, unit, time zero, treatment strategies, outcome horizon, estimand, contrast, data source, and design assumptions. Keep it optional because it demands more upfront thinking than quick DAG sketching."
  },
  {
    label: "Data-aware DAG",
    description: "TODO: CSV import, column-to-node mapping, type/missingness summaries, positivity and balance checks, and graph implication tests. Synthetic datasets will plug in here later."
  },
  {
    label: "Code/export bridge",
    description: "TODO: generate R, Python, and Stata starter code for selected design modules plus a collaborator-facing report with DAG, assumptions, threats, and chosen estimand."
  }
];

export const BIBLIOGRAPHY: Array<{
  topic: BibliographyTopic;
  label: string;
  citation: string;
  url: string;
}> = [
  {
    topic: "sem",
    label: "Linear non-Gaussian SEM",
    citation: "Shimizu et al. (2006), A Linear Non-Gaussian Acyclic Model for Causal Discovery",
    url: "https://www.jmlr.org/beta/papers/v7/shimizu06a.html"
  },
  {
    topic: "sem",
    label: "Additive noise SEM",
    citation: "Peters et al. (2014), Causal Discovery with Continuous Additive Noise Models",
    url: "https://jmlr.csail.mit.edu/beta/papers/v15/peters14a.html"
  },
  {
    topic: "nonlinear",
    label: "Post-nonlinear SEM",
    citation: "Zhang and Hyvarinen (2012), On the Identifiability of the Post-Nonlinear Causal Model",
    url: "https://arxiv.org/abs/1205.2599"
  },
  {
    topic: "nonlinear",
    label: "Monotone cubic interpolation",
    citation: "Fritsch and Carlson (1980), Monotone Piecewise Cubic Interpolation",
    url: "https://epubs.siam.org/doi/10.1137/0717021"
  },
  {
    topic: "nonlinear",
    label: "Hill / Emax dose response",
    citation: "PK/PD reviews describe sigmoid Emax models based on the Hill equation",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC7050630/"
  },
  {
    topic: "probability",
    label: "Generalized SEM",
    citation: "Generalized semiparametric SEMs use link functions and distributions for different data types",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5129644/"
  },
  {
    topic: "probability",
    label: "Noisy-OR",
    citation: "A Generalization of the Noisy-Or Model",
    url: "https://arxiv.org/abs/1303.1479"
  },
  {
    topic: "deep",
    label: "Causal generative neural networks",
    citation: "Goudet et al. (2017), Causal Generative Neural Networks",
    url: "https://arxiv.org/abs/1711.08936"
  },
  {
    topic: "deep",
    label: "Flow-based causal inference",
    citation: "Geffner et al. (2022), Deep End-to-end Causal Inference",
    url: "https://arxiv.org/abs/2202.02195"
  }
];

export const BIBLIOGRAPHY_TOPICS: Array<{ id: BibliographyTopic; label: string }> = [
  { id: "sem", label: "SEM foundations" },
  { id: "nonlinear", label: "Nonlinear functions" },
  { id: "probability", label: "Probabilistic nodes" },
  { id: "deep", label: "Neural mechanisms" }
];

export function designModulesForMode(mode: WorkbenchMode) {
  if (mode === "pro") return DESIGN_MODULES;
  return DESIGN_MODULES.filter((module) => module.basic);
}
