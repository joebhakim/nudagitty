import type {
  GraphNode
} from "@nudagitty/core";
import { normalizeVariableModel } from "@nudagitty/core";

/**
 * Canonical display form for a node name: drop the trailing "(unit)" annotation
 * and turn id underscores into spaces, so a name chip reads as the variable
 * itself ("fall height", "Brought to vet") rather than carrying units or ids.
 */
export function displayNodeName(raw: string): string {
  return raw
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/_/g, " ")
    .trim();
}

export function nodeDisplayName(node: GraphNode): string {
  // Normalized name (unit + id parenthetical stripped, underscores → spaces) so
  // headings read like the node-name chips instead of exposing raw ids.
  return displayNodeName(node.label || node.id);
}

export function nodeOutputLabel(node: GraphNode): string {
  return node.label || node.id;
}

export function abbreviateLabel(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, Math.max(0, limit - 3))}...`;
}

export function binaryShortLabel(value: string): string {
  return abbreviateLabel(value.replace(/\s+\([^)]*\)$/u, ""), 18);
}

export function binaryAxisValueLabel(label: string, value: 0 | 1): string {
  return `${binaryShortLabel(label)}=${value}`;
}

export function binaryDisplayValueLabel(node: GraphNode | undefined, fallbackLabel: string, value: 0 | 1): string {
  const unit = node ? normalizeVariableModel(node.variable).unit.trim() : "";
  if (unit && value === 1) return abbreviateLabel(unit, 18);
  if (unit && value === 0) return "none";
  return binaryAxisValueLabel(fallbackLabel, value);
}

export function compactSvgText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

export function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}
