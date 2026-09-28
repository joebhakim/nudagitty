import { fitDistribution } from '@nudagitty/core';
import type { SourceFamily } from '@nudagitty/core';
self.onmessage = (event: MessageEvent<{ rows: number[][]; family: SourceFamily; seed: number }>) => {
  try { self.postMessage({ fit: fitDistribution(event.data.rows, event.data.family, event.data.seed) }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
