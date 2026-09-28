import type { ModelDocument } from "@nudagitty/core";
import { createModelDocument, exampleModelDocument } from "@nudagitty/core";
import { exampleIdFromPath, SHARE_COMPACT_HASH_KEY, SHARE_DOCUMENT_HASH_KEY, SHARE_EXAMPLE_HASH_KEY } from "../routes";
import { validExampleId } from "../../workbench/examples/identity";
import { verifiedExamples } from "../../workbench/examples/visibility";
import { AUTOSAVE_KIND, AUTOSAVE_VERSION, LoadedWorkbenchState, WorkbenchAutosave } from "./formats";
import {
  decodeCompactShareDocument,
  decodeWorkbenchSnapshot,
  loadWorkbenchStateFromUnknown,
  normalizeGraphDocument
} from "./serialization";

// The old keys contain only a document and therefore lose the example it came from. New autosaves use an
// envelope so a restored workspace can say which example it was based on without pretending it is still
// the pristine catalog entry.
export const STORAGE_KEY = "nudagitty.document.v3";

export const WORKSPACE_STORAGE_KEY = "nudagitty.workspace.v1";

export const LEGACY_STORAGE_KEYS = ["nudagitty.document.v2", "nudagitty.document.v1"];

// Initial document for a new workspace, also used when no examples are available.
export function emptyStateDocument(): ModelDocument {
  return createModelDocument({ kind: "dag", nodes: [], edges: [] }, "Untitled");
}

export function createWorkbenchAutosave(document: ModelDocument, originExampleId: string | null): WorkbenchAutosave {
  return {
    kind: AUTOSAVE_KIND,
    version: AUTOSAVE_VERSION,
    savedAt: new Date().toISOString(),
    originExampleId: validExampleId(originExampleId),
    document
  };
}

export function loadPersistedWorkbenchState(): LoadedWorkbenchState | null {
  const keys = [WORKSPACE_STORAGE_KEY, STORAGE_KEY, ...LEGACY_STORAGE_KEYS];
  for (const key of keys) {
    const stored = window.localStorage.getItem(key);
    if (!stored) continue;
    try {
      const loaded = loadWorkbenchStateFromUnknown(JSON.parse(stored), "local");
      if (loaded) return loaded;
    } catch {
      // A malformed autosave should not prevent the app from opening or trying an older migration source.
    }
    window.localStorage.removeItem(key);
  }
  return null;
}

export async function loadInitialWorkbenchState(): Promise<LoadedWorkbenchState> {
  const hashState = await loadWorkbenchStateFromHash(window.location.hash);
  if (hashState) return hashState;

  const routeExampleId = exampleIdFromPath(window.location.pathname);
  if (routeExampleId) {
    const document = exampleModelDocument(routeExampleId);
    if (document) return {
      document,
      activeExampleId: routeExampleId,
      source: "example",
      workspaceModified: false
    };
  }

  const restored = loadPersistedWorkbenchState();
  if (restored) return restored;

  // First run (or after dropping a hidden example): open on the first verified example if
  // any are exposed, else the empty state.
  const firstVerified = verifiedExamples()[0];
  if (firstVerified) {
    const document = exampleModelDocument(firstVerified.id);
    if (document) return { document, activeExampleId: firstVerified.id, source: "default", workspaceModified: false };
  }
  return { document: emptyStateDocument(), activeExampleId: null, source: "default", workspaceModified: true };
}

async function loadWorkbenchStateFromHash(hash: string): Promise<LoadedWorkbenchState | null> {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const exampleId = validExampleId(params.get(SHARE_EXAMPLE_HASH_KEY));
  if (exampleId) {
    const document = exampleModelDocument(exampleId);
    if (document) return { document, activeExampleId: exampleId, source: "example", workspaceModified: false };
  }
  const encoded = params.get(SHARE_DOCUMENT_HASH_KEY);
  if (encoded) return decodeWorkbenchSnapshot(encoded);
  const compact = params.get(SHARE_COMPACT_HASH_KEY);
  if (compact) return decodeCompactShareDocument(compact);

  const legacyModel = params.get("model");
  if (legacyModel) {
    try {
      const document = normalizeGraphDocument(JSON.parse(decodeURIComponent(atob(legacyModel))));
      if (document) return { document, activeExampleId: null, source: "share", workspaceModified: true };
    } catch {
      return null;
    }
  }
  return null;
}
