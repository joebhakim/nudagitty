import { createInferenceRunArtifact } from "@nudagitty/core";
import type { InferenceResponse, InferenceRunArtifact, ProbabilisticModel } from "@nudagitty/core";

export interface StoredInferenceResult {
  id: string;
  modelTitle: string;
  response: InferenceResponse;
  artifact?: InferenceRunArtifact;
  /** Fit-time description, retained when the graph or its data changes. */
  model?: ProbabilisticModel;
  datasetName?: string;
}

const listeners = new Set<() => void>();
export function subscribeInferenceResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const DATABASE = "nudagitty-inference";
const STORE = "runs";
const WORKSPACE_STORE = "workspaces";
const FALLBACK_KEY = "nudagitty.inference.runs.v1";

function fallbackRuns(): StoredInferenceResult[] {
  try {
    return JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? "[]") as StoredInferenceResult[];
  } catch {
    return [];
  }
}

function saveFallback(result: StoredInferenceResult): void {
  const runs = [result, ...fallbackRuns().filter((entry) => entry.id !== result.id)].slice(0, 20);
  try { localStorage.setItem(FALLBACK_KEY, JSON.stringify(runs)); } catch { /* storage is optional */ }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
      if (!request.result.objectStoreNames.contains(WORKSPACE_STORE)) request.result.createObjectStore(WORKSPACE_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open inference storage."));
  });
}

export interface StoredModelingWorkspace {
  id: "active";
  exampleId: string;
  model: import("@nudagitty/core").ProbabilisticModel;
  data: import("@nudagitty/core").ModelData;
  plan: import("@nudagitty/core").InferencePlan;
}

export async function saveModelingWorkspace(workspace: StoredModelingWorkspace): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(WORKSPACE_STORE, "readwrite");
    transaction.objectStore(WORKSPACE_STORE).put(workspace);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save modeling workspace."));
  });
  database.close();
}

export async function loadModelingWorkspace(): Promise<StoredModelingWorkspace | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const database = await openDatabase();
    const workspace = await new Promise<StoredModelingWorkspace | undefined>((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORE, "readonly").objectStore(WORKSPACE_STORE).get("active");
      request.onsuccess = () => resolve(request.result as StoredModelingWorkspace | undefined);
      request.onerror = () => reject(request.error ?? new Error("Could not read modeling workspace."));
    });
    database.close();
    return workspace ?? null;
  } catch {
    return null;
  }
}

export async function saveInferenceResult(result: StoredInferenceResult): Promise<void> {
  const normalized = result.artifact ? result : {
    ...result,
    artifact: createInferenceRunArtifact(result.response.run, result.response.latentTrajectories)
  };
  if (typeof indexedDB === "undefined") {
    saveFallback(normalized);
    listeners.forEach(listener => listener());
    return;
  }
  try {
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).put(normalized);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save inference run."));
    });
    database.close();
  } catch {
    saveFallback(normalized);
  }
  listeners.forEach(listener => listener());
}

export async function saveInferenceArtifact(artifact: InferenceRunArtifact, modelTitle: string): Promise<void> {
  const stored = (await listInferenceResults()).find(result => result.id === artifact.run.id);
  await saveInferenceResult({
    ...stored,
    id: artifact.run.id,
    modelTitle,
    response: { ...stored?.response, run: artifact.run, ...(artifact.latentTrajectories ? { latentTrajectories: artifact.latentTrajectories } : {}) },
    artifact
  });
}

export async function loadInferenceArtifacts(refs: string[]): Promise<Record<string, InferenceRunArtifact>> {
  const wanted = new Set(refs);
  if (wanted.size === 0) return {};
  const runs = await listInferenceResults();
  const artifacts = runs.flatMap((stored) => {
    const artifact = stored.artifact ?? createInferenceRunArtifact(stored.response.run, stored.response.latentTrajectories);
    return wanted.has(artifact.hash) || wanted.has(artifact.run.id) ? [artifact] : [];
  });
  return Object.fromEntries(artifacts.flatMap((artifact) => [[artifact.hash, artifact], [artifact.run.id, artifact]]));
}

export async function listInferenceResults(): Promise<StoredInferenceResult[]> {
  if (typeof indexedDB === "undefined") return fallbackRuns();
  try {
    const database = await openDatabase();
    const runs = await new Promise<StoredInferenceResult[]>((resolve, reject) => {
      const request = database.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result as StoredInferenceResult[]);
      request.onerror = () => reject(request.error ?? new Error("Could not read inference runs."));
    });
    database.close();
    return runs.sort((left, right) => right.response.run.createdAt.localeCompare(left.response.run.createdAt));
  } catch {
    return fallbackRuns();
  }
}
