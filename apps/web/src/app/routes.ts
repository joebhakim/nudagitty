import { EXAMPLES } from "@nudagitty/core";
import { validExampleId } from "../workbench/examples/identity";

export const SHARE_DOCUMENT_HASH_KEY = "doc";

export const SHARE_COMPACT_HASH_KEY = "c";

export const SHARE_EXAMPLE_HASH_KEY = "example";


export function exampleRoutePath(id: string): string {
  return `/examples/${encodeURIComponent(examplePublicSlug(id))}`;
}


export function examplePublicSlug(id: string): string {
  return id.startsWith("wip-") ? id.slice(4) : id;
}


export const WORKBENCH_ROUTE_PATH = "/workbench";


export function exampleIdFromPath(pathname: string): string | null {
  const match = /^\/examples\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    const slug = decodeURIComponent(match[1]!);
    return EXAMPLES.find((example) => examplePublicSlug(example.id) === slug)?.id ?? validExampleId(slug);
  } catch {
    return null;
  }
}


export function hasDocumentShareHash(hash: string): boolean {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return Boolean(params.get(SHARE_DOCUMENT_HASH_KEY) || params.get(SHARE_COMPACT_HASH_KEY) || params.get("model"));
}
