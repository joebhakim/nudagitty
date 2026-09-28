import { describe, expect, it } from 'vitest';
import { activateDistributionSource, distributionData, documentFromDataFrameV3, fitDistribution, parseCsvToDataFrame } from '@nudagitty/core';
import { fittedMarginals, marginalPlotData } from './fittedMarginals';

describe('observed versus fitted node marginals', () => {
  it('puts observed frequencies and analytic density on the same scale', () => {
    const plot = marginalPlotData({observed:[-1,0,0,1], components:[{weight:1,mean:0,variance:1}]});
    expect(plot.bins.reduce((a,b)=>a+b,0) * plot.binWidth).toBeCloseTo(1, 12);
    expect(plot.curve[80]).toBeCloseTo(1 / Math.sqrt(2*Math.PI), 12);
    const integral = plot.curve.reduce((a,b)=>a+b,0) * (plot.high-plot.low)/160;
    expect(integral).toBeCloseTo(1, 3);
  });
  it('uses mixture weights and each coordinate variance, independent of intervention and filters', () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame('x,y\n1.1,10.2\n2.2,21.3\n3.3,29.4\n4.4,42.5\n5.5,49.6\n6.6,61.7\n7.7,69.8\n8.8,82.9'));
    const datasetId = document.data.attachments[0]!.datasetId;
    const data = distributionData(document,datasetId,['x','y']);
    const fit = fitDistribution(data.rows,'gaussian');
    const active = activateDistributionSource(document,{id:'source',label:'source',datasetId,datasetFingerprint:data.fingerprint,members:data.members,fit});
    const before = fittedMarginals(active);
    expect(before.y!.observed).toEqual(data.rows.map(r=>r[1]));
    expect(before.y!.components[0]!.variance).toBe(fit.components[0]!.covariance[1]![1]);
    active.scenario.overrides.y = 100;
    active.scenario.selections.x = {operator:'at_least',value:5,upper:null,valueRef:null,upperRef:null,sampling:'auto'};
    expect(fittedMarginals(active)).toEqual(before);
    const mixture = marginalPlotData({observed:[],components:[{weight:0.25,mean:-2,variance:1},{weight:0.75,mean:2,variance:1}]});
    expect(mixture.curve[40]).toBeCloseTo((0.25*Math.exp(-0.5)+0.75*Math.exp(-12.5))/Math.sqrt(2*Math.PI),12);
    expect(mixture.bins.every(x=>x===0)).toBe(true);
  });
});
