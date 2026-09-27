import { lookupDataset } from "./registry";

/**
 * A built-in dataset as CSV. Deliberately routed through the SAME text→DataFrame→document path an uploaded
 * file takes, rather than a shortcut: identical type inference, identical node construction, so anything
 * that works here works on the user's own file too. (If we short-circuited it, the built-ins would be a
 * privileged path that silently diverged.)
 */
export function csvFromDataset(name: string): string | null {
  const ds = lookupDataset(name);
  if (!ds) return null;
  const cell = (value: string | number) => {
    const raw = String(value);
    return /[",\r\n]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
  };
  const render = (value: number, column: string) => {
    if (!Number.isFinite(value)) return "";
    const level = ds.levels?.[column]?.[value];
    if (level !== undefined) return cell(level);
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
  };
  return [ds.columns.map(cell).join(","), ...ds.rows.map((row) => row.map((value, index) => render(value, ds.columns[index] ?? "")).join(","))].join("\n");
}
