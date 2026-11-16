import { describe, expect, it } from 'vitest';
import { csvFromDataset } from "../../data/csv";
import reference from '../../data/faithful-mixture-reference.json';
import explicitRidgeReference from '../../../../../docs/audits/2026-11-16/distribution-reference.json';
import { parseCsvToDataFrame } from '../../data/frame';
import { documentFromDataFrameV3 } from '../../data/import';
import { OLD_FAITHFUL_DATASET } from '../../data/old-faithful';
import { distributionResponsibilities, fitDistribution } from "../../fit/distributions";
import { createNode, defaultEdgeMechanism, defaultNodeMechanism, edgeId } from "../../graph/index";
import { createDistributionSourceProvider } from "../../simulation/distributionSources";
import { runGraphDocumentSimulation } from '../../simulation/index';
import { distributionSampler } from "../../stats/multivariate";
import { applyDgpCommand } from '../commands';
import { hydrateModelDocument } from '../lifecycle';
import { causalGraphProjection } from '../semantics';
import type { DistributionSource } from "./distribution";
import { activateDistributionSource, deactivateDistributionSource, distributionData } from "./distribution";

export function faithfulSource() {
  const document = documentFromDataFrameV3(parseCsvToDataFrame(csvFromDataset('old-faithful')!));
  const datasetId = document.data.attachments[0]!.datasetId;
  const nodeIds = ['eruptions', 'waiting'];
  const data = distributionData(document, datasetId, nodeIds);
  const source: DistributionSource = { id: 'faithful-source', label: 'Old Faithful', datasetId, datasetFingerprint: data.fingerprint, members: data.members, fit: fitDistribution(data.rows, 'gaussian_mixture') };
  return { document, source };
}
const mean = (xs: number[]) => xs.reduce((a,b) => a+b, 0) / xs.length;
const cov = (xs: number[], ys: number[]) => mean(xs.map((x,i) => (x-mean(xs)) * (ys[i]!-mean(ys))));

describe('fitted distribution sources', () => {
  it('uses MLE variance, handles missing rows and rejects degenerate inputs', () => {
    const fitted = fitDistribution([[1], [2], [3], [NaN]], 'normal');
    expect(fitted.components[0]!.mean).toEqual([2]);
    expect(fitted.components[0]!.covariance[0]![0]).toBeCloseTo(2/3);
    expect(fitted.excludedRows).toBe(1);
    expect(() => fitDistribution([[2], [2], [2]], 'normal')).toThrow('constant');
    expect(() => fitDistribution([[1,1], [2,2], [3,3], [4,4]], 'gaussian')).toThrow('singular');
    expect(() => fitDistribution([[1,2]], 'normal')).toThrow('one column');
    expect(() => fitDistribution([[1], [NaN]], 'normal')).toThrow('complete rows');
  });
  it('fits the actual full-covariance Old Faithful mixture and is scale invariant', () => {
    const fit = fitDistribution(OLD_FAITHFUL_DATASET.rows, 'gaussian_mixture', 1, { covarianceRidge: 1e-6 });
    expect(fit.converged).toBe(true);
    expect(fit.components[0]!.weight).toBeCloseTo(0.356, 2);
    expect(fit.components[0]!.mean[0]).toBeCloseTo(2.037, 2);
    expect(fit.components[1]!.mean[0]).toBeCloseTo(4.29, 2);
    expect(fit.components[0]!.mean[1]).toBeCloseTo(54.48, 0);
    expect(fit.components[1]!.mean[1]).toBeCloseTo(79.97, 0);
    expect(fit.logLikelihood).toBeCloseTo(reference.logLikelihood, 3);
    for (let k = 0; k < 2; k++) {
      expect(fit.components[k]!.weight).toBeCloseTo(reference.weights[k]!, 4);
      for (let j = 0; j < 2; j++) {
        expect(fit.components[k]!.mean[j]).toBeCloseTo(reference.means[k]![j]!, 3);
        for (let l = 0; l < 2; l++) expect(fit.components[k]!.covariance[j]![l]).toBeCloseTo(reference.covariances[k]![j]![l]!, 2);
      }
    }
    const scaled = fitDistribution(OLD_FAITHFUL_DATASET.rows.map(r => [r[0]! * 1000, r[1]! / 100]), 'gaussian_mixture', 1, { covarianceRidge: 1e-6 });
    expect(scaled.components[0]!.mean[0]! / 1000).toBeCloseTo(fit.components[0]!.mean[0]!, 6);
    expect(distributionResponsibilities([2, 54], fit)[0]).toBeGreaterThan(0.99);
    const sample = distributionSampler(fit, 11);
    const rows = Array.from({ length: 4000 }, sample);
    const xs=rows.map(r=>r[0]!), ys=rows.map(r=>r[1]!);
    expect(mean(xs)).toBeCloseTo(3.488, 1);
    expect(cov(xs,ys)).toBeGreaterThan(12);
    expect(fit.warnings.join(' ')).toContain('not unconstrained MLE');
  });
  it('defaults ridge to off, reports collapsed starts, and only regularizes explicitly', () => {
    const fit = fitDistribution(OLD_FAITHFUL_DATASET.rows, 'gaussian_mixture');
    expect(fit.covarianceRidge).toBe(0);
    expect(fit.converged).toBe(true);
    const singular = Array.from({ length: 12 }, (_, i) => [i % 2, i % 2]);
    expect(() => fitDistribution(singular, 'gaussian_mixture')).toThrow('no automatic regularization');
    const regularized = fitDistribution(singular, 'gaussian_mixture', 1, { covarianceRidge: .001 });
    expect(regularized.covarianceRidge).toBe(.001);
    expect(regularized.converged).toBe(true);
    expect(regularized.warnings.join(' ')).toContain('ridge 0.001');
    expect(() => fitDistribution(singular, 'gaussian_mixture', 1, { covarianceRidge: -1 })).toThrow('nonnegative');
    expect(() => fitDistribution(singular, 'gaussian', 1, { covarianceRidge: .001 })).toThrow('only supported');
    const smallComponent = fitDistribution([...Array.from({ length: 20 }, (_, i) => [i / 10]), [100], [101]], 'gaussian_mixture');
    expect(smallComponent.converged).toBe(true);
    expect(smallComponent.components[1]!.weight).toBeCloseTo(2 / 22, 8);
    expect(smallComponent.components[1]!.covariance[0]![0]).toBeCloseTo(.25, 8);
  });
  it.each([0, .001])('matches independent sklearn EM with explicit standardized ridge %s', covarianceRidge => {
    const fit = fitDistribution(OLD_FAITHFUL_DATASET.rows, 'gaussian_mixture', 1729, { covarianceRidge });
    const ref = explicitRidgeReference.results[String(covarianceRidge) as '0' | '0.001'];
    expect(fit.logLikelihood).toBeCloseTo(ref.logLikelihood, 4);
    fit.components.forEach((c, k) => {
      expect(c.weight).toBeCloseTo(ref.weights[k]!, 4);
      c.mean.forEach((m, j) => expect(m).toBeCloseTo(ref.means[k]![j]!, 3));
      c.covariance.forEach((row, j) => row.forEach((v, l) => expect(v).toBeCloseTo(ref.covariances[k]![j]![l]!, 2)));
    });
  });
  it('activates atomically, preserves causality, generates jointly and retains intervention precedence', () => {
    const { document, source } = faithfulSource();
    const original = structuredClone(document);
    const active = activateDistributionSource(document, source);
    active.scenario.generatedRows = 2000;
    const simulation = runGraphDocumentSimulation(active);
    expect(simulation.diagnostics.join(' ')).not.toContain('disabled');
    const xs = simulation.nodeStates.eruptions!.empirical.samples, ys = simulation.nodeStates.waiting!.empirical.samples;
    expect(cov(xs, ys)).toBeGreaterThan(12);
    expect(document).toEqual(original);
    expect(causalGraphProjection(active)).toEqual(causalGraphProjection(document));
    const intervened = structuredClone(active); intervened.scenario.overrides.eruptions = 9;
    const overridden = runGraphDocumentSimulation(intervened);
    expect(overridden.nodeStates.eruptions!.empirical.samples.every(x=>x===9)).toBe(true);
    expect(overridden.nodeStates.waiting!.empirical.samples).toEqual(ys);
    const conditioned = structuredClone(active);
    conditioned.scenario.selections.waiting = { operator: 'at_least', value: 80, upper: null, valueRef: null, upperRef: null, sampling: 'auto' };
    const selected = runGraphDocumentSimulation(conditioned);
    expect(selected.nodeStates.waiting!.empirical.samples.every(x => x >= 80)).toBe(true);
    expect(mean(selected.nodeStates.eruptions!.empirical.samples)).toBeGreaterThan(4);
    const replacement = activateDistributionSource(active, { ...source, fit: fitDistribution(OLD_FAITHFUL_DATASET.rows, 'gaussian') });
    expect(replacement.scenario.distributionSources![source.id]!.fit.family).toBe('gaussian');
    expect(active.scenario.distributionSources![source.id]!.fit.family).toBe('gaussian_mixture');
    const restored = deactivateDistributionSource(replacement, source.id);
    expect(restored.scenario.valueSources).toEqual(document.scenario.valueSources ?? {});
    const hydrated = hydrateModelDocument(JSON.parse(JSON.stringify(active)))!;
    expect(hydrated).not.toBeNull();
    expect(runGraphDocumentSimulation(hydrated.document).nodeStates.waiting!.empirical.samples).toEqual(ys);
    const corrupted = structuredClone(active); corrupted.scenario.distributionSources![source.id]!.fit.components[0]!.covariance[0]![0] = -1;
    expect(createDistributionSourceProvider(corrupted).blocked).toBe(true);
    expect(runGraphDocumentSimulation(corrupted).nodeStates).toEqual({});
    const missing = structuredClone(active); delete missing.scenario.distributionSources;
    expect(createDistributionSourceProvider(missing).blocked).toBe(true);
  });
  it('feeds downstream SEM equations and rejects partial replacements and stale data', () => {
    const { document, source } = faithfulSource();
    let active = activateDistributionSource(document, source);
    const downstream = createNode('Y', { x: 600, y: 200 });
    const e = { id: edgeId('waiting','Y','directed'), source: 'waiting', target: 'Y', kind: 'directed' as const };
    const graph = { ...active.graph, nodes: [...active.graph.nodes, downstream], edges: [...active.graph.edges, e] };
    const added = applyDgpCommand(active, {kind:'replace_graph', graph}); if (!added.ok) throw new Error(added.conflict.message); active=added.document;
    const node = defaultNodeMechanism(downstream); node.intercept = 5; node.noise = {kind:'constant',value:0};
    // Default response is deterministic; author the equation and its edge through normal commands.
    const equation = applyDgpCommand(active, {kind:'set_node_equation',nodeId:'Y',template:node,authoredRefs:[{kind:'node_intercept',nodeId:'Y'}]}); if(!equation.ok) throw new Error(equation.conflict.message); active=equation.document;
    const edge = applyDgpCommand(active,{kind:'set_edge_equation',edgeId:e.id,template:{...defaultEdgeMechanism('linear'),coefficient:2},authorCoefficient:true}); if(!edge.ok) throw new Error(edge.conflict.message); active=edge.document;
    const simulation=runGraphDocumentSimulation(active);
    expect(simulation.nodeStates.Y).toBeDefined();
    const w=simulation.nodeStates.waiting!.empirical.samples, y=simulation.nodeStates.Y!.empirical.samples;
    expect(y.every((v,i)=>Math.abs(v-(5+2*w[i]!))<1e-8)).toBe(true);
    const partial={...source,id:'partial',members:source.members.slice(0,1),fit:fitDistribution(OLD_FAITHFUL_DATASET.rows.map(r=>[r[0]!]),'normal')};
    expect(()=>activateDistributionSource(active,partial)).toThrow('every member');
    expect(()=>activateDistributionSource(active,{...source,datasetFingerprint:'changed'})).toThrow('changed');
  });
});
