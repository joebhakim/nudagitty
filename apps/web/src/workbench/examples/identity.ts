import type { ModelDocument } from "@nudagitty/core";
import { exampleModelDocument, EXAMPLES } from "@nudagitty/core";

function comparableDocument(document: ModelDocument): string {
  return JSON.stringify({
    graph: document.graph,
    data: document.data,
    dgp: document.dgp,
    scenario: document.scenario,
    referenceDgp: document.referenceDgp,
    ...(document.referenceDgp ? { analysis: document.analysis, causal: document.metadata.causal } : {})
  });
}


const exampleDocumentSignatureCache = new Map<string, string>();


export function documentMatchesExample(document: ModelDocument, id: string | null | undefined): boolean {
  const validId = validExampleId(id);
  if (!validId) return false;
  let exampleSignature = exampleDocumentSignatureCache.get(validId);
  if (!exampleSignature) {
    const example = exampleModelDocument(validId);
    if (!example) return false;
    exampleSignature = comparableDocument(example);
    exampleDocumentSignatureCache.set(validId, exampleSignature);
  }
  return comparableDocument(document) === exampleSignature;
}


// This is used only for the one-time migration of the old document-only autosave. Restricting candidates by
// title avoids constructing the entire (occasionally fitted) example catalog during every startup.
export function inferCanonicalExampleId(document: ModelDocument): string | null {
  for (const example of EXAMPLES) {
    if (example.title !== document.title) continue;
    if (documentMatchesExample(document, example.id)) return example.id;
  }
  return null;
}


export function validExampleId(id: string | null | undefined): string | null {
  if (!id) return null;
  return EXAMPLES.some((example) => example.id === id) ? id : null;
}
