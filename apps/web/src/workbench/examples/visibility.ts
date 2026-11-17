import { EXAMPLES } from "@nudagitty/core";

// Existing workspaces are WIP until reviewed against the current data / analyst / generator flow.
// Add an id after its end-to-end dogfood review; see ROLLING_TODOS.md.
// With no verified examples, a fresh workspace starts blank. WIP examples remain selectable.
export const VERIFIED_EXAMPLE_IDS: readonly string[] = ["old-faithful-em"];

export function verifiedExamples(): Array<typeof EXAMPLES[number]> {
  return VERIFIED_EXAMPLE_IDS
    .map((id) => EXAMPLES.find((example) => example.id === id))
    .filter((example): example is typeof EXAMPLES[number] => example !== undefined);
}

export function isExampleVerified(id: string | null | undefined): boolean {
  return id != null && VERIFIED_EXAMPLE_IDS.includes(id);
}
