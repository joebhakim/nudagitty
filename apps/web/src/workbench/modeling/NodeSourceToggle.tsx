import type { NodeValueChoice } from "@nudagitty/core";

export function NodeSourceToggle({ state, label, onChange, showLabels = false, inline = false }: {
  state: NodeValueChoice; label: string; onChange: (choice: "data" | "dgp") => void; showLabels?: boolean; inline?: boolean;
}) {
  const group = state.members.length > 1 ? ` Switches together: ${state.memberLabels.join(", ")}.` : "";
  const intervention = state.override === undefined ? "" : ` do(${label} = ${state.override}) currently overrides this source. Removing the intervention restores the selected source.`;
  return <div className={`node-source-toggle nodrag nopan${showLabels ? " labelled" : ""}${inline ? " inline" : ""}`} role="group" aria-label={`${label} values`}
    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    {showLabels && <span className="source-caption">{intervention ? "Underlying source" : "Values supplied by"}</span>}
    {intervention && <small className="source-override" title={intervention}>do({state.override})</small>}
    {(["data", "dgp"] as const).map(choice => {
      const issue = choice === "data" ? state.dataIssue : state.dgpIssue;
      const title = (issue ?? (choice === "data" ? "Data · use attached observations." : "DGP · simulate from current model parameters, supplied or estimated.")) + group + intervention;
      return <span key={choice} title={title}><button type="button" className={`source-${choice}`} aria-label={`${label}: ${choice === "data" ? "Data" : "DGP"}`}
        aria-pressed={state.active === choice} disabled={Boolean(issue)} onClick={() => onChange(choice)}>{choice === "data" ? "▦" : "ƒ"}{showLabels && (choice === "data" ? " Data" : " DGP")}</button></span>;
    })}
    {inline && state.members.length > 1 && <small className="source-members">Switch together: {state.memberLabels.map((name, index) => <code key={state.members[index]}>{name}</code>)}</small>}
  </div>;
}
