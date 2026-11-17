import type { NodeValueChoice } from "@nudagitty/core";

export function NodeSourceToggle({ state, label, onChange, showLabels = false }: {
  state: NodeValueChoice; label: string; onChange: (choice: "data" | "dgp") => void; showLabels?: boolean;
}) {
  const group = state.members.length > 1 ? ` Switches the joint source for ${state.members.join(", ")}.` : "";
  return <div className={`node-source-toggle nodrag nopan${showLabels ? " labelled" : ""}`} role="group" aria-label={`${label} values`}
    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    {showLabels && <span className="source-caption">Values supplied by</span>}
    {(["data", "dgp"] as const).map(choice => {
      const issue = choice === "data" ? state.dataIssue : state.dgpIssue;
      const title = (issue ?? (choice === "data" ? "Data · use attached observations." : "DGP · simulate from current model parameters, supplied or estimated.")) + group;
      return <span key={choice} title={title}><button type="button" className={`source-${choice}`} aria-label={`${label}: ${choice === "data" ? "Data" : "DGP"}`}
        aria-pressed={state.active === choice} disabled={Boolean(issue)} onClick={() => onChange(choice)}>{choice === "data" ? "▦" : "ƒ"}{showLabels && (choice === "data" ? " Data" : " DGP")}</button></span>;
    })}
  </div>;
}
