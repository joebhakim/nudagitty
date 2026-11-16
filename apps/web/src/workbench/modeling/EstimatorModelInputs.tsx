import type { ModelSpecification } from "@nudagitty/core";
import { NodeText } from "../../shared/NodeNames";

function InputList({ label, ids }: { label: string; ids: string[] }) {
  const names = <span className="estimator-input-names">{ids.map(id => <NodeText key={id}>{id}</NodeText>)}</span>;
  return ids.length > 4
    ? <details><summary>{label} · {ids.length}</summary>{names}</details>
    : <div><span>{label}: </span>{ids.length ? names : <span>none</span>}</div>;
}

/** Informational: differences are allowed and never rewrite the authored model. */
export function EstimatorModelInputs({ specification, selected, endpoints = [] }: {
  specification?: ModelSpecification; selected?: string[]; endpoints?: string[];
}) {
  if (!specification) return <small>Model not specified</small>;
  const baseline = specification.inputs.filter(id => !endpoints.includes(id));
  const unused = selected?.filter(id => !baseline.includes(id)) ?? [];
  const extra = selected ? baseline.filter(id => !selected.includes(id)) : [];
  return <div className="estimator-model-inputs">
    <InputList label="Inputs" ids={specification.inputs} />
    {unused.length > 0 && <InputList label="Selected, unused" ids={unused} />}
    {extra.length > 0 && <InputList label="Not selected" ids={extra} />}
  </div>;
}
