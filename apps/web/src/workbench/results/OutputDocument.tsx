import type { ReactNode } from "react";

/** The output UI deliberately has only two modes. Responsive behavior is CSS, not a third mode. */
export type OutputMode = "demo" | "normal";

export type OutputBlockRole =
  | "status"
  | "primary"
  | "evidence"
  | "target"
  | "methods"
  | "diagnostics";

export type OutputBlock = {
  /** Stable semantic identity. Layout and tests should depend on this, not child position. */
  id: string;
  role: OutputBlockRole;
  content: ReactNode;
  modes?: OutputMode[];
};

const OUTPUT_ORDER: Record<OutputMode, OutputBlockRole[]> = {
  demo: ["status", "evidence", "primary", "target", "methods", "diagnostics"],
  normal: ["status", "evidence", "target", "primary", "methods", "diagnostics"]
};

export function outputBlocksForMode(blocks: OutputBlock[], mode: OutputMode): OutputBlock[] {
  const order = OUTPUT_ORDER[mode];
  return blocks
    .map((block, sourceIndex) => ({ block, sourceIndex }))
    .filter(({ block }) => block.content !== null && block.content !== undefined && (block.modes ?? ["demo", "normal"]).includes(mode))
    .sort((left, right) => {
      const roleOrder = order.indexOf(left.block.role) - order.indexOf(right.block.role);
      return roleOrder === 0 ? left.sourceIndex - right.sourceIndex : roleOrder;
    })
    .map(({ block }) => block);
}

export function OutputDocument(props: { mode: OutputMode; blocks: OutputBlock[]; busy?: boolean }) {
  const blocks = outputBlocksForMode(props.blocks, props.mode);
  return (
    <div className={`output-document output-document-${props.mode}`} data-output-mode={props.mode} aria-busy={props.busy}>
      {blocks.map((block) => (
        <div className={`output-block output-block-${block.role}`} data-output-block={block.id} key={block.id}>
          {block.content}
        </div>
      ))}
    </div>
  );
}
