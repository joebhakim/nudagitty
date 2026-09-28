import { activeDistributionSources, validateDistributionSource } from "../model/sources/distribution";
import type { ModelDocument } from "../model/types";
import { distributionSampler } from "../stats/multivariate";
import type { RootValueProvider } from "./evaluator";

export function createDistributionSourceProvider(document: ModelDocument): { provider?: RootValueProvider; diagnostics: string[]; blocked: boolean } {
  const diagnostics: string[] = [], nodeMap = new Map<string, { index: number; row: (index: number) => number[] }>();
  for (const source of activeDistributionSources(document)) {
    try {
      validateDistributionSource(source);
      for (const member of source.members) {
        const policy = document.scenario.valueSources?.[member.nodeId];
        if (!document.graph.nodes.some(n => n.id === member.nodeId) || policy?.kind !== 'distribution_source' || policy.sourceId !== source.id) throw new Error('Joint source membership is incomplete. Restore the full source or deactivate it.');
      }
      // Source-specific row seeds make companion values invariant to overrides and evaluation order.
      let hash = 2166136261;
      for (const c of source.id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
      let lastIndex = -1, lastRow: number[] = [];
      const row = (index: number) => {
        if (index !== lastIndex) { lastIndex = index; lastRow = distributionSampler(source.fit, document.scenario.seed ^ hash ^ Math.imul(index + 1, 0x9e3779b9))(); }
        return lastRow;
      };
      source.members.forEach((member, index) => nodeMap.set(member.nodeId, { index, row }));
    } catch (error) { diagnostics.push(`${source.label}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  for (const [nodeId, source] of Object.entries(document.scenario.valueSources ?? {})) if (source.kind === 'distribution_source' && !nodeMap.has(nodeId)) diagnostics.push(`Distribution source for ${nodeId} is unavailable.`);
  return { diagnostics, blocked: diagnostics.length > 0, provider: nodeMap.size ? ({ nodeId, sampleIndex }) => {
    const member = nodeMap.get(nodeId); return member?.row(sampleIndex)[member.index];
  } : undefined };
}
