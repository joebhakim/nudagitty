function ProvenanceNodeMark(props: { kind: "data" | "authored" }) {
  return props.kind === "data" ? (
    <svg className="prov-nodemark" viewBox="-11 -11 22 22" aria-hidden="true">
      <circle r="9" fill="#1f8a6d" />
      <g>
        <rect x="-5" y="-4.5" width="10" height="9" rx="1.2" fill="none" stroke="#fff" strokeWidth="1.1" />
        <line x1="-5" y1="-0.5" x2="5" y2="-0.5" stroke="#fff" strokeWidth="0.9" />
        <line x1="0" y1="-4.5" x2="0" y2="4.5" stroke="#fff" strokeWidth="0.9" />
      </g>
    </svg>
  ) : (
    <svg className="prov-nodemark" viewBox="-11 -11 22 22" aria-hidden="true">
      <circle r="9" fill="#c08a2e" />
      <text x="0" y="4" textAnchor="middle" fontSize="13" fontStyle="italic" fontWeight="700" fill="#fff">ƒ</text>
    </svg>
  );
}

export function GraphLegend(props: {
  showNoise: boolean;
  showProvenance: boolean;
  causalGraphStatus?: "partial" | "working_complete";
  onCausalGraphStatusChange?: (status: "partial" | "working_complete") => void;
}) {
  return (
    <aside
      className={`graph-legend flow-graph-legend${props.showProvenance ? " with-provenance" : ""}`}
      aria-label="Graph legend"
    >
      <div className="flow-graph-legend-title">Legend</div>

      <section className="flow-graph-legend-section" aria-labelledby="graph-legend-distributions">
        <div className="flow-graph-legend-section-title" id="graph-legend-distributions">Variable distributions</div>
        <div><strong>Gray bars:</strong> attached observations, unchanged by model edits.</div>
        <div><strong>Dashed teal:</strong> model density or binned draws, on the same scale.</div>
        <div>Reference inputs use recorded parent rows where available. Current scenario includes interventions and filters. Each plot states its context.</div>
      </section>

      <section className="flow-graph-legend-section" aria-labelledby="graph-legend-parameters">
        <div className="flow-graph-legend-section-title" id="graph-legend-parameters">Edge coefficients</div>
        <div><strong>Dotted arrow · ?:</strong> coefficient not estimated or specified.</div>
        <div>Select an arrow to specify its coefficient or open its target’s probability law for fitting.</div>
        <div><strong>Faded dashed arrow:</strong> the target is using recorded rows for generation.</div>
      </section>

      <section className="flow-graph-legend-section" aria-labelledby="graph-legend-roles">
        <div className="flow-graph-legend-section-title" id="graph-legend-roles">Roles and operations</div>
        <div className="flow-graph-legend-row">
          <span className="flow-graph-legend-node exposure" />
          <span><strong>intervention</strong> — the cause you do()</span>
        </div>
        <div className="flow-graph-legend-row">
          <span className="flow-graph-legend-node outcome" />
          <span><strong>outcome</strong> — the effect measured</span>
        </div>
        <div className="flow-graph-legend-row">
          <span className="flow-graph-legend-node adjusted" />
          <span><strong>adjusted</strong> — conditioned on</span>
        </div>
        <div className="flow-graph-legend-row">
          <span className="flow-graph-legend-node selected" />
          <span><strong>sample marker</strong> — selected sub-population</span>
        </div>
        <div className="flow-graph-legend-row">
          <span className="flow-graph-legend-node latent" />
          <span><strong>latent</strong> — unobserved</span>
        </div>
        <div className="flow-graph-legend-row">
          <span className="flow-graph-legend-node instrument" />
          <span><strong>instrument</strong> — an IV</span>
        </div>
        {props.showNoise && (
          <div className="flow-graph-legend-row">
            <span className="flow-graph-legend-node noise" />
            <span><strong>disturbance (ε)</strong> — a node&apos;s own unmodeled causes</span>
          </div>
        )}
      </section>

      {props.showProvenance && (
        <section className="flow-graph-legend-section provenance" aria-labelledby="graph-legend-provenance">
          <div className="flow-graph-legend-section-title" id="graph-legend-provenance">Provenance overlay</div>
          <div className="flow-graph-legend-group">Node observation</div>
          <div className="flow-graph-legend-row">
            <ProvenanceNodeMark kind="data" />
            <span><strong>observed column</strong> attached</span>
          </div>
          <div className="flow-graph-legend-row">
            <ProvenanceNodeMark kind="authored" />
            <span><strong>model variable</strong> — no observed column</span>
          </div>
          <div className="flow-graph-legend-group">Edge parameter</div>
          <div className="flow-graph-legend-row">
            <i className="prov-swatch prov-fitted" />
            <span><strong>fitted</strong> from data 📌</span>
          </div>
          <div className="flow-graph-legend-row">
            <i className="prov-swatch prov-authored" />
            <span><strong>authored</strong> by you ✎</span>
          </div>
          <div className="flow-graph-legend-row">
            <i className="prov-swatch prov-not-learned" />
            <span><strong>not learned</strong> — structural only</span>
          </div>
          <div className="flow-graph-legend-group">Causal assertion</div>
          <div className="flow-graph-legend-row">
            <i className="prov-swatch prov-causal-basis" />
            <span><strong>{props.causalGraphStatus === "working_complete" ? "working graph" : "partial graph"}</strong> — arrow basis is separate from its fitted number</span>
          </div>
          {props.onCausalGraphStatusChange && (
            <button
              type="button"
              className="causal-status-action"
              onClick={() => props.onCausalGraphStatusChange?.(
                props.causalGraphStatus === "working_complete" ? "partial" : "working_complete"
              )}
            >
              {props.causalGraphStatus === "working_complete" ? "Mark graph partial" : "Adopt for this question"}
            </button>
          )}
        </section>
      )}
    </aside>
  );
}
