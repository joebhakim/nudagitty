import type {
  CopulaBlock,
  EdgeKind,
  EdgeMechanism,
  GraphDocumentMetadata,
  GraphKind,
  GraphModel,
  GraphNode,
  InferenceRunArtifact,
  LegacyGraphDocument,
  ModelDocument,
  NodeMechanism,
  NodeRoleFlags,
  Point,
  SimulationSelectionCondition,
  VariableModel
} from "@nudagitty/core";
import {
  datasetRows,
  defaultEdgeMechanism,
  defaultSimulationSpec,
  edgeId,
  GRAPH_DOCUMENT_SCHEMA_VERSION,
  hydrateModelDocument,
  normalizeEdgeMechanism,
  normalizeGraphDocumentMetadata,
  normalizeNodeMechanism,
  normalizeVariableModel,
  reconcileSimulationSpec
} from "@nudagitty/core";
import { documentMatchesExample, inferCanonicalExampleId, validExampleId } from "../../workbench/examples/identity";
import {
  AUTOSAVE_KIND,
  AUTOSAVE_VERSION,
  LoadedWorkbenchState,
  SNAPSHOT_KIND,
  SNAPSHOT_VERSION,
  WorkbenchAutosave,
  WorkbenchSnapshot
} from "./formats";
// v3 = the slimmed payload (pruned all-default objects, 6-sig-fig numbers, copulaBlocks). The DECODER
// still accepts v2 so every link shared before this keeps working.
const COMPACT_SHARE_VERSION = 4;
type CompactNode = {
  i: string;
  l?: string;
  x: number;
  y: number;
  r?: string;
  v?: Partial<VariableModel>;
};
type CompactEdge = {
  s: string;
  t: string;
  k?: EdgeKind;
  c?: Point;
};
type CompactSimulation = {
  d?: number;
  n?: Record<string, Partial<NodeMechanism>>;
  e?: Record<string, Partial<EdgeMechanism>>;
  o?: Record<string, number>;
  q?: Record<string, SimulationSelectionCondition>;
  // Copula blocks were silently DROPPED from every compact link: the type had no key for them, so a shared
  // copula/joint model arrived with its dependence structure quietly gone. (`datasets` is also absent, but
  // deliberately — an imported table cannot fit in a URL; see shareDropsImportedData below.)
  b?: CopulaBlock[];
};
type CompactShareDocument = {
  v: 2 | 3;
  a?: string;
  t?: string;
  k?: GraphKind;
  m?: GraphDocumentMetadata;
  n: CompactNode[];
  e: CompactEdge[];
  s?: CompactSimulation;
};
type CompactShareDocumentV4 = {
  v: 4;
  a?: string;
  document: ModelDocument;
};

export function createWorkbenchSnapshot(
  document: ModelDocument,
  activeExampleId: string | null,
  inferenceArtifacts: InferenceRunArtifact[] = []
): WorkbenchSnapshot {
  const validated = hydrateModelDocument(document);
  if (!validated?.resolution.execution.ok || validated.document.materialization.status !== "current") {
    throw new Error("A new snapshot export requires a current executable materialization.");
  }
  return {
    kind: SNAPSHOT_KIND,
    version: SNAPSHOT_VERSION,
    savedAt: new Date().toISOString(),
    activeExampleId,
    document: validated.document,
    ...(inferenceArtifacts.length > 0 ? { inferenceArtifacts: structuredClone(inferenceArtifacts) } : {})
  };
}

export function parseWorkbenchSnapshotText(text: string): LoadedWorkbenchState | null {
  try {
    return loadWorkbenchStateFromUnknown(JSON.parse(text), "share");
  } catch {
    return null;
  }
}

export async function encodeWorkbenchSnapshot(snapshot: WorkbenchSnapshot): Promise<string> {
  return encodeJsonBase64Url(snapshot);
}

export async function decodeWorkbenchSnapshot(encoded: string): Promise<LoadedWorkbenchState | null> {
  try {
    return loadWorkbenchStateFromUnknown(await decodeJsonBase64Url(encoded), "share");
  } catch {
    return null;
  }
}

export async function encodeCompactShareDocument(document: ModelDocument, activeExampleId: string | null): Promise<string> {
  return encodeJsonBase64Url(compactShareDocument(document, activeExampleId));
}

export async function decodeCompactShareDocument(encoded: string): Promise<LoadedWorkbenchState | null> {
  try {
    return compactShareDocumentToState(await decodeJsonBase64Url(encoded));
  } catch {
    return null;
  }
}

export function normalizeGraphDocument(raw: unknown): ModelDocument | null {
  return hydrateModelDocument(raw)?.document ?? null;
}

export function snapshotFilename(document: ModelDocument): string {
  const base = (document.title || "nudagitty-model")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "nudagitty-model";
  return `${base}.nudagitty.json`;
}

export function loadWorkbenchStateFromUnknown(raw: unknown, source: LoadedWorkbenchState["source"]): LoadedWorkbenchState | null {
  const autosave = raw as Partial<WorkbenchAutosave>;
  if (autosave?.kind === AUTOSAVE_KIND && autosave.version === AUTOSAVE_VERSION) {
    const document = normalizeGraphDocument(autosave.document);
    if (!document) return null;
    const activeExampleId = validExampleId(autosave.originExampleId);
    return {
      document,
      activeExampleId,
      source,
      workspaceModified: !documentMatchesExample(document, activeExampleId)
    };
  }
  const snapshot = raw as Partial<WorkbenchSnapshot> & { version?: number; document?: unknown };
  if (snapshot?.kind === SNAPSHOT_KIND && (snapshot.version === SNAPSHOT_VERSION || snapshot.version === 2 || snapshot.version === 1)) {
    const document = normalizeGraphDocument(snapshot.document);
    if (!document) return null;
    const activeExampleId = validExampleId(snapshot.activeExampleId);
    const inferenceArtifacts = Array.isArray(snapshot.inferenceArtifacts)
      ? snapshot.inferenceArtifacts.filter((artifact): artifact is InferenceRunArtifact => Boolean(
          artifact && artifact.schemaVersion === 1 && typeof artifact.hash === "string" && artifact.run?.schemaVersion === 1
        ))
      : [];
    return {
      document,
      activeExampleId,
      source,
      workspaceModified: !documentMatchesExample(document, activeExampleId),
      ...(inferenceArtifacts.length > 0 ? { inferenceArtifacts } : {})
    };
  }
  const document = normalizeGraphDocument(raw);
  if (!document) return null;
  const activeExampleId = inferCanonicalExampleId(document);
  return { document, activeExampleId, source, workspaceModified: !activeExampleId };
}

function compactShareDocument(document: ModelDocument, activeExampleId: string | null): CompactShareDocumentV4 {
  const resolution = hydrateModelDocument(document);
  if (!resolution?.resolution.execution.ok || resolution.document.materialization.status !== "current") {
    throw new Error("A new share export requires a current executable materialization.");
  }
  const compactDocument = structuredClone(document);
  for (const descriptor of Object.values(compactDocument.data.datasets)) delete descriptor.data;
  return {
    v: COMPACT_SHARE_VERSION,
    ...(validExampleId(activeExampleId) ? { a: validExampleId(activeExampleId)! } : {}),
    document: compactDocument
  };
}

/**
 * True when the document reads from an imported/session dataset. A compact link CANNOT carry the table (a
 * real one — e.g. 2,675 x 10 — blows past MAX_SHARE_URL_LENGTH even compressed), so the recipient would get
 * a model whose `table_lookup` columns resolve to nothing. Callers warn instead of pretending.
 */
export function shareDropsImportedData(document: ModelDocument): boolean {
  return Object.values(document.data.datasets).some((descriptor) => descriptor.storage !== "builtin" && Boolean(descriptor.data));
}

/**
 * Dataset names this document reads from (via an enabled `table_lookup`) that are NOT registered — i.e. the
 * data is gone. This is what a shared imported-data link looks like on the receiving end: previously it just
 * produced silently empty columns; now we can tell the user to re-upload the CSV.
 */
export function missingDatasets(document: ModelDocument): string[] {
  const missing = new Set<string>();
  for (const descriptor of Object.values(document.data.datasets)) {
    if (descriptor.data) continue;
    const locator = descriptor.legacyName ?? descriptor.name;
    if (datasetRows(locator).length === 0) missing.add(descriptor.name);
  }
  return [...missing];
}

function compactShareDocumentToState(raw: unknown): LoadedWorkbenchState | null {
  if (!raw || typeof raw !== "object") return null;
  const current = raw as Partial<CompactShareDocumentV4>;
  if (current.v === 4) {
    const document = normalizeGraphDocument(current.document);
    if (!document) return null;
    const activeExampleId = validExampleId(current.a);
    return { document, activeExampleId, source: "share", workspaceModified: !documentMatchesExample(document, activeExampleId) };
  }
  const compact = raw as Partial<CompactShareDocument>;
  if ((compact.v !== 2 && compact.v !== 3) || !Array.isArray(compact.n) || !Array.isArray(compact.e)) return null;
  const graph = compactGraph(compact);
  if (!graph) return null;
  const baseSimulation = defaultSimulationSpec(graph);
  const simulation = reconcileSimulationSpec(graph, {
    seed: Number.isFinite(compact.s?.d) ? compact.s?.d ?? baseSimulation.seed : baseSimulation.seed,
    nodes: {
      ...baseSimulation.nodes,
      ...Object.fromEntries(Object.entries(compact.s?.n ?? {}).map(([id, mechanism]) => [id, normalizeNodeMechanism({
        ...baseSimulation.nodes[id],
        ...mechanism
      })]))
    },
    edges: {
      ...baseSimulation.edges,
      ...Object.fromEntries(Object.entries(compact.s?.e ?? {}).map(([id, mechanism]) => {
        const kind = normalizeEdgeMechanism(mechanism).kind;
        return [id, normalizeEdgeMechanism({
          ...defaultEdgeMechanism(kind),
          ...mechanism
        })];
      }))
    },
    overrides: compact.s?.o ?? {},
    selections: compact.s?.q ?? {},
    ...(compact.s?.b && compact.s.b.length > 0 ? { copulaBlocks: compact.s.b } : {})
  });
  const legacyDocument: LegacyGraphDocument = {
      schemaVersion: GRAPH_DOCUMENT_SCHEMA_VERSION,
      id: `shared-${crypto.randomUUID()}`,
      title: typeof compact.t === "string" && compact.t.trim() ? compact.t : "Shared Nudagitty model",
      graph,
      simulation,
      metadata: normalizeGraphDocumentMetadata(compact.m),
      updatedAt: new Date().toISOString()
  };
  const document = normalizeGraphDocument(legacyDocument);
  if (!document) return null;
  return {
    document,
    activeExampleId: validExampleId(compact.a),
    source: "share",
    workspaceModified: true
  };
}

function compactGraph(compact: Partial<CompactShareDocument>): GraphModel | null {
  const nodes = compact.n?.map((node) => compactGraphNode(node)).filter((node): node is GraphNode => node !== null) ?? [];
  if (nodes.length !== compact.n?.length || new Set(nodes.map((node) => node.id)).size !== nodes.length) return null;
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = compact.e?.map((edge) => {
    if (!edge || typeof edge !== "object" || typeof edge.s !== "string" || typeof edge.t !== "string") return null;
    if (!nodeIds.has(edge.s) || !nodeIds.has(edge.t)) return null;
    const kind = edge.k ?? "directed";
    return {
      id: edgeId(edge.s, edge.t, kind),
      source: edge.s,
      target: edge.t,
      kind,
      ...(isPoint(edge.c) ? { control: roundPoint(edge.c) } : {})
    };
  }).filter((edge): edge is NonNullable<typeof edge> => edge !== null) ?? [];
  if (edges.length !== compact.e?.length) return null;
  return {
    kind: compact.k ?? "dag",
    nodes,
    edges
  };
}

function compactGraphNode(node: unknown): GraphNode | null {
  if (!node || typeof node !== "object") return null;
  const raw = node as Partial<CompactNode>;
  if (typeof raw.i !== "string" || typeof raw.x !== "number" || typeof raw.y !== "number" || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
  return {
    id: raw.i,
    label: typeof raw.l === "string" ? raw.l : raw.i,
    position: { x: raw.x, y: raw.y },
    roles: expandRoles(raw.r),
    variable: normalizeVariableModel(raw.v)
  };
}

function expandRoles(raw: unknown): NodeRoleFlags {
  const text = typeof raw === "string" ? raw : "";
  return {
    exposure: text.includes("e"),
    outcome: text.includes("o"),
    adjusted: text.includes("a"),
    selected: text.includes("s"),
    latent: text.includes("l"),
    instrument: text.includes("i")
  };
}

// ---------------------------------------------------------------------------------------------------
// Codec. The payload used to be plain JSON -> base64url, which is why one example cost ~9,800 URL chars.
// It is now raw-deflate compressed first (~4.4x). Compression is NATIVE (CompressionStream) — no dependency
// — but it is stream-based, hence async, which is why the whole load path below is async too.
//
// BACK-COMPAT: old links are uncompressed JSON, so their first decoded byte is `{` (0x7b). A deflate stream
// never starts that way, so we sniff it. No new hash key is needed and every `#c=` link ever shared keeps
// working. If a platform lacks CompressionStream we simply emit plain JSON, which stays decodable.
// ---------------------------------------------------------------------------------------------------
const CAN_COMPRESS = typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";
const JSON_OPEN_BRACE = 0x7b;

async function pipeThrough(bytes: Uint8Array, transform: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(encoded: string): Uint8Array {
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function encodeJsonBase64Url(value: unknown): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(value));
  const bytes = CAN_COMPRESS ? await pipeThrough(json, new CompressionStream("deflate-raw")) : json;
  return bytesToBase64Url(bytes);
}

async function decodeJsonBase64Url(encoded: string): Promise<unknown> {
  const bytes = base64UrlToBytes(encoded);
  const json = bytes[0] === JSON_OPEN_BRACE ? bytes : await pipeThrough(bytes, new DecompressionStream("deflate-raw"));
  return JSON.parse(new TextDecoder().decode(json));
}

function isPoint(value: unknown): value is Point {
  return Boolean(value && typeof value === "object" && Number.isFinite((value as Point).x) && Number.isFinite((value as Point).y));
}

function roundPoint(point: Point): Point {
  return { x: roundCoordinate(point.x), y: roundCoordinate(point.y) };
}

function roundCoordinate(value: number): number {
  return Math.round(value); // whole pixels: canvas layout needs no sub-pixel precision in a share link
}
