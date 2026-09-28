import {
  basisLabel,
  compatibleOutcomeResponses,
  normalizeOutcomeModelSpec,
  normalizeVariableModel,
  responseLabel,
  responseSpecFromId,
  responseSpecId
} from "@nudagitty/core";
import type {
  GraphModel,
  OutcomeBasisSpec,
  OutcomeModelSpec,
  OutcomeResponseId
} from "@nudagitty/core";

const BASIS_OPTIONS: Array<{ id: OutcomeBasisSpec["kind"]; label: string }> = [
  { id: "linear", label: "Linear" },
  { id: "quadratic", label: "Quadratic" },
  { id: "restricted_cubic_spline", label: "Restricted cubic spline (4 df)" }
];

const RESPONSE_LABELS: Record<OutcomeResponseId, string> = {
  unsupported: "No support-respecting fitted response",
  gaussian_identity: "Gaussian mean · identity",
  bernoulli_logit: "Bernoulli risk · logit",
  poisson_log: "PPML mean · log",
  gamma_log: "Gamma mean · log",
  two_part_identity: "Two-part · identity amount",
  two_part_log: "Two-part · log amount"
};

function basisFromId(id: OutcomeBasisSpec["kind"]): OutcomeBasisSpec {
  if (id === "quadratic") return { kind: "quadratic" };
  if (id === "restricted_cubic_spline") {
    return {
      kind: "restricted_cubic_spline",
      degreesOfFreedom: 4,
      knots: { kind: "quantiles", probabilities: [0.05, 0.275, 0.5, 0.725, 0.95] }
    };
  }
  if (id === "categorical") return { kind: "categorical" };
  return { kind: "linear" };
}

export function OutcomeModelEditor(props: {
  graph: GraphModel;
  spec: OutcomeModelSpec;
  onChange: (spec: OutcomeModelSpec) => void;
  focusedPredictorId?: string;
}) {
  const outcome = props.graph.nodes.find((node) => node.id === props.spec.outcome.id);
  const exposure = props.graph.nodes.find((node) => node.id === props.spec.exposure.id);
  const outcomeLabel = outcome?.label ?? props.spec.outcome.id;
  const exposureLabel = exposure?.label ?? props.spec.exposure.id;
  const outcomeType = outcome ? normalizeVariableModel(outcome.variable).valueType : "continuous";
  const compatibleResponses = compatibleOutcomeResponses(outcomeType);
  const exposureTerm = props.spec.terms.find((term) => term.role === "exposure" && term.predictor.id === props.spec.exposure.id)
    ?? props.spec.terms.find((term) => term.role === "exposure");
  const adjustmentTerms = props.spec.terms.filter((term) => term.role === "adjustment");
  const modifierFor = (id: string) => props.spec.modifiers.find((modifier) => modifier.modifier.id === id && modifier.modifies.predictor.id === exposureTerm?.predictor.id);
  const commit = (next: OutcomeModelSpec) => props.onChange(normalizeOutcomeModelSpec(next));
  const setTermBasis = (predictor: string, basis: OutcomeBasisSpec) => commit({
    ...props.spec,
    terms: props.spec.terms.map((term) => term.predictor.id === predictor ? { ...term, basis } : term)
  });

  return (
    <details className="outcome-model-editor" open={props.focusedPredictorId ? true : undefined}>
      <summary>
        <span>
          <small>Estimator setting</small>
          <strong>Outcome model</strong>
          <code>{exposureLabel} → {outcomeLabel}</code>
        </span>
        <span className="outcome-model-summary">
          {responseLabel(props.spec.response)} · {exposureTerm ? basisLabel(exposureTerm.basis) : "canonical exposure"}
        </span>
      </summary>

      <div className="outcome-model-editor-body">
        <section>
          <header>
            <strong>Outcome response</strong>
            <span>support and link for {outcomeLabel}</span>
          </header>
          <label className="outcome-model-field">
            <span>{outcomeLabel}</span>
            <select
              aria-label={`Response model for ${outcomeLabel}`}
              value={responseSpecId(props.spec.response)}
              onChange={(event) => commit({ ...props.spec, response: responseSpecFromId(event.target.value as OutcomeResponseId) })}
            >
              {compatibleResponses.map((id) => <option value={id} key={id}>{RESPONSE_LABELS[id]}</option>)}
            </select>
          </label>
        </section>

        <section>
          <header>
            <strong>Predictor shapes</strong>
            <span>each term is independent</span>
          </header>
          {props.spec.terms.map((term) => {
            const node = props.graph.nodes.find((candidate) => candidate.id === term.predictor.id);
            const label = node?.label ?? term.predictor.id;
            const categorical = term.basis.kind === "categorical";
            return (
              <label className={props.focusedPredictorId === term.predictor.id ? "outcome-model-field focused" : "outcome-model-field"} key={`${term.role}:${term.predictor.id}`}>
                <span><b>{label}</b><small>{term.role === "exposure" ? " exposure" : " adjustment"}</small></span>
                {categorical ? <span className="outcome-model-fixed">categorical indicators</span> : (
                  <select
                    aria-label={`Shape of ${label} in the outcome model`}
                    value={term.basis.kind}
                    onChange={(event) => setTermBasis(term.predictor.id, basisFromId(event.target.value as OutcomeBasisSpec["kind"]))}
                  >
                    {BASIS_OPTIONS.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}
                  </select>
                )}
              </label>
            );
          })}
        </section>

        {exposureTerm && adjustmentTerms.length > 0 && (
          <section>
            <header>
              <strong>Effect heterogeneity</strong>
              <span>variables modifying {exposureLabel} → {outcomeLabel}</span>
            </header>
            {adjustmentTerms.map((term) => {
              const node = props.graph.nodes.find((candidate) => candidate.id === term.predictor.id);
              const label = node?.label ?? term.predictor.id;
              const modifier = modifierFor(term.predictor.id);
              return (
                <div className="outcome-model-modifier" key={term.predictor.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={modifier !== undefined}
                      onChange={(event) => commit({
                        ...props.spec,
                        modifiers: event.target.checked
                          ? [...props.spec.modifiers, {
                              modifier: term.predictor,
                              modifies: { predictor: exposureTerm.predictor, target: exposureTerm.target },
                              basis: term.basis.kind === "categorical" ? { kind: "categorical" } : { kind: "linear" }
                            }]
                          : props.spec.modifiers.filter((candidate) => !(candidate.modifier.id === term.predictor.id && candidate.modifies.predictor.id === exposureTerm.predictor.id))
                      })}
                    />
                    <span>{label} modifies the exposure response</span>
                  </label>
                  {modifier && modifier.basis.kind !== "categorical" && (
                    <select
                      aria-label={`Modifier shape for ${label}`}
                      value={modifier.basis.kind}
                      onChange={(event) => commit({
                        ...props.spec,
                        modifiers: props.spec.modifiers.map((candidate) => candidate === modifier
                          ? { ...candidate, basis: basisFromId(event.target.value as OutcomeBasisSpec["kind"]) }
                          : candidate)
                      })}
                    >
                      {BASIS_OPTIONS.filter((option) => option.id !== "restricted_cubic_spline").map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}
                    </select>
                  )}
                </div>
              );
            })}
          </section>
        )}
      </div>
    </details>
  );
}
