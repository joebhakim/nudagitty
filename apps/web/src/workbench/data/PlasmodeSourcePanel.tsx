import type { ModelDocument } from "@nudagitty/core";
import { nodeValueChoice } from "@nudagitty/core";
import "./plasmode-source.css";

type JointMode = "shared" | "independent";

// The Plasmode tab of the Joint / DGM editor: the empirical mechanism for the confounder joint. Where
// the Copula tab AUTHORS a parametric dependence, this one reports the wiring AND exposes the one knob
// that matters — shared vs independent resampling (the mirror of dragging a copula's τ to zero).
export function PlasmodeSourcePanel(props: { document: ModelDocument; onSetJointMode: (datasetId: string, mode: JointMode) => void; fittable?: boolean; onFitDgp?: () => void }) {
  const labelOf = (id: string) => props.document.graph.nodes.find((node) => node.id === id)?.label ?? id;

  const byDataset = new Map<string, {
    covariates: Array<{ nodeId: string; column: string }>;
    blocks: Array<ModelDocument["dgp"]["empiricalBlocks"][string]>;
  }>();
  for (const block of Object.values(props.document.dgp.empiricalBlocks)) {
    let entry = byDataset.get(block.datasetId);
    if (!entry) { entry = { covariates: [], blocks: [] }; byDataset.set(block.datasetId, entry); }
    entry.blocks.push(block);
    for (const member of block.members) {
      if (!entry.covariates.some((candidate) => candidate.nodeId === member.nodeId)) {
        entry.covariates.push({ nodeId: member.nodeId, column: member.column });
      }
    }
  }
  const datasets = [...byDataset.entries()].filter(([, entry]) => entry.covariates.length >= 1);

  if (datasets.length === 0) {
    return (
      <div className="plasmode-panel plasmode-panel--empty">
        <p className="plasmode-empty-title">No recorded rows available for replay.</p>
        <p className="plasmode-empty-hint">
          Import a CSV or open an example with recorded data to configure row replay.
        </p>
      </div>
    );
  }

  return (
    <div className="plasmode-panel">
      {props.fittable && (
        <div className="plasmode-fit">
          <div className="plasmode-fit-copy">
            <strong>Fit equation parameters</strong>
            <span>Estimate the existing equations from recorded data: logistic for binary responses, least squares for continuous responses.</span>
          </div>
          <button type="button" className="plasmode-fit-go" onClick={props.onFitDgp}>Fit equations →</button>
        </div>
      )}
      <p className="plasmode-lede">
        Saved resampling settings: shared draws preserve the empirical joint distribution;
        independent draws break pairing. Explicit Data/DGP choices take precedence over these saved settings.
      </p>
      {datasets.map(([datasetId, entry]) => {
        const descriptor = props.document.data.datasets[datasetId];
        const dataset = descriptor?.legacyName ?? descriptor?.name ?? datasetId;
        const mode: JointMode = entry.blocks.length === 1 && entry.blocks[0]?.sampling === "joint_rows"
          ? "shared" : "independent";
        const canToggle = entry.covariates.length >= 2;
        const wired = new Set(props.document.data.attachments
          .filter((attachment) => attachment.datasetId === datasetId)
          .map((attachment) => attachment.column));
        const orphans = descriptor?.data?.columns.filter((column) => !wired.has(column)) ?? [];
        return (
          <div key={datasetId} className="plasmode-source">
            <div className="plasmode-source-head">
              <strong>{dataset}</strong>
              <span>{entry.covariates.length} covariates{canToggle ? "" : " (need ≥2 for a joint)"}</span>
            </div>
            {canToggle && (
              <div className="plasmode-mode" role="group" aria-label="Resample joint mode">
                <span className="plasmode-mode-label">Resampling</span>
                <div className="plasmode-mode-seg">
                  <button type="button" className={mode === "shared" ? "active" : ""} aria-pressed={mode === "shared"}
                    onClick={() => mode !== "shared" && props.onSetJointMode(datasetId, "shared")}>shared</button>
                  <button type="button" className={mode === "independent" ? "active" : ""} aria-pressed={mode === "independent"}
                    onClick={() => mode !== "independent" && props.onSetJointMode(datasetId, "independent")}>independent</button>
                </div>
                <span className="plasmode-mode-hint">{mode === "shared" ? "one shared row → the exact real joint" : "one row each → real marginals, joint broken"}</span>
              </div>
            )}
            <table className="plasmode-map">
              <thead>
                <tr><th>Node</th><th>Values</th><th>Data column</th></tr>
              </thead>
              <tbody>
                {entry.covariates.map((covariate) => (
                  <tr key={covariate.nodeId}>
                    <td className="plasmode-node">{labelOf(covariate.nodeId)}</td>
                    <td>{nodeValueChoice(props.document, covariate.nodeId).active === "data" ? "Data" : nodeValueChoice(props.document, covariate.nodeId).active === "dgp" ? "DGP" : "Unset"}</td>
                    <td className="plasmode-col">{covariate.column}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {orphans.length > 0 && (
              <div className="plasmode-orphans">
                ⚠ {orphans.length} column{orphans.length === 1 ? "" : "s"} in <b>{dataset}</b> {orphans.length === 1 ? "isn't" : "aren't"} wired
                to a node: <b>{orphans.join(", ")}</b>. Add nodes for them (or import again) to bring them into the model.
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
