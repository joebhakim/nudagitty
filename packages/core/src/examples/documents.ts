import { explicitLegacySources } from "../simulation/rowSources";
import { faithfulEmDocument, FAITHFUL_EM_EXAMPLE } from "./faithfulEm";
import { DOUBLY_ROBUST_EXAMPLE, doublyRobustDocument } from "./doublyRobust";
import type { ModelDocument } from "../model/types";
import exampleDocuments from "./documents.json" with { type: "json" };
import { syntheticCarsDocument, SYNTHETIC_CARS_EXAMPLE } from "./syntheticCars";
import { thermometersDocument, thermometersComparisonDocument, THERMOMETERS_EXAMPLE, THERMOMETERS_COMPARISON_EXAMPLE } from "./twoThermometers";
import { friedmanDocument, FRIEDMAN_EXAMPLE } from "./friedman";

export function exampleModelDocument(id: string): ModelDocument | null {
  if (id === FAITHFUL_EM_EXAMPLE.id) return faithfulEmDocument();
  if (id === DOUBLY_ROBUST_EXAMPLE.id) return doublyRobustDocument();
  if (id === FRIEDMAN_EXAMPLE.id) return friedmanDocument();
  if (id === THERMOMETERS_COMPARISON_EXAMPLE.id) return thermometersComparisonDocument();
  if (id === THERMOMETERS_EXAMPLE.id) return thermometersDocument();
  if (id === SYNTHETIC_CARS_EXAMPLE.id) return syntheticCarsDocument();
  const fixture = (exampleDocuments as unknown as Record<string, ModelDocument>)[id];
  // Examples are current authoring documents, including their already fitted/derived values.
  // Opening an example is a copy operation, never a migration or a new estimation run.
  return fixture ? explicitLegacySources(fixture) : null;
}
