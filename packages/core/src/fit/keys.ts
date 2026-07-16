/** Canonical pin-key encoding. Keep this vocabulary out of fit/provenance callers. */
export const edgeKey = (id: string): string => `e:${id}`;
export const interceptKey = (id: string): string => `ni:${id}`;
export const noiseKey = (id: string): string => `nn:${id}`;

/** Resolve a pin key to the canvas element it marks (for the change-flash). */
export function pinKeyElement(key: string): { kind: "edge" | "node"; id: string } | null {
  if (key.startsWith("e:")) return { kind: "edge", id: key.slice(2) };
  if (key.startsWith("ni:") || key.startsWith("nn:")) return { kind: "node", id: key.slice(3) };
  return null;
}

/** Pin-key builders so callers never hardcode the serialized format. */
export const pinKeys = {
  edge: edgeKey,
  intercept: interceptKey,
  noise: noiseKey
};
