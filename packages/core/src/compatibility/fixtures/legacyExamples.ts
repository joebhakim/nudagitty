import type { LegacyGraphDocument } from "../types";
import fixtures from "./legacyExamples.json" with { type: "json" };

// Test inputs frozen before retiring the old example configurators (baseline b36af7f).
// Keep actual schema-v2 documents independent of today's constructors and migrations.
function restore(value: unknown): unknown {
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (typeof object.$fixture === "string") return object.$fixture === "undefined" ? undefined : Number(object.$fixture);
    for (const key of Object.keys(object)) object[key] = restore(object[key]);
  }
  return value;
}

export function legacyExampleFixture(id: string): LegacyGraphDocument | null {
  const fixture = (fixtures as Record<string, unknown>)[id];
  return fixture ? restore(structuredClone(fixture)) as LegacyGraphDocument : null;
}
