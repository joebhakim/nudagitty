import { useEffect, useMemo, useRef } from "react";
import { dataFrameFromSimulation, dataFrameToCsv, documentDatasetAssets } from "@nudagitty/core";
import type { DataColumn, DataFrame, GraphModel, ModelDocument, SimulationResult } from "@nudagitty/core";
import "./data-table.css";

const LABELLED = new Set(["categorical", "ordinal", "binary"]);

function cellText(column: DataColumn, index: number): string {
  const value = column.values[index];
  if (value == null || !Number.isFinite(value)) return "";
  if (column.categories && LABELLED.has(column.type)) return column.categories[Math.round(value)] ?? String(value);
  return Number.isInteger(value) ? String(value) : (Math.round(value * 1000) / 1000).toString();
}

export function DataTablePanel(props: { graph: GraphModel; simulation: SimulationResult; title?: string; orphanColumns?: string[];
  observed?: { document: ModelDocument; datasetId: string; column: string }
}) {
  const selectedColumn = useRef<HTMLTableCellElement>(null);
  const df = useMemo<DataFrame | null>(() => {
    if (!props.observed) return dataFrameFromSimulation(props.graph, props.simulation);
    const { document, datasetId } = props.observed;
    const dataset = documentDatasetAssets(document).resolve(datasetId)?.dataset;
    if (!dataset) return null;
    return { nRows: dataset.rows.length, columns: dataset.columns.map((name, index) => {
      const attachment = document.data.attachments.find(item => item.datasetId === datasetId && item.column === name);
      const variable = document.graph.nodes.find(node => node.id === attachment?.nodeId)?.variable;
      return { name, values: dataset.rows.map(row => row[index] ?? Number.NaN),
        type: variable?.valueType ?? "continuous", categories: variable?.categories, unit: variable?.unit };
    }) };
  }, [props.observed, props.graph, props.simulation]);
  useEffect(() => { selectedColumn.current?.scrollIntoView({ block: "nearest", inline: "center" }); }, [props.observed?.column]);
  if (!df) return <p className="data-table-empty">This dataset is unavailable. Reattach its data to inspect the original rows.</p>;
  const previewRows = Math.min(df.nRows, 200);
  const orphans = props.orphanColumns ?? [];
  const download = () => {
    const csv = dataFrameToCsv(df);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${props.observed ? "recorded" : "current-sample"}-${(props.title ?? "untitled").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "sample"}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  if (df.columns.length === 0) return <p className="data-table-empty">No variables to show yet.</p>;
  return (
    <div className="data-table-panel">
      <p className="muted">{props.observed ? "Recorded table · unchanged by source switches or model edits." : "Current sample · follows Data/DGP choices and interventions; not a recorded table."}</p>
      {orphans.length > 0 && (
        <div className="data-orphan-warning">
          ⚠ {orphans.length} column{orphans.length === 1 ? "" : "s"} in the source data {orphans.length === 1 ? "isn't" : "aren't"} in the DAG (unused): <b>{orphans.join(", ")}</b>. Add nodes for them, or they're dropped from the generated data.
        </div>
      )}
      <div className="data-table-head">
        <span>{df.columns.length} variables × {df.nRows.toLocaleString()} rows{df.nRows > previewRows ? ` — showing the first ${previewRows}` : ""}</span>
        <button type="button" className="data-download" onClick={download}>⭳ Download CSV</button>
      </div>
      <div className="data-table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th className="data-rownum">#</th>
              {df.columns.map((column) => (
                <th key={column.name} ref={column.name === props.observed?.column ? selectedColumn : undefined}
                  className={column.name === props.observed?.column ? "data-column-selected" : undefined}>{column.name}<span className="data-coltype">{column.unit ? column.unit : column.type}</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: previewRows }, (_, i) => (
              <tr key={i}>
                <td className="data-rownum">{i + 1}</td>
                {df.columns.map((column) => <td key={column.name} className={`${LABELLED.has(column.type) ? "data-cat" : "data-num"}${column.name === props.observed?.column ? " data-column-selected" : ""}`}>{cellText(column, i)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
