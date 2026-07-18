import type { OutcomeModelSpec } from "@nudagitty/core";
import type { OutcomeModelSpecByAnalysis } from "./outcomeModelState";

export const ANALYSIS_MODEL_STORAGE_KEY = "nudagitty.analysis-models.v1";
export const ANALYSIS_MODEL_HASH_KEY = "analysis";

type PersistedAnalysisModels = {
  kind: "nudagitty.analysis-models";
  version: 1;
  models: OutcomeModelSpecByAnalysis;
};

function validSpec(value: unknown): value is OutcomeModelSpec {
  if (!value || typeof value !== "object") return false;
  const spec = value as Partial<OutcomeModelSpec>;
  return spec.version === 1 && spec.engine === "parametric" && Array.isArray(spec.terms) && Array.isArray(spec.modifiers)
    && typeof spec.exposure?.id === "string" && typeof spec.outcome?.id === "string";
}

function normalizePayload(value: unknown): OutcomeModelSpecByAnalysis {
  if (!value || typeof value !== "object") return {};
  const payload = value as Partial<PersistedAnalysisModels>;
  if (payload.kind !== "nudagitty.analysis-models" || payload.version !== 1 || !payload.models || typeof payload.models !== "object") return {};
  return Object.fromEntries(Object.entries(payload.models).filter((entry): entry is [string, OutcomeModelSpec] => validSpec(entry[1])));
}

function payload(models: OutcomeModelSpecByAnalysis): PersistedAnalysisModels {
  return { kind: "nudagitty.analysis-models", version: 1, models };
}

function encode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decode(value: string): unknown {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0))));
}

export function analysisModelsForDocument(models: OutcomeModelSpecByAnalysis, documentId: string): OutcomeModelSpecByAnalysis {
  return Object.fromEntries(Object.entries(models).filter(([key]) => {
    try { return JSON.parse(key)?.[0] === documentId; } catch { return false; }
  }));
}

export function loadPersistedAnalysisModels(hash = window.location.hash): OutcomeModelSpecByAnalysis {
  try {
    const encoded = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash).get(ANALYSIS_MODEL_HASH_KEY);
    if (encoded) return normalizePayload(decode(encoded));
  } catch { /* fall through to local state */ }
  try { return normalizePayload(JSON.parse(window.localStorage.getItem(ANALYSIS_MODEL_STORAGE_KEY) ?? "null")); }
  catch { return {}; }
}

export function saveAnalysisModels(models: OutcomeModelSpecByAnalysis): void {
  try { window.localStorage.setItem(ANALYSIS_MODEL_STORAGE_KEY, JSON.stringify(payload(models))); }
  catch { /* storage is optional */ }
}

export function attachAnalysisModels(url: string, models: OutcomeModelSpecByAnalysis): string {
  if (Object.keys(models).length === 0) return url;
  const next = new URL(url);
  const params = new URLSearchParams(next.hash.startsWith("#") ? next.hash.slice(1) : next.hash);
  params.set(ANALYSIS_MODEL_HASH_KEY, encode(payload(models)));
  next.hash = params.toString();
  return next.toString();
}

export function analysisModelsFromSnapshot(value: unknown): OutcomeModelSpecByAnalysis {
  if (!value || typeof value !== "object") return {};
  return normalizePayload((value as { analysisModels?: unknown }).analysisModels);
}

export function analysisModelsSnapshot(models: OutcomeModelSpecByAnalysis): PersistedAnalysisModels {
  return payload(models);
}
