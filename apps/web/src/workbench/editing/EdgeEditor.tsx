import type {
  EdgeMechanism,
  EdgeMechanismKind,
  GraphEdge,
  ImposedEffect,
  LegacyGraphDocument,
  ModelDocument,
  ParameterRef,
  SimulatedNodeState,
  SimulationResult,
  StatisticalModelIntent,
  VariableModel
} from "@nudagitty/core";
import { defaultEdgeMechanism, imposableEffectV3, imposedEffectEdgeV3, normalizeEdgeMechanism, relationSemantics } from "@nudagitty/core";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EDGE_MECHANISMS } from "./mechanisms";
import { chartFrame } from "../../shared/charts/chartFrame";
import { computeEdgeTransfer } from "../../shared/charts/edgeTransfer";
import { functionGlyphPath } from "./mechanisms";
import { nodeOutputLabel } from "../../shared/labels";
import { EditableNumberField as TactileNumberField } from "../../shared/controls/index";
import { formatSignedValue, formatValue } from "../../shared/formatting";
import { SvgAxisName } from "../../shared/NodeNames";
import { FamilyGuardrail } from "./FamilyGuardrail";
import type { ImposeSpec } from "./ImposedEffectPad";
import { EffectEdgeFitWarning, ImposedEffectPad, ImposeEffectCard } from "./ImposedEffectPad";
import { StatisticalRelationEditor } from "./StatisticalModelEditor";
import { useWorkbenchStore } from "../../app/state/workbenchStore";

export function EdgeEditor(props: {
  edge: GraphEdge;
  document: LegacyGraphDocument;
  intent: ModelDocument;
  simulation: SimulationResult;
  onCoefficient: (edge: GraphEdge, coefficient: number) => void;
  onMechanism: (edge: GraphEdge, patch: Partial<EdgeMechanism>) => void;
  onDelete: (edgeId: string) => void;
  onImposedEffect: (patch: Partial<ImposedEffect>) => void;
  onImposeEffect: (spec: ImposeSpec) => void;
  onClearImposedEffect: () => void;
  onChangeFamily: (nodeId: string, kind: VariableModel["valueType"]) => void;
  onAuthorNumber: (ref: ParameterRef) => void;
  onStatisticalModel: (model: StatisticalModelIntent) => void;
  onFitModel?: () => void;
  onRelationSemantics: (edgeId: string, statistical: boolean, causal: boolean) => void;
}) {
  const editProbabilityLaw = useWorkbenchStore((state) => state.editProbabilityLaw);
  const unestimated = props.intent.dgp.parameters.some((parameter) =>
    parameter.ref.kind === "edge_coefficient" && parameter.ref.edgeId === props.edge.id && parameter.authority.kind === "unset");
  const committed = useMemo(() => normalizeEdgeMechanism(props.document.simulation.edges[props.edge.id]), [props.document.simulation.edges, props.edge.id]);
  // The edge is edited as a local draft so dragging/typing only repaints the transfer
  // preview; the simulation is only rebuilt when the user commits.
  const [draft, setDraft] = useState<EdgeMechanism>(committed);
  const [coefficientInput, setCoefficientInput] = useState("");
  const suppliedCoefficient = unestimated && coefficientInput.trim() !== "" && Number.isFinite(Number(coefficientInput));
  const committedKey = JSON.stringify(committed);
  // Follow commits and undo without discarding a draft on an unrelated document update.
  useEffect(() => { setDraft(committed); setCoefficientInput(""); }, [props.edge.id, committedKey, unestimated]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = suppliedCoefficient || JSON.stringify(draft) !== JSON.stringify(committed);
  const commitPatch = useMemo(() => Object.fromEntries(
    Object.entries(draft).filter(([key, value]) =>
      (key === "coefficient" && suppliedCoefficient) || JSON.stringify(value) !== JSON.stringify((committed as unknown as Record<string, unknown>)[key]))
  ) as Partial<EdgeMechanism>, [committed, draft, suppliedCoefficient]);
  const contribution = props.simulation.contributions[props.edge.id] ?? 0;
  const sourceState = props.simulation.nodeStates[props.edge.source];
  const sourceNode = props.document.graph.nodes.find((node) => node.id === props.edge.source);
  const targetNode = props.document.graph.nodes.find((node) => node.id === props.edge.target);
  const sourceLabel = sourceNode ? nodeOutputLabel(sourceNode) : props.edge.source;
  const targetLabel = targetNode ? nodeOutputLabel(targetNode) : props.edge.target;
  const editablePoints = draft.kind === "piecewise_linear" || draft.kind === "monotone_spline";
  const imposed = imposedEffectEdgeV3(props.intent)?.edgeId === props.edge.id;
  const causalBasis = props.intent.metadata.causal.edgeAssertions[props.edge.id];
  const statisticalRelation = props.intent.dgp.statisticalModel?.relations?.[props.edge.id];
  const semantics = relationSemantics(props.intent, props.edge.id);
  const meaning = semantics.statistical ? semantics.causal ? "both" : "generation" : "diagram";
  const realization = props.intent.dgp.edgeRealizations[props.edge.id];
  const editableMeaning = props.edge.kind === "directed" && (!realization ||
    ["equation", "structural_only", "legacy_noop"].includes(realization.kind));
  const hasTargetFactor = Object.values(props.intent.dgp.statisticalModel?.factors ?? {})
    .some((factor) => factor.nodeId === props.edge.target);
  const targetSource = props.intent.scenario.valueSources?.[props.edge.target];
  const usesEquation = targetSource?.kind === "equation" || !targetSource && props.intent.dgp.nodeSources[props.edge.target]?.kind === "equation";
  const showFactor = hasTargetFactor && !usesEquation;
  const expressionRelation = !statisticalRelation && Object.values(props.intent.dgp.statisticalModel?.factors ?? {})
    .some((factor) => factor.relationIds.includes(props.edge.id));
  const equationEditor = <>
    <EdgePanel compact edge={props.edge} mechanism={draft} onDraft={setDraft}
      coefficientInput={unestimated ? coefficientInput : undefined} onCoefficientInput={(raw) => {
        setCoefficientInput(raw);
        setDraft({ ...draft, coefficient: raw.trim() === "" ? committed.coefficient : Number(raw) });
      }} />
    {dirty && <div className="edge-commit-row">
      <button type="button" className="primary" onClick={() => props.onMechanism(props.edge, commitPatch)}>
        Apply parameters
      </button>
      <button type="button" disabled={!dirty} onClick={() => { setDraft(committed); setCoefficientInput(""); }}>Reset</button>
    </div>}
    {(!unestimated || suppliedCoefficient) && <details className="sem-row"><summary><span>Preview</span><span>Contribution of {sourceLabel}</span></summary><EdgeTransferPlot
      mechanism={draft}
      state={sourceState}
      sourceLabel={sourceLabel}
      targetLabel={targetLabel}
      onPoints={editablePoints ? (points) => setDraft({ ...draft, points }) : undefined}
    />
    {!unestimated && <div className="value-card">
      <strong>current contribution</strong>
      <span className={contribution >= 0 ? "positive" : "negative"}>{formatSignedValue(contribution)}</span>
    </div>}</details>}
  </>;
  return (
    <div className="selection-editor connection-editor" aria-label={`Connection ${props.edge.source} to ${props.edge.target}`}>
      <div className="selection-editor-body">
        {semantics.statistical ? <>
          {showFactor ? <StatisticalRelationEditor key={props.edge.id} document={props.intent} edge={props.edge} onChange={props.onStatisticalModel} onFit={props.onFitModel} />
          : imposed ? <>
            <details className="sem-row">
              <summary><span>Effect constraint</span><span>Derived parameters</span></summary>
              <ImposedEffectPad document={props.intent} edgeId={props.edge.id} onChange={props.onImposedEffect} onClear={props.onClearImposedEffect} />
              <EdgeTransferPlot mechanism={committed} state={sourceState} sourceLabel={sourceLabel} targetLabel={targetLabel} />
              <p className="muted">
                δ = <b>{committed.kind === "linear" ? formatValue(committed.coefficient) : "—"}</b> — derived from the imposed estimand.
              </p>
            </details>
          </> : equationEditor}
          {!hasTargetFactor && !usesEquation && <button type="button" onClick={() => editProbabilityLaw(props.edge.target)}>Choose {targetLabel}’s law</button>}
        </> : <p className="muted">This arrow belongs to the causal diagram only. It contributes no values to the simulation.</p>}
        <details className="sem-row edge-causal-ledger">
          <summary><span>Causal interpretation</span><span>{semantics.causal ? "Assumed" : "Not assumed"}</span></summary>
          {editableMeaning ? <>
            <label className="field">
              <span>Arrow meaning</span>
              <select aria-label="Arrow meaning" value={meaning} onChange={(event) => props.onRelationSemantics(
                props.edge.id, event.target.value !== "diagram", event.target.value !== "generation"
              )}>
                <option value="both">Model + causal</option>
                <option value="generation">Model only</option>
                <option value="diagram" disabled={imposed || expressionRelation}>Causal diagram only</option>
              </select>
            </label>
            <p className="muted">{imposed
              ? "Clear the imposed effect before making this arrow diagram-only."
              : expressionRelation ? "Remove this relation from its probability expression before making it diagram-only."
              : "Diagram only removes the numerical term. Undo restores it; enabling generation again starts a default term."}</p>
          </> : <p className="muted">This relation is managed by its data source.</p>}
          <details>
            <summary>Sources and notes</summary>
            <div className="edge-causal-ledger-grid">
              <p><b>Arrow</b><span>{!causalBasis ? "not asserted causally" : causalBasis.support === "explicit" ? "explicitly supported by a cited source" : causalBasis.support === "interpretive" ? "an interpretation informed by the cited source" : "an authored causal assumption"}</span></p>
              <p><b>Certainty</b><span>{!causalBasis ? "statistical relation only" : causalBasis.certainty === "timing_uncertain" ? "within-period timing is uncertain" : "asserted for this working graph"}</span></p>
              <p><b>Sources</b><span>{causalBasis?.sourceIds.length ? causalBasis.sourceIds.map((id) => props.intent.metadata.sources.find((source) => source.id === id)?.label ?? id).join(", ") : "none attached"}</span></p>
            </div>
            {causalBasis?.note && <p className="muted">{causalBasis.note}</p>}
          </details>
          {!showFactor && <details className="sem-row"><summary><span>Simulation benchmark</span></summary>
            <EffectEdgeFitWarning document={props.intent} edge={props.edge} onAuthor={props.onAuthorNumber} />
            {(imposableEffectV3(props.intent, props.edge.id) || imposed) && <FamilyGuardrail document={props.document} nodeId={props.edge.target}
              samples={props.simulation.nodeStates[props.edge.target]?.empirical.samples} onChangeFamily={props.onChangeFamily} />}
            <ImposeEffectCard document={props.intent} edgeId={props.edge.id} onImpose={props.onImposeEffect} />
          </details>}
          {showFactor && imposed && <details className="sem-row"><summary><span>Equation model constraint</span><span>Inactive</span></summary>
            <ImposedEffectPad document={props.intent} edgeId={props.edge.id} onChange={props.onImposedEffect} onClear={props.onClearImposedEffect} />
          </details>}
        </details>
        <div className="button-row">
          <button type="button" onClick={() => props.onDelete(props.edge.id)}>delete</button>
        </div>
      </div>
    </div>
  );
}

export function EdgePanel(props: {
  edge: GraphEdge;
  mechanism: EdgeMechanism;
  onDraft: (mechanism: EdgeMechanism) => void;
  coefficientInput?: string;
  onCoefficientInput?: (value: string) => void;
  compact?: boolean;
}) {
  const mechanism = props.mechanism;
  if (props.compact) {
    const selected = EDGE_MECHANISMS.find(item => item.kind === mechanism.kind);
    const fields: Array<[keyof EdgeMechanism, string]> = mechanism.kind === "linear" ? [["coefficient", "β"]]
      : mechanism.kind === "quadratic" ? [["beta1", "β₁"], ["beta2", "β₂"]]
      : mechanism.kind === "saturating" ? [["scale", "a"], ["steepness", "k"], ["midpoint", "Center"]]
      : mechanism.kind === "threshold" ? [["threshold", "c"], ["low", "low"], ["high", "high"]] : [];
    return <div className="sem-relation-editor">
      <code className="stat-equation sem-equation">{selected?.equation ?? mechanism.kind}</code>
      <details className="sem-row sem-form"><summary><span>Term form</span><span>{selected?.label ?? mechanism.kind}</span></summary>
        <div className="sem-row-content"><select aria-label={`function ${props.edge.source} to ${props.edge.target}`} value={mechanism.kind}
          onChange={event => props.onDraft({ ...defaultEdgeMechanism(event.target.value as EdgeMechanismKind), coefficient: mechanism.coefficient })}>
          {EDGE_MECHANISMS.filter(item => ["linear", "quadratic", "saturating", "threshold", mechanism.kind].includes(item.kind)).map(item =>
            <option key={item.kind} value={item.kind}>{item.label} · {item.equation}</option>)}
        </select></div>
      </details>
      {fields.map(([key, symbol]) => {
        const value = key === "coefficient" && props.coefficientInput !== undefined ? props.coefficientInput : Number(mechanism[key]);
        return <details className="sem-row sem-parameter" key={key}><summary><span>{symbol}</span><span>{value === "" ? "?" : value}</span></summary>
          <div className="sem-row-content"><input aria-label={`${props.edge.id} ${symbol}`} type="number" step="any" value={value} placeholder="?" onChange={event => {
            if (key === "coefficient" && props.coefficientInput !== undefined) props.onCoefficientInput?.(event.target.value);
            else props.onDraft({ ...mechanism, [key]: Number(event.target.value), ...(key === "beta1" ? { coefficient: Number(event.target.value) } : {}) });
          }} /></div>
        </details>;
      })}
      {fields.length === 0 && <details className="sem-row"><summary><span>Parameters</span></summary><div className="sem-row-content">
        <EdgeMechanismFields edge={props.edge} mechanism={mechanism} onMechanism={(_edge, patch) => props.onDraft({ ...mechanism, ...patch })} />
      </div></details>}
    </div>;
  }
  return (
    <div className="edge-panel">
      <div className="field">
        <span>function</span>
        <FunctionPicker
          label={`function ${props.edge.source} to ${props.edge.target}`}
          value={mechanism.kind}
          onOpen={() => undefined}
          onChange={(kind) => props.onDraft({
            ...defaultEdgeMechanism(kind),
            // Form is authored independently from scale. A fitted linear scale therefore remains fitted
            // when its basis is changed to another fittable form (log-linear or power law); the fit becomes
            // stale and the explicit refit command estimates that same slot against the new basis.
            coefficient: mechanism.coefficient
          })}
        />
      </div>
      <EdgeMechanismFields edge={props.edge} mechanism={mechanism} onMechanism={(_edge, patch) => props.onDraft({ ...mechanism, ...patch })} />
      {mechanism.kind === "linear" && (props.coefficientInput !== undefined ? (
        <label className="field">
          <span>coefficient</span>
          <input type="number" step="any" placeholder="?" value={props.coefficientInput}
            onChange={(event) => props.onCoefficientInput?.(event.target.value)} />
        </label>
      ) : (
        <TactileNumberField
          label="coefficient"
          value={mechanism.coefficient}
          step={0.1}
          nudge={1}
          onChange={(coefficient) => props.onDraft({ ...mechanism, coefficient })}
        />
      ))}
    </div>
  );
}

export function EdgeTransferPlot(props: {
  mechanism: EdgeMechanism;
  state?: SimulatedNodeState;
  sourceLabel: string;
  targetLabel: string;
  onPoints?: (points: { x: number; y: number }[]) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const emp = props.state?.empirical;
  const pts = props.mechanism.points ?? [];
  // Domain + sampled curve are computed by a pure helper so the axes auto-fit
  // each function (no forced zero baseline) and the logic is unit-testable.
  const empMin = emp?.min;
  const empMax = emp?.max;
  const model = computeEdgeTransfer(props.mechanism, {
    domain: typeof empMin === "number" && typeof empMax === "number" ? { min: empMin, max: empMax } : null
  });
  const { x0, x1, y0, y1 } = model;
  const W = 320, H = 188;
  const frame = chartFrame({ width: W, height: H, x: { ticks: true, title: true }, y: { ticks: true, title: true }, xDomain: [x0, x1], yDomain: [y0, y1] });
  const { plot, anchors } = frame;
  const sx = frame.xScale;
  const sy = frame.yScale;
  const line = model.samples.filter((point) => point.finite).map((point) => `${sx(point.x).toFixed(1)},${sy(point.y).toFixed(1)}`).join(" ");
  const mean = emp?.mean;

  const toData = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const vx = ((clientX - rect.left) / rect.width) * W;
    const vy = ((clientY - rect.top) / rect.height) * H;
    const dataX = x0 + ((vx - plot.x) / plot.width) * (x1 - x0);
    const dataY = y0 + (1 - (vy - plot.y) / plot.height) * (y1 - y0);
    return { x: dataX, y: dataY };
  };
  const onMove = (event: React.PointerEvent) => {
    if (dragIndex === null || !props.onPoints) return;
    const data = toData(event.clientX, event.clientY);
    if (!data) return;
    // Clamp loosely (one plot-width of slack) rather than to the current axis,
    // so dragging a knot outward lets the axes grow to follow it next render.
    const span = x1 - x0;
    const clampedX = Math.min(Math.max(data.x, x0 - span), x1 + span);
    const next = pts.map((point, index) => index === dragIndex ? { x: clampedX, y: data.y } : point);
    next.sort((a, b) => a.x - b.x);
    props.onPoints(next);
  };

  return (
    <div className="edge-transfer-plot">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="edge-transfer-svg"
        role="img"
        aria-label={`Transfer function from ${props.sourceLabel} to ${props.targetLabel}`}
        onPointerMove={onMove}
        onPointerUp={() => setDragIndex(null)}
        onPointerLeave={() => setDragIndex(null)}
      >
        <rect className="edge-transfer-bg" x={plot.x} y={plot.y} width={plot.width} height={plot.height} rx="5" />
        {model.hasZeroLine && <line className="edge-transfer-zero" x1={plot.x} x2={plot.right} y1={sy(0)} y2={sy(0)} />}
        {mean !== null && mean !== undefined && mean >= x0 && mean <= x1 && (
          <line className="edge-transfer-mean" x1={sx(mean)} x2={sx(mean)} y1={plot.y} y2={plot.bottom} />
        )}
        <polyline className="edge-transfer-line" points={line} />
        {model.xTicks.map((tick, index) => (
          <text
            key={`x${index}`}
            className="edge-transfer-tick"
            x={sx(tick)}
            y={anchors.ticks.xY}
            textAnchor={index === 0 ? "start" : index === model.xTicks.length - 1 ? "end" : "middle"}
          >{formatValue(tick)}</text>
        ))}
        {model.yTicks.map((tick, index) => (
          <text key={`y${index}`} className="edge-transfer-tick" x={anchors.ticks.yX} y={sy(tick) + 4} textAnchor="end">{formatValue(tick)}</text>
        ))}
        <SvgAxisName className="edge-transfer-axis-title" label={props.sourceLabel} x={plot.cx} y={anchors.title.xY} maxChars={26} />
        <text className="edge-transfer-axis-label" x={anchors.title.yX} y={plot.cy} textAnchor="middle" transform={`rotate(-90 ${anchors.title.yX} ${plot.cy})`}>contribution</text>
        {props.onPoints && pts.map((point, index) => (
          <circle
            key={index}
            className={`edge-transfer-handle${dragIndex === index ? " active" : ""}`}
            cx={sx(point.x)}
            cy={sy(point.y)}
            r={5}
            onPointerDown={(event) => {
              setDragIndex(index);
              try { (event.currentTarget as Element).setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
            }}
            onPointerMove={(event) => { if (dragIndex === index) onMove(event); }}
            onPointerUp={() => setDragIndex(null)}
          />
        ))}
      </svg>
      <div className="edge-transfer-caption">
        <span>{props.sourceLabel} → contribution to {props.targetLabel}</span>
        {props.onPoints && <span className="muted">drag the points to shape the curve</span>}
      </div>
    </div>
  );
}

export function FunctionGlyph({ kind }: { kind: EdgeMechanismKind }) {
  return (
    <svg className="function-glyph" viewBox="0 0 32 20" aria-hidden="true" focusable="false">
      <path className="function-glyph-axis" d="M 3 17 H 29 M 4 18 V 3" />
      <path className="function-glyph-curve" d={functionGlyphPath(kind)} />
    </svg>
  );
}

export function FunctionPicker(props: { label: string; value: EdgeMechanismKind; onOpen: () => void; onChange: (kind: EdgeMechanismKind) => void }) {
  const [open, setOpen] = useState(false);
  const selected = EDGE_MECHANISMS.find((item) => item.kind === props.value) ?? EDGE_MECHANISMS[0];
  return (
    <div
      className="function-picker"
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        type="button"
        className="function-picker-trigger"
        aria-label={props.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={selected?.description}
        onClick={() => {
          props.onOpen();
          setOpen((value) => !value);
        }}
      >
        <FunctionGlyph kind={props.value} />
        <span className="function-picker-copy">
          <b>{selected?.label ?? props.value}</b>
          {selected && <code>{selected.equation}</code>}
        </span>
      </button>
      {open && (
        <div className="function-picker-menu" role="listbox" aria-label={`${props.label} options`}>
          {EDGE_MECHANISMS.map((item) => (
            <button
              type="button"
              role="option"
              aria-selected={item.kind === props.value}
              className={item.kind === props.value ? "function-picker-option selected" : "function-picker-option"}
              key={item.kind}
              title={item.description}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                props.onChange(item.kind);
                setOpen(false);
              }}
            >
              <FunctionGlyph kind={item.kind} />
              <span className="function-picker-copy">
                <b>{item.label}</b>
                <code>{item.equation}</code>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function EdgeMechanismFields(props: { edge: GraphEdge; mechanism: EdgeMechanism; onMechanism: (edge: GraphEdge, patch: Partial<EdgeMechanism>) => void }) {
  const set = (patch: Partial<EdgeMechanism>) => props.onMechanism(props.edge, patch);
  if (props.mechanism.kind === "threshold") {
    return <>
      <TactileNumberField label="threshold" value={props.mechanism.threshold} step={0.1} nudge={1} onChange={(threshold) => set({ threshold })} />
      <TactileNumberField label="low" value={props.mechanism.low} step={0.1} nudge={1} onChange={(low) => set({ low })} />
      <TactileNumberField label="high" value={props.mechanism.high} step={0.1} nudge={1} onChange={(high) => set({ high })} />
    </>;
  }
  if (props.mechanism.kind === "smooth_threshold") {
    return <>
      <TactileNumberField label="scale" value={props.mechanism.scale} step={0.1} nudge={1} onChange={(scale) => set({ scale })} />
      <TactileNumberField label="threshold" value={props.mechanism.threshold} step={0.1} nudge={1} onChange={(threshold) => set({ threshold })} />
      <TactileNumberField label="steepness" value={props.mechanism.steepness} min={0.001} step={0.1} nudge={1} onChange={(steepness) => set({ steepness })} />
    </>;
  }
  if (props.mechanism.kind === "saturating") {
    return <>
      <TactileNumberField label="scale" value={props.mechanism.scale} step={0.1} nudge={1} onChange={(scale) => set({ scale })} />
      <TactileNumberField label="midpoint" value={props.mechanism.midpoint} step={0.1} nudge={1} onChange={(midpoint) => set({ midpoint })} />
      <TactileNumberField label="steepness" value={props.mechanism.steepness} min={0.001} step={0.1} nudge={1} onChange={(steepness) => set({ steepness })} />
    </>;
  }
  if (props.mechanism.kind === "quadratic") {
    return <>
      <TactileNumberField label="linear term" value={props.mechanism.beta1} step={0.1} nudge={1} onChange={(beta1) => set({ beta1, coefficient: beta1 })} />
      <TactileNumberField label="quadratic term" value={props.mechanism.beta2} step={0.1} nudge={1} onChange={(beta2) => set({ beta2 })} />
    </>;
  }
  if (props.mechanism.kind === "piecewise_linear") {
    return <PointsEditor points={props.mechanism.points} onChange={(points) => set({ points })} />;
  }
  if (props.mechanism.kind === "hill_emax") {
    return <>
      <TactileNumberField label="baseline" value={props.mechanism.baseline} step={0.1} nudge={1} onChange={(baseline) => set({ baseline })} />
      <TactileNumberField label="max effect" value={props.mechanism.maxEffect} step={0.1} nudge={1} onChange={(maxEffect) => set({ maxEffect })} />
      <TactileNumberField label="EC50" value={props.mechanism.ec50} min={0.001} step={0.1} nudge={1} onChange={(ec50) => set({ ec50 })} />
      <TactileNumberField label="Hill slope" value={props.mechanism.exponent} min={0.001} step={0.1} nudge={1} onChange={(exponent) => set({ exponent })} />
    </>;
  }
  if (props.mechanism.kind === "log_linear") {
    return <>
      <TactileNumberField label="coefficient" value={props.mechanism.coefficient} step={0.1} nudge={1} onChange={(coefficient) => set({ coefficient })} />
      <TactileNumberField label="offset" value={props.mechanism.offset} step={0.1} nudge={1} onChange={(offset) => set({ offset })} />
      <TactileNumberField label="baseline" value={props.mechanism.baseline} step={0.1} nudge={1} onChange={(baseline) => set({ baseline })} />
    </>;
  }
  if (props.mechanism.kind === "power_law") {
    return <>
      <TactileNumberField label="coefficient" value={props.mechanism.coefficient} step={0.1} nudge={1} onChange={(coefficient) => set({ coefficient })} />
      <TactileNumberField label="input scale" value={props.mechanism.scale} min={0.001} step={0.1} nudge={1} onChange={(scale) => set({ scale })} />
      <TactileNumberField label="offset" value={props.mechanism.offset} step={0.1} nudge={1} onChange={(offset) => set({ offset })} />
      <TactileNumberField label="exponent" value={props.mechanism.exponent} min={0.001} step={0.1} nudge={1} onChange={(exponent) => set({ exponent })} />
      <TactileNumberField label="baseline" value={props.mechanism.baseline} step={0.1} nudge={1} onChange={(baseline) => set({ baseline })} />
    </>;
  }
  if (props.mechanism.kind === "monotone_spline") {
    return <PointsEditor points={props.mechanism.points} onChange={(points) => set({ points })} />;
  }
  return null;
}

// Add / remove knots for piecewise & spline edges; the heights are dragged on the preview.
export function PointsEditor(props: { points: { x: number; y: number }[]; onChange: (points: { x: number; y: number }[]) => void }) {
  const points = props.points;
  const addKnot = () => {
    const sorted = [...points].sort((a, b) => a.x - b.x);
    const last = sorted[sorted.length - 1];
    const first = sorted[0];
    const x = last && first ? (last.x + (last.x - first.x) / Math.max(1, sorted.length - 1)) : 1;
    props.onChange([...sorted, { x: Number(x.toFixed(2)), y: last?.y ?? 0 }]);
  };
  const removeKnot = () => {
    if (points.length <= 2) return;
    const sorted = [...points].sort((a, b) => a.x - b.x);
    props.onChange(sorted.slice(0, -1));
  };
  return (
    <div className="points-editor">
      <span className="muted">{points.length} knots — drag the points on the graph above to shape the curve.</span>
      <div className="compact-row">
        <button type="button" onClick={addKnot}>add knot</button>
        <button type="button" disabled={points.length <= 2} onClick={removeKnot}>remove knot</button>
      </div>
    </div>
  );
}
