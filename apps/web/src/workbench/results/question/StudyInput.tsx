import { currentRowPlan } from "@nudagitty/core";
import type { AnalysisPlan, ModelDocument } from "@nudagitty/core";

/** Estimator input is independent of each node's forward-value source and of integration accuracy. */
export function StudyInput({ document, plan, onChange }: { document: ModelDocument; plan: AnalysisPlan; onChange: (plan: AnalysisPlan) => void }) {
  const attachment = document.data.attachments.find(a => a.nodeId === plan.outcome);
  const source = plan.sampleSource ?? (document.data.attachments.length ? "recorded" : "live");
  const rowPlan = currentRowPlan(document);
  return <div className="quantity-fields study-input">
    <label>Estimates from<select aria-label="Estimator input" value={source} onChange={e => onChange({ ...plan, sampleSource: e.target.value as "recorded" | "live" })}>
      <option value="recorded">Recorded table</option><option value="live">Live synthetic study</option>
    </select></label>
    {source === "live" ? <label>Study rows<input type="number" aria-label="Study rows" min={1} max={100000} step={1} disabled={Boolean(rowPlan.rows)}
      title={rowPlan.rows ? rowPlan.description : "Finite study size; separate from Monte Carlo integration draws"}
      value={rowPlan.rows ?? plan.studyRows ?? document.scenario.generatedRows ?? Math.max(320, ...Object.values(document.scenario.nodeViews).map(v => v.sampleSize))}
      onChange={e => { const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n) && n > 0 && n <= 100000) onChange({ ...plan, studyRows: n }); }} /></label>
      : <small>{attachment ? document.data.datasets[attachment.datasetId]?.name : "No outcome table selected"}</small>}
    {source === "live" && <small style={{ gridColumn: "1 / -1" }}>Follows current Data/DGP choices. Estimator fits do not change the producing DGP. Keep rows in the Data window.</small>}
  </div>;
}
