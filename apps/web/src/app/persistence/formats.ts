import type { InferenceRunArtifact, ModelDocument } from "@nudagitty/core";

export const SNAPSHOT_KIND = "nudagitty.snapshot";

export const SNAPSHOT_VERSION = 3;

export const AUTOSAVE_KIND = "nudagitty.autosave";

export const AUTOSAVE_VERSION = 1;

export type WorkbenchSnapshot = {
  kind: typeof SNAPSHOT_KIND;
  version: typeof SNAPSHOT_VERSION;
  savedAt: string;
  activeExampleId: string | null;
  document: ModelDocument;
  /** Content-addressed inference runs needed by active fitted scenario bindings. */
  inferenceArtifacts?: InferenceRunArtifact[];
};

export type LoadedWorkbenchState = {
  document: ModelDocument;
  activeExampleId: string | null;
  source: "share" | "example" | "local" | "default";
  workspaceModified: boolean;
  inferenceArtifacts?: InferenceRunArtifact[];
};

export type WorkbenchAutosave = {
  kind: typeof AUTOSAVE_KIND;
  version: typeof AUTOSAVE_VERSION;
  savedAt: string;
  originExampleId: string | null;
  document: ModelDocument;
};

// "copied-no-data": the link was copied, but the document reads from an IMPORTED dataset that a URL cannot
// carry — the recipient will need to re-upload the CSV. Better to say so than to hand over a broken model.
export type ShareStatus = "idle" | "copied" | "copied-no-data" | "too-large" | "failed";
