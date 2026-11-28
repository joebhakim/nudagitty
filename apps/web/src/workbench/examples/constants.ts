import type { ExampleDenouement } from "@nudagitty/core";

export const FRONTLINE_EXAMPLE_IDS = ["tutoring-scores", "simpson-severity"] as const;

export const CUSTOM_DENOUEMENT: ExampleDenouement = {
  module: "Custom causal claim packet",
  punchline: "Turn the graph into a claim packet: what can be said causally, what design supports it, and what assumptions could embarrass the claim.",
  estimand: "Set an exposure and outcome, then choose whether the target is a total effect, direct effect, IV estimand, mediation contrast, policy effect, or descriptive mechanism claim.",
  primaryOutput: "A concise conclusion backed by an adjustment or design verdict, visible causal and biasing paths, diagnostics, and unresolved threats.",
  validity: "Credible only after the graph declares time order, treatment/exposure status, outcome, adjustment choices, sample-selection nodes, latent nodes, and post-treatment variables.",
  nextAction: "Pick a catalog example closest to the current problem or mark exposure/outcome roles and use the identification panel to start the packet.",
  sections: [
    {
      title: "Claim packet",
      defaultOpen: true,
      items: [
        "Name the causal contrast before interpreting associations.",
        "State the unit, population, exposure or treatment, outcome, time horizon, and contrast scale.",
        "Separate the graph-supported claim from unresolved threats.",
        "Write the final sentence as a claim with a validity qualifier, not as a dashboard observation."
      ]
    },
    {
      title: "Checklist",
      defaultOpen: true,
      items: [
        "Mark exposure and outcome roles.",
        "Mark adjusted, sample-selection, and unobserved nodes.",
        "Inspect causal and biasing paths.",
        "Choose the identification mode in Advanced diagnostics.",
        "Document any TODO design module that is relevant but not implemented yet."
      ]
    },
    {
      title: "Threats",
      items: [
        "Post-treatment adjustment can change the estimand or introduce bias.",
        "Sample-selection nodes can make the analysis population differ from the target population.",
        "Latent variables mean the DAG is an assumption statement, not a complete control strategy.",
        "Poor overlap, interference, and measurement error usually require specialized modules."
      ]
    }
  ]
};
