import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { ExampleInsight } from "./exampleInsights";

// TEMP module (see exampleInsights.ts). Renders one example's "surprising finding" card. Minimal inline-bold
// so the prose can carry emphasis without a markdown dependency.
function renderBold(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/g).map((chunk, i) => (i % 2 === 1 ? <strong key={i}>{chunk}</strong> : chunk));
}

export function ExampleInsightModal(props: { insight: ExampleInsight; onClose: () => void }) {
  return (
    <div className="explanation-overlay" role="dialog" aria-modal="true" aria-label="What's surprising here" onClick={props.onClose}>
      <div className="explanation-modal insight-modal" onClick={(event) => event.stopPropagation()}>
        <div className="explanation-modal-header">
          <strong>💡 What&rsquo;s surprising here</strong>
          <button type="button" aria-label="Close insight" onClick={props.onClose}><X size={16} /></button>
        </div>
        <div className="insight-body">
          <h3 className="insight-title">{props.insight.title}</h3>
          <p className="insight-surprise">{renderBold(props.insight.surprise)}</p>
          {props.insight.body.map((para, i) => (
            <p key={i} className="insight-para">{renderBold(para)}</p>
          ))}
          <p className="insight-temp-note">This is a temporary, per-example insight card — the seed of an example-specific tutorial. Content and shape will be refined.</p>
        </div>
      </div>
    </div>
  );
}
