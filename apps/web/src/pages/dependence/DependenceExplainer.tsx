/**
 * The long-form companion to the dependence-ladder ⓘ dot. Every number here was measured this session
 * (docs/dependence-design.md), not asserted — including the 235% invisible-confounding bias, which is the
 * reason the whole layer got rebuilt.
 */
export function DependenceExplainer() {
  return (
    <div className="fx-page">
      <header className="fx-header">
        <h1>How does the <em>joint</em> work — and why is it a <em>ladder</em>?</h1>
        <p className="fx-lede">
          A causal model is not just arrows. The variables with no parents — the exogenous ones — still have to
          come from <i>somewhere</i>, and in the real world they co-vary: older people have smoked longer,
          heavier drinkers weigh more. That co-variation is the <b>joint</b>, and getting it wrong is not a
          cosmetic error — it can manufacture confounding your DAG cannot see.
        </p>
        <nav><a href="/">← back to nudagitty</a></nav>
      </header>

      <section id="two-halves">
        <h2>1. Dependence has <em>two halves</em>, and they must not drift</h2>
        <p>Every way of making variables co-vary answers two separate questions:</p>
        <ul className="fx-list">
          <li><b>Structure</b> — <i>do these share a hidden cause?</i> This is what decides backdoor paths,
            d-separation, and which variables you must adjust for. It is a claim about the graph.</li>
          <li><b>Functional form</b> — <i>…and how strongly, with what shape?</i> ρ = 0.8? Gaussian, or heavy in
            the tails? This is a claim about the numbers.</li>
        </ul>
        <p>
          For a long time this tool kept those two halves in <b>different objects</b>. A copula carried the
          form but put nothing in the graph; a bidirected edge carried the structure but generated nothing.
          Each was the other's missing half — and every bug in the layer lived in that seam.
        </p>
        <aside className="fx-aside">
          <b>The measured cost.</b> Couple a treatment-predictor <code>X1</code> to an outcome-predictor
          <code>X2</code> — neither a confounder on its own. The DAG saw no backdoor path and reported
          <b> no confounding</b>. But a coupling <i>is</i> a latent common cause, so the real graph is
          <code>T ← X1 ← U → X2 → Y</code>, wide open. The estimator returned <b>+3.35</b> against a truth of
          <b>+1.00</b> — a 235% bias, and the fix (adjust for either coupled variable) was one click away with
          nothing to point you at it.
        </aside>
        <p className="fx-punch">
          Now a coupling is a real <b>latent node</b> in the graph — the cloud you always saw, made real. The
          structure and the form are one object, so they cannot disagree, and the backdoor path is visible.
        </p>
      </section>

      <section id="ladder">
        <h2>2. The ladder: smallest honest joint first</h2>
        <p>
          The same principle as the outcome-model ladder. Start with the smallest hypothesis class; climb only
          when the data earns it. Climbing does not make you <i>more right</i> — it changes the <b>kind</b> of
          assumption you are making, and a bigger class fit to thin data invents dependence that is not there.
        </p>
        <table className="fx-table fx-table-wide">
          <thead><tr><th>rung</th><th>model</th><th>assumes</th><th>climb when</th></tr></thead>
          <tbody>
            <tr><td><b>0</b></td><td>Independent</td><td>nothing co-varies</td><td>the honest default with no reason to couple</td></tr>
            <tr><td><b>1</b></td><td>Gaussian, one ρ</td><td>one correlation for every pair; no tails</td><td>they clearly move together and you have one number</td></tr>
            <tr><td><b>2</b></td><td>Gaussian vine</td><td>a separate rank correlation per pair</td><td>the pairs differ — some strong, some barely</td></tr>
            <tr><td><b>3</b></td><td>+ Clayton / Gumbel / Frank, rotations</td><td>tail dependence, asymmetry</td><td>the joint <i>extremes</i> are heavier than Gaussian (co-crashes)</td></tr>
            <tr><td><b>4</b></td><td>+ mixtures, moderated τ</td><td>dependence that shifts by regime</td><td>the coupling itself changes with another variable</td></tr>
            <tr className="fx-row-strong"><td><b>5</b></td><td>Replay (plasmode)</td><td>nothing — it <i>is</i> the data's joint</td><td>you have the real rows and never need to change them</td></tr>
          </tbody>
        </table>
        <p>
          <b>Replay sits at the top for the same reason a random forest tops the outcome ladder</b>: it is
          nonparametric and cannot lie about shape — <i>and</i> it cannot extrapolate, cannot be tuned, and
          cannot answer a “what if they were less correlated?” question. It is the ceiling, and naming that
          ceiling is what keeps this a ladder rather than a ranking.
        </p>
      </section>

      <section id="rungs-are-one-engine">
        <h2>3. The rungs are all <em>one</em> copula</h2>
        <p>
          A regular vine is a <b>complete parameterisation of a dependence structure</b> — every edge is a
          conditional (partial) correlation, and the map is a bijection. So rungs 1–4 are not four engines;
          they are one, showing more of itself. Rung 1 is a vine with every τ equal; rung 2 lets them differ;
          rung 3 swaps the Gaussian pair-copula for one with tails; rung 4 lets τ be a function.
        </p>
        <p>
          There used to be a separate “one-factor” engine for rung 1, and it hid a trap: the correlation lived
          on the <i>edge</i> and the residual spread on the <i>node</i>, with an invariant tying them that
          spanned both. Edit one in the editor and the marginal broke — silently, by 3% or by 38%, depending
          where you started. It is gone: rung 1 is now just a vine with equal correlations, and there is
          nothing to break.
        </p>
        <pre className="fx-math">{`τ  — Kendall's rank correlation, the ONE number every rung speaks
     (it is invariant to the marginals, and every copula family is parameterised by it)

Gaussian:   ρ = sin(π·τ/2)          the pair-copula's own parameter
Spearman:   ρ_s = (6/π)·arcsin(ρ/2) the rank correlation you SEE in the data`}</pre>
      </section>

      <section id="provenance">
        <h2>4. Authored or fitted? The cloud now <em>says</em>.</h2>
        <p>
          Which rung you are on is one axis. <b>Where the numbers came from</b> is a separate one, and it used
          to be invisible: the cloud looked “data-learned” whether you had learned the joint or typed
          <code>τ = 0.4</code> as a guess.
        </p>
        <ul className="fx-list">
          <li><b>Authored</b> — you set the dependence. A teaching knob, or a deliberate scenario.</li>
          <li><b>Fitted</b> — the dependence was <b>learned from a dataset</b>: tie-corrected Kendall τ̂ per
            pair, projected to the nearest coherent joint, then regenerated. This is the thing a sandbox is
            for — <b>learn the real joint, then perturb it</b>, which replay cannot do (it is all-or-nothing)
            and a guess cannot do (it is not the data's joint).</li>
        </ul>
        <p className="fx-punch">
          Same picture, opposite epistemics. The label tells you which you are looking at — so a guess never
          again gets to wear the costume of data.
        </p>
      </section>

      <section id="marginals">
        <h2>5. A copula never touches the <em>marginals</em></h2>
        <p>
          This is the property that makes the whole thing safe to tune. Sklar's theorem splits a joint into two
          independent pieces: the <b>marginals</b> (each variable's own shape) and the <b>copula</b> (how their
          <i>ranks</i> move together). Slide the correlation from 0 to 0.9 and every histogram stays exactly
          where it was — only the scatter tightens. So you can ask “what does poor overlap do to my estimator?”
          by turning one knob, with nothing else moving underneath you.
        </p>
        <aside className="fx-aside">
          Under the hood this is NORTA: draw correlated uniforms from the copula, then push each through its
          own variable's inverse-CDF. The inverse-CDF is exact for continuous families and a true <b>step</b>
          for atomic ones (a count is always a whole number, a category always a real level) — so coupling a
          Poisson or a binary confounder can never produce a fractional value.
        </aside>
      </section>

      <footer className="fx-footer">
        <p>Deeper: <code>docs/dependence-design.md</code> — the redesign, with every measured number and the
          approximation it deliberately accepts (one latent per block is conservative, never anti-conservative).</p>
        <nav><a href="/">← back to nudagitty</a></nav>
      </footer>
    </div>
  );
}
