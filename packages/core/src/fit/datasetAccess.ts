import type { CovariateDataset } from "../data/dataset";
import { lookupDataset } from "../datasets";
import type { GraphDocument } from "../types";

/** A dataset resolved once at the boundary, with a digest over every value that can affect a fit. */
export interface ResolvedDataset {
  dataset: CovariateDataset;
  fingerprint: string;
}

/** Explicit data dependency for pure fitting and imposed-effect calculations. */
export interface DatasetAccess {
  resolve(name: string | undefined): ResolvedDataset | null;
}

const numberBytes = new DataView(new ArrayBuffer(8));

/**
 * A synchronous, deterministic 64-bit-style content digest (two independently mixed 32-bit lanes).
 *
 * Browser fitting cannot use Node's crypto module, and object identity alone misses in-place edits. This
 * digest visits every schema field, column name, row length, and IEEE-754 cell, so cache invalidation follows
 * the actual data rather than a few sampled cells. It is a cache key only: a hit reuses a patch which is
 * still compared with the current document before anything is skipped.
 */
export function datasetFingerprint(dataset: CovariateDataset): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  const byte = (value: number) => {
    a = Math.imul(a ^ value, 0x01000193) >>> 0;
    b = Math.imul(b ^ value, 0x85ebca6b) >>> 0;
    b = ((b << 13) | (b >>> 19)) >>> 0;
  };
  const integer = (value: number) => {
    byte(value & 0xff);
    byte((value >>> 8) & 0xff);
    byte((value >>> 16) & 0xff);
    byte((value >>> 24) & 0xff);
  };
  const text = (value: string | undefined) => {
    if (value === undefined) { integer(0xffffffff); return; }
    integer(value.length);
    for (let i = 0; i < value.length; i += 1) integer(value.charCodeAt(i));
  };
  const texts = (values: readonly string[]) => {
    integer(values.length);
    for (const value of values) text(value);
  };
  const number = (value: number) => {
    numberBytes.setFloat64(0, value, true);
    for (let i = 0; i < 8; i += 1) byte(numberBytes.getUint8(i));
  };

  text(dataset.name);
  text(dataset.source);
  texts(dataset.columns);
  texts(dataset.covariates);
  text(dataset.treatment);
  text(dataset.outcome);
  if (dataset.potentialOutcomes) texts(dataset.potentialOutcomes);
  else integer(0xffffffff);
  if (dataset.trueAte === undefined) integer(0xffffffff);
  else number(dataset.trueAte);
  text(dataset.experimentalFlag);
  integer(dataset.rows.length);
  for (const row of dataset.rows) {
    integer(row.length);
    for (const value of row) number(value);
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

/**
 * Resolve datasets for one document. Carried datasets always win; the process registry is only a legacy
 * fallback for documents that do not carry their imported data. Results are frozen for the duration of one
 * reconciliation so every fixed-point iteration sees the same rows and fingerprint.
 */
export function documentDatasetAccess(document: GraphDocument): DatasetAccess {
  const cache = new Map<string, ResolvedDataset | null>();
  return {
    resolve(name) {
      if (!name) return null;
      const known = cache.get(name);
      if (known !== undefined || cache.has(name)) return known ?? null;
      const dataset = document.simulation.datasets?.[name] ?? lookupDataset(name);
      const resolved = dataset ? { dataset, fingerprint: datasetFingerprint(dataset) } : null;
      cache.set(name, resolved);
      return resolved;
    }
  };
}
