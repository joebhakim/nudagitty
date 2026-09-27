import type { InferenceRunArtifact, ModelDocument } from "@nudagitty/core";
import { useCallback, useEffect, useState } from "react";
import { trackAnalyticsEvent } from "../analytics";
import { MAX_SHARE_URL_LENGTH } from "../app/constants";
import type { ShareStatus } from "../app/types";
import { compactShareUrlForDocument, downloadText, fullShareUrlForDocument } from "../share/exportDocument";
import { createWorkbenchSnapshot, parseWorkbenchSnapshotText, shareDropsImportedData, snapshotFilename } from "./serialization";

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy failed");
}
export function useProjectFiles(
  authoringDocument: ModelDocument,
  activeExampleId: string | null,
  inferenceArtifacts: Readonly<Record<string, InferenceRunArtifact>>,
  loadSnapshotState: (document: ModelDocument, exampleId: string | null, artifacts?: InferenceRunArtifact[]) => void
) {
  const [compactShareStatus, setCompactShareStatus] = useState<ShareStatus>("idle");

  const [fullShareStatus, setFullShareStatus] = useState<ShareStatus>("idle");

  const openSnapshotFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const text = await file.text();
    const loaded = parseWorkbenchSnapshotText(text);
    if (!loaded) {
      window.alert("This is not a valid Nudagitty snapshot.");
      return;
    }
    loadSnapshotState(loaded.document, loaded.activeExampleId, loaded.inferenceArtifacts);
  }, [loadSnapshotState]);

  const downloadSnapshot = useCallback(() => {
    const uniqueArtifacts = new Map<string, InferenceRunArtifact>();
    for (const binding of authoringDocument.scenario.runBindings ?? []) {
      const artifact = inferenceArtifacts[binding.artifactHash] ?? inferenceArtifacts[binding.runId];
      if (artifact) uniqueArtifacts.set(artifact.hash, artifact);
    }
    const snapshot = createWorkbenchSnapshot(authoringDocument, activeExampleId, [...uniqueArtifacts.values()]);
    downloadText(snapshotFilename(authoringDocument), JSON.stringify(snapshot, null, 2), "application/json");
  }, [activeExampleId, authoringDocument, inferenceArtifacts]);

  const copyCompactShareLink = useCallback(async () => {
    const url = await compactShareUrlForDocument(authoringDocument, activeExampleId);
    trackAnalyticsEvent("share_clicked", { kind: "compact" });
    if (url.length > MAX_SHARE_URL_LENGTH) {
      setCompactShareStatus("too-large");
      return;
    }
    try {
      await copyTextToClipboard(url);
      const shared = new URL(url);
      window.history.replaceState(null, "", `${shared.pathname}${shared.search}${shared.hash}`);
      // A compact link cannot carry an imported table (it would blow the URL cap), so say so rather than
      // handing over a model whose data columns silently resolve to nothing.
      setCompactShareStatus(shareDropsImportedData(authoringDocument) ? "copied-no-data" : "copied");
    } catch {
      setCompactShareStatus("failed");
    }
  }, [activeExampleId, authoringDocument]);

  const copyFullShareLink = useCallback(async () => {
    const url = await fullShareUrlForDocument(authoringDocument, activeExampleId);
    trackAnalyticsEvent("share_clicked", { kind: "full" });
    if (url.length > MAX_SHARE_URL_LENGTH) {
      setFullShareStatus("too-large");
      return;
    }
    try {
      await copyTextToClipboard(url);
      const shared = new URL(url);
      window.history.replaceState(null, "", `${shared.pathname}${shared.search}${shared.hash}`);
      setFullShareStatus("copied");
    } catch {
      setFullShareStatus("failed");
    }
  }, [activeExampleId, authoringDocument]);

  useEffect(() => {
    if (compactShareStatus === "idle") return undefined;
    const timer = window.setTimeout(() => setCompactShareStatus("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [compactShareStatus]);

  useEffect(() => {
    if (fullShareStatus === "idle") return undefined;
    const timer = window.setTimeout(() => setFullShareStatus("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [fullShareStatus]);
  const resetShareStatus = useCallback(() => { setCompactShareStatus("idle"); setFullShareStatus("idle"); }, []);
  return {
    compactShareStatus,
    fullShareStatus,
    resetShareStatus,
    openSnapshotFile,
    downloadSnapshot,
    copyCompactShareLink,
    copyFullShareLink
  };
}
