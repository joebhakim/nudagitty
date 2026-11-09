import type { ModelFacet } from "@nudagitty/core";
import "./modeling.css";

export function ModelFacetControls({ value, onChange }: { value: ModelFacet; onChange: (facet: ModelFacet) => void }) {
  return <div className="model-facet-controls" role="group" aria-label="Specification to edit">
    <span>Edit</span>
    <button type="button" className="facet-dgp" aria-pressed={value === "dgp"} onClick={() => onChange("dgp")}><i />Generator</button>
    <button type="button" className="facet-analyst" aria-pressed={value === "analyst"} onClick={() => onChange("analyst")}><i />Analyst</button>
  </div>;
}
