import { exampleModelDocument, EXAMPLES } from "@nudagitty/core";
import { useCallback, useEffect } from "react";
import { trackAnalyticsEvent } from "./telemetry/analytics";
import {
  createWorkbenchAutosave,
  emptyStateDocument,
  loadPersistedWorkbenchState,
  WORKSPACE_STORAGE_KEY
} from "./persistence/workspace";
import { useWorkbenchStore } from "./state/workbenchStore";
import { exampleIdFromPath, exampleRoutePath, hasDocumentShareHash, SHARE_EXAMPLE_HASH_KEY, WORKBENCH_ROUTE_PATH } from "./routes";
export function useWorkspaceNavigation(onNavigate: () => void) {
  const authoringDocument = useWorkbenchStore(state => state.document);
  const activeExampleId = useWorkbenchStore(state => state.activeExampleId);
  const workspaceModified = useWorkbenchStore(state => state.workspaceModified);
  const workbenchMode = useWorkbenchStore(state => state.workbenchMode);
  const openDocument = useWorkbenchStore(state => state.openDocument);

  useEffect(() => {
    // Catalog examples are immutable destinations, not autosaved workspaces. Keep the last mutable draft
    // while the user browses examples so Back can return to it instead of finding that it was overwritten.
    if (!workspaceModified) return;
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify(createWorkbenchAutosave(authoringDocument, activeExampleId))
    );
  }, [activeExampleId, authoringDocument, workspaceModified]);

  const loadExample = useCallback((id: string, navigation: "push" | "none" = "push") => {
    const document = exampleModelDocument(id);
    if (!document) return;
    const example = EXAMPLES.find((candidate) => candidate.id === id);
    trackAnalyticsEvent("example_loaded", {
      example_id: id,
      domain: example?.domain,
      mode: workbenchMode
    });
    onNavigate();
    openDocument(document, id, false);
    if (navigation === "push") window.history.pushState(null, "", exampleRoutePath(id));
  }, [openDocument, workbenchMode, onNavigate]);

  // Normalize old #example= links and the bare entry URL into the first-class route model. Exact-state
  // share hashes stay intact: they identify a document payload, whereas the pathname identifies a place.
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const legacyExampleId = params.get(SHARE_EXAMPLE_HASH_KEY);
    if (legacyExampleId && activeExampleId === legacyExampleId && !workspaceModified) {
      window.history.replaceState(null, "", exampleRoutePath(legacyExampleId));
      return;
    }
    if (hasDocumentShareHash(window.location.hash)) return;
    const desired = activeExampleId && !workspaceModified
      ? exampleRoutePath(activeExampleId)
      : WORKBENCH_ROUTE_PATH;
    if (window.location.pathname !== desired || window.location.hash) {
      const editingCanonicalExample = workspaceModified && Boolean(exampleIdFromPath(window.location.pathname));
      if (editingCanonicalExample) window.history.pushState(null, "", desired);
      else window.history.replaceState(null, "", desired);
    }
  }, [activeExampleId, workspaceModified]);

  // Path navigation is application navigation: Back/Forward reloads canonical examples, while returning to
  // /workbench restores the last mutable autosave that browsing examples deliberately did not overwrite.
  useEffect(() => {
    const applyLocation = () => {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const id = exampleIdFromPath(window.location.pathname) ?? params.get(SHARE_EXAMPLE_HASH_KEY);
      if (id) {
        if (id !== activeExampleId || workspaceModified) loadExample(id, "none");
        return;
      }
      if (window.location.pathname !== WORKBENCH_ROUTE_PATH && window.location.pathname !== "/") return;
      if (hasDocumentShareHash(window.location.hash)) return;
      const restored = loadPersistedWorkbenchState();
      if (restored) {
        openDocument(restored.document, restored.activeExampleId, restored.workspaceModified, true);
      } else {
        openDocument(emptyStateDocument(), null, true);
      }
    };
    window.addEventListener("popstate", applyLocation);
    window.addEventListener("hashchange", applyLocation);
    return () => {
      window.removeEventListener("popstate", applyLocation);
      window.removeEventListener("hashchange", applyLocation);
    };
  }, [activeExampleId, loadExample, openDocument, workspaceModified]);
  return { loadExample };
}
