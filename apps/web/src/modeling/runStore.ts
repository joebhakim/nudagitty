import type { InferenceResponse } from "@nudagitty/core";

export interface StoredInferenceResult {
  id: string;
  modelTitle: string;
  response: InferenceResponse;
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
  if (typeof indexedDB === "undefined") return saveFallback(result);
  try {
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).put(result);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save inference run."));
    });
    database.close();
  } catch {
    saveFallback(result);
  }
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
