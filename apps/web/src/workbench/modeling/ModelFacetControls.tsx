import type { ModelFacet } from "@nudagitty/core";
import "./modeling.css";

export function ModelFacetControls({ value, onChange, hasGenerator = true }: { value: ModelFacet; onChange: (facet: ModelFacet) => void; hasGenerator?: boolean }) {
  if (!hasGenerator) return null;
  return <div className="model-facet-controls" role="group" aria-label="Specification to edit">
    {hasGenerator && <span className="muted">Compare</span>}
    {hasGenerator && <button type="button" className="facet-dgp" aria-pressed={value === "dgp"} onClick={() => onChange("dgp")}><i />Reference</button>}
    <button type="button" className="facet-analyst" aria-pressed={value === "analyst"} onClick={() => onChange("analyst")}><i />Model</button>
  </div>;
}
