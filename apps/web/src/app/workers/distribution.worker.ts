import { fitDistribution } from '@nudagitty/core';
import type { DistributionFitOptions, SourceFamily } from '@nudagitty/core';
self.onmessage = (event: MessageEvent<{ rows: number[][]; family: SourceFamily; seed: number; options?: DistributionFitOptions }>) => {
  try { self.postMessage({ fit: fitDistribution(event.data.rows, event.data.family, event.data.seed, event.data.options) }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
