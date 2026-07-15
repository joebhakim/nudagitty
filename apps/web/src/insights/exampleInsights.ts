/**
 * EXAMPLE INSIGHTS — a TEMP, to-be-refined module.
 *
 * Per-example "here is the surprising, non-obvious finding" notes, surfaced by a top-bar button that appears
 * ONLY when the current example has an entry here. This is deliberately separate from `summary` (the menu
 * blurb) and the "Explain this example" denouement: those describe what the example IS; an insight records
 * what was SURPRISING about it — a result even an expert might not predict a priori, worth not losing.
 *
 * This is the seed of a proper per-example tutorial system. The existing "Take the tour" is a single
 * hardcoded LaLonde walkthrough; the intended direction is example-specific guidance, and this static
 * insight card is the first, minimal step. Expect the shape to change.
 *
 * To add one: a new entry keyed by example id. `surprise` is the one-line counterintuitive claim (rendered
 * as a callout); `body` is paragraphs (inline **bold** supported). Keep numbers matched to the shipped seed.
 */
export interface ExampleInsight {
  title: string;
  surprise: string;
  body: string[];
}

export const EXAMPLE_INSIGHTS: Record<string, ExampleInsight> = {
  "two-ladder-tail": {
    title: "The copula's tail, your model, and positivity — three things that shouldn't interact, but do",
    surprise:
      "The shape of the confounder joint (Clayton vs Gaussian) changes your causal estimate — but ONLY while your outcome model is too small to see the confounder curve. Make the model bigger and the tail stops mattering. Yet the same fix does nothing for IPW and matching, which stay broken no matter how flexible the model.",
    body: [
      "This is the finding worth writing down, because it is genuinely hard to predict a priori — a lot of practising causal-inference people would not have called it: that a copula's **tail dependence** is a causal quantity whose bite is **conditional on your outcome model's flexibility**, and that fixing the outcome model rescues the model-based estimators while leaving the design-based ones exactly as broken.",
      "**Why the tail bites the model-based estimators — but only when the model is small.** At matched Kendall τ with identical marginals, the copula CANNOT move a model-based estimate under a *correctly specified* model: the standardized per-stratum effect is a constant, and a constant averages to itself over any distribution of confounders. So the copula is invisible to it — provably. The tail re-enters only through **misspecification**: a linear model fit to a curved truth must extrapolate a straight line into the treated-free corner, and the copula decides how much of the population sits in that corner (Clayton piles it in; Gaussian spreads it out). Same τ, different amount of extrapolation error. Verified: the outcome-regression gap between Clayton and Gaussian grows monotonically — 0.00, 0.31, 0.62, 0.93 — as the true nonlinearity strengthens, and is exactly 0 when the model is correct.",
      "**Why climbing the model ladder immunizes you.** Switch the estimator's confounder basis from linear to quadratic and it can finally represent the curve, so it no longer has to guess in the corner — and both copula families snap back to the truth (+1.0). Two ladders — the joint's tail and the model's flexibility — and they are not independent: a model too small for the confounder surface is what makes you vulnerable to the tail.",
      "**And the part that surprises even after all that: the exact same fix does NOTHING for IPW and matching.** Glance at them in the methods table and toggle the basis linear ↔ quadratic — IPW stays ≈ +3.7 and matching ≈ +2.3 at *every* basis. Model flexibility is the wrong medicine for them, because their problem is not the outcome model — it is **positivity**. There is genuinely no data in that corner, and no amount of model flexibility conjures treated units into an empty region. The model-based estimators survive by extrapolating a model you can at least make correct; the design-based ones simply have nothing to weight or match against, and no ladder reaches them.",
      "The through-line: **which estimator you can save, and by which knob, depends on WHY it's failing.** Misspecification is fixed by a bigger model. Positivity is not fixed by anything — you can only widen the correct model's reach on faith, or admit the effect isn't identified there. The copula's tail sits at the intersection, deciding how much of your sample lands in each kind of trouble.",
    ],
  },

  "copula-hidden-confounder": {
    title: "A correlation you author between two 'non-confounders' is confounding — and the DAG used to be blind to it",
    surprise:
      "Neither variable is a confounder on its own (one touches only treatment, the other only the outcome). But coupling them is a latent common cause, so it opens a backdoor — and turning the coupling up moves every estimate while the do()-oracle sits perfectly still.",
    body: [
      "Provider predicts who is treated; Frailty predicts the outcome. Read the arrows and adjust for neither — you would be right about the graph as drawn. But they are coupled, and a copula coupling IS a latent common cause U, so the true graph is Treatment ← Provider ← U → Frailty → Outcome: a wide-open backdoor that no single arrow reveals.",
      "**Turn the coupling up in the DGP panel (the ρ slider) and watch two things move in opposite ways.** The observed comparison and the (unadjusted) AIPW climb — from +1.0 at ρ=0 toward +3.2 at strong coupling — while the **re-simulated oracle never budges from +1.0**. The gap between them IS the confounding, and you are authoring it with one knob. The reason the oracle holds: do() severs the backdoor at the treatment, and a copula never touches the marginals (Sklar), so the intervention distribution is untouched.",
      "**The uncomfortable part:** before the copula became a real latent node in the graph, the app drew the 'shared hidden causes' cloud but the structural diagnosis reported **no confounding at all** — and every estimator returned the biased number with nothing to explain it. The fix was to stop hiding the latent; now the backdoor is a path the DAG lists, and adjusting for either coupled variable recovers the truth.",
    ],
  },
};

export function exampleInsight(exampleId: string | null | undefined): ExampleInsight | null {
  return exampleId ? EXAMPLE_INSIGHTS[exampleId] ?? null : null;
}
