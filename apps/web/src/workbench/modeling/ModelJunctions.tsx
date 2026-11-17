import { ViewportPortal } from "@xyflow/react";
import { useMemo } from "react";
import { modelFacetDocument, modelNodeFacets, normalMixtureGraph } from "@nudagitty/core";
import type { GraphNode, ModelDocument, ModelFacet } from "@nudagitty/core";
import { hasModelJunction, modelSummary } from "./modelSummary";
import type { ModelPart } from "./ModelComparisonEditor";
import type { Selection } from "../canvas/types";

export const modelJunctionPoint = (node: GraphNode) => ({ x: node.position.x, y: node.position.y - 65 });

export function ModelJunctions({ document, nodes, selection, onOpen }: {
  document: ModelDocument; nodes: Map<string, GraphNode>; selection: Selection;
  onOpen: (nodeId: string, facet: ModelFacet, part: ModelPart) => void;
}) {
  const dgp = useMemo(() => modelFacetDocument(document, "dgp"), [document]);
  const membership = useMemo(() => modelNodeFacets(document), [document]);
  const selectedId = selection?.kind === "node" ? selection.id : selection?.kind === "edge"
    ? [...document.graph.edges, ...dgp.graph.edges].find(e => e.id === selection.id)?.target : null;
  // Only placement follows the pointer. Parameter summaries belong to the model revision.
  const targets = useMemo(() => [...new Set([...document.graph.edges, ...dgp.graph.edges]
    .filter(e => e.kind === "directed" && document.dgp.edgeRealizations[e.id]?.kind !== "source_relation" && hasModelJunction(document, e.target) && !normalMixtureGraph(document.dgp.statisticalModel, e.target)).map(e => e.target))].map(id => ({ id,
      summaries: (["dgp", "analyst"] as const).filter(facet => membership[id]?.[facet]).map(facet => ({ facet, summary: modelSummary(facet === "dgp" ? dgp : document, id) }))
    })), [document, dgp, membership]);
  return <ViewportPortal>
    {targets.map(({ id, summaries }) => {
      const node = nodes.get(id);
      if (!node) return null;
      const point = modelJunctionPoint(node);
      const selected = id === selectedId;
      return <div key={id} className={`model-junction nodrag nopan${selected ? " expanded" : ""}`} style={{ left: point.x, top: point.y }}
        onPointerDown={event => event.stopPropagation()}>
        <svg className="junction-connector" width="30" height="48" viewBox="0 0 30 48" aria-hidden="true">
          {membership[id]?.analyst && <path className="facet-analyst-stroke" d="M15 5V38" />}{membership[id]?.dgp && <path className="facet-dgp-stroke" d="M15 5V38" strokeDasharray={membership[id]?.analyst ? "5 5" : undefined} />}
          <path className="junction-neutral-arrow" d="M11 33 L15 40 L19 33" />
        </svg>
        <div className="junction-port" aria-label={`Input junction for ${id}`}>
          {summaries.map(({ facet, summary }) => <button type="button" key={facet} className={`facet-${facet}`} title={`${facet === "dgp" ? "Reference" : "Model"} contributions to ${id}`}
            onClick={() => onOpen(id, facet, "contributions")} aria-label={`${id} ${facet} input junction`}>Σ</button>)}
        </div>
        {selected && <div className="junction-models" aria-label={`${id} model pipeline`}>
          {summaries.map(({ facet, summary }) => <div key={facet} className={`junction-lane facet-${facet}`}>
            <span className="junction-owner">{facet === "dgp" ? "Reference" : "Model"}</span>
            <button type="button" title={summary?.expression ?? "No model specified"} onClick={() => onOpen(id, facet, "contributions")}>
              <b>Σ</b> {summary ? `${summary.terms.length + summary.joints.length} terms` : "?"}
            </button><span>→</span>
            <button type="button" title="Transforms the combined predictor" onClick={() => onOpen(id, facet, "response")}>{summary?.link ?? "link ?"}</button><span>→</span>
            <button type="button" onClick={() => onOpen(id, facet, "noise")}>{summary ? `${summary.family} · ${summary.noise}` : "distribution ?"}</button>
            {(summary?.joints.length ?? 0) > 0 && <button type="button" className="junction-joint" onClick={() => onOpen(id, facet, "joint")}
              title="A joint contribution is counted once when its parents meet">{summary!.joints.map(t => t.expression).join(" + ")}</button>}
            {summary && !summary.joints.length && summary.factor.conditionalOn.length > 1 && <button type="button" className="junction-joint add-joint" onClick={() => onOpen(id, facet, "joint")}>+ joint contribution</button>}
          </div>)}
        </div>}
      </div>;
    })}
  </ViewportPortal>;
}
