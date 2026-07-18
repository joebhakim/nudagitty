import type React from "react";
import { useEffect, useRef, useState } from "react";
import { formatInputNumber } from "../shared/formatting";
import { roundToStep } from "../compute/conditioning";
import type { ModuleTone } from "../app/types";

export function PendingChip({ pending, label }: { pending: boolean; label?: string }) {
  if (!pending) return null;
  return (
    <span className="pending-chip">
      <span className="pending-spinner" aria-hidden="true" />
      {label ?? "updating"}
    </span>
  );
}

export function Section({ title, pending, children }: { title: string; pending?: boolean; children: React.ReactNode }) {
  return (
    <section className="panel-section" aria-busy={pending}>
      <div className="panel-section-title">
        <h2>{title}</h2>
        <PendingChip pending={Boolean(pending)} />
      </div>
      {children}
    </section>
  );
}


export function ModuleFrame({
  children,
  className,
  ...headerProps
}: {
  tone: ModuleTone;
  label: string;
  title: string;
  detail: string;
  pending?: boolean;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`module-frame ${headerProps.tone}${className ? ` ${className}` : ""}`}>
      <PaneHeader {...headerProps} />
      <div className="module-pane-body">{children}</div>
    </div>
  );
}

export function PaneHeader({
  tone,
  label,
  title,
  detail,
  pending,
  action
}: {
  tone: ModuleTone;
  label: string;
  title: string;
  detail: string;
  pending?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className={`module-pane-header ${tone}`}>
      <div className="module-pane-heading">
        <span>{label}</span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
      <div className="module-pane-header-actions">
        <PendingChip pending={Boolean(pending)} />
        {action}
      </div>
    </div>
  );
}

export function IconButton({ label, active, pressed, disabled, onClick, children, badge }: { label: string; active?: boolean; pressed?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode; badge?: "warning" | "violated" | null }) {
  return <button type="button" className={active ? "icon-button active" : "icon-button"} title={badge ? `${label} (positivity ${badge === "violated" ? "likely violated" : "looks weak"})` : label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>{children}{badge ? <span className={`icon-button-badge ${badge}`} aria-hidden="true">!</span> : null}<span className="icon-button-label">{label}</span></button>;
}

export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="check-row"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>;
}

export function RoleToggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <label
      className={`role-toggle${checked ? " active" : ""}${disabled ? " disabled" : ""}`}
    >
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

export function RadioGroup({ value, options, onChange }: { value: string; options: Array<[string, string]>; onChange: (value: string) => void }) {
  return <div>{options.map(([id, label]) => <label className="check-row" key={id}><input type="radio" checked={value === id} onChange={() => onChange(id)} /><span>{label}</span></label>)}</div>;
}

export function NumberField({ label, value, min, max, step = 0.1, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (value: number) => void }) {
  return <label className="field"><span>{label}</span><input type="number" value={formatInputNumber(value)} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}

/** A number that reads like a value, not a miniature control panel. Click or tap it to edit. */
export function EditableNumberField({
  label,
  value,
  min,
  max,
  step = 0.1,
  onChange
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** Retained while call sites migrate; editing no longer exposes nudge buttons. */
  nudge?: number;
  onChange: (value: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => formatInputNumber(value));
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) setDraft(formatInputNumber(value));
  }, [open, value]);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const commit = () => {
    const next = Number(draft);
    if (!Number.isFinite(next)) return;
    onChange(clampNumber(roundToStep(next, step), min, max));
    setOpen(false);
  };
  return (
    <div className="editable-number-field" ref={wrap}>
      <span className="editable-number-label">{label}</span>
      <button
        type="button"
        className="editable-number-trigger"
        aria-label={`${label}: ${formatInputNumber(value)}; edit`}
        aria-expanded={open}
        onClick={() => {
          setDraft(formatInputNumber(value));
          setOpen((current) => !current);
        }}
      >{formatInputNumber(value)}</button>
      {open && (
        <div className="editable-number-pop" role="dialog" aria-label={`Edit ${label}`}>
          <input
            aria-label={label}
            type="number"
            autoFocus
            value={draft}
            min={min}
            max={max}
            step={step}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
            }}
          />
          <button type="button" onClick={commit}>Done</button>
        </div>
      )}
    </div>
  );
}

function clampNumber(value: number, min?: number, max?: number): number {
  const lower = min ?? -Infinity;
  const upper = max ?? Infinity;
  return Math.min(upper, Math.max(lower, value));
}

export function List({ values, empty }: { values: string[]; empty: string }) {
  if (values.length === 0) return empty ? <p className="muted">{empty}</p> : null;
  return <ul className="plain-list">{values.map((value) => <li key={value}>{value}</li>)}</ul>;
}

// Small "ⓘ" affordance carrying an explanatory tooltip (native title). Used to surface otherwise-invisible
// mechanism detail (e.g. the two-part gate/intensive math) without a redesign. With `href` it also becomes a
// door: the tooltip is the two-sentence version, the link is the long form (/effects.html).
export function InfoDot({ tip, href, label = "more info" }: { tip: string; href?: string; label?: string }) {
  if (href) return <a className="info-dot" href={href} target="_blank" rel="noreferrer" title={tip} aria-label={label}>ⓘ</a>;
  return <span className="info-dot" role="img" aria-label={label} title={tip}>ⓘ</span>;
}
