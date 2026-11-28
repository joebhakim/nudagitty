import { describe, expect, it } from 'vitest';
import {
  acceptMarginalModel, createMarginalDraft, activateDistributionSource, addEdge, applyDgpCommand, createModelDocument, createNode,
  distributionData, documentFromDataFrameV3, fitDistribution, hydrateModelDocument, nodeDistributionViews,
  normalizeEdgeMechanism, normalizeNodeMechanism, normalizeVariableModel, parseCsvToDataFrame,
  runGraphDocumentSimulation
} from '@nudagitty/core';
import type { DgpAuthoringCommand, ModelDocument } from '@nudagitty/core';
import { modelMoments, nodeDistributionPlot } from './nodeDistributionPlot';

const variable = normalizeVariableModel(undefined);
function command(document: ModelDocument, change: DgpAuthoringCommand) {
  const result = applyDgpCommand(document, change);
  if (!result.ok) throw new Error(result.conflict.message);
  return result.document;
}
function equationFixture() {
  let document = documentFromDataFrameV3(parseCsvToDataFrame('x,y\n1,10\n2,20\n3,30\n,40'));
  document = command(document, {kind:'use_equation',nodeId:'y'});
  document = command(document, {kind:'replace_graph',graph:addEdge(document.graph,'x','y','directed')});
  const edge = document.graph.edges.find(e=>e.source==='x'&&e.target==='y')!;
  document = command(document,{kind:'set_edge_equation',edgeId:edge.id,template:normalizeEdgeMechanism({coefficient:2}),authorCoefficient:true});
  document = command(document,{kind:'set_node_equation',nodeId:'y',template:normalizeNodeMechanism({intercept:1,response:{kind:'normal',sd:1}}),authoredRefs:[{kind:'node_intercept',nodeId:'y'},{kind:'node_response',nodeId:'y',parameter:'sd'}]});
  return document;
}

describe('observed and model distributions', () => {
  it('plots the law PDF and PMF directly, without model replications', () => {
    let document = documentFromDataFrameV3(parseCsvToDataFrame('x\n1\n2\n3'));
    const draft = createMarginalDraft(document, 'x', 'laplace');
    draft.model.parameters.forEach(p => { p.fixed = p.domain.kind === 'positive' ? 1 : 2; });
    document = acceptMarginalModel(document, draft);
    const view = nodeDistributionViews(document).x!;
    const plot = nodeDistributionPlot(view, variable);
    expect(view.model?.samples).toEqual([]);
    expect(modelMoments(view.model)).toEqual({mean:2,sd:Math.sqrt(2)});
    expect(plot.curve[80]).toBeCloseTo(.5,12);
    expect(plot.curve.reduce((a,b)=>a+b,0)*(plot.high-plot.low)/160).toBeCloseTo(1,2);
    const binary = normalizeVariableModel({valueType:'binary'});
    const mass = nodeDistributionPlot({...view, observed:[0,1,1], model:{components:[],samples:[],context:'model',method:'mass',
      density:{distribution:{family:'bernoulli',probability:{kind:'constant',value:.75}},parameters:{},inputs:[{}],range:[0,1],discrete:true}}},binary);
    expect(mass.curve).toEqual([]);
    expect(mass.modelBins).toEqual([.25,.75]);
  });

  it('integrates fitted Normal parents and preserves covariance from shared ancestors', () => {
    let document = documentFromDataFrameV3(parseCsvToDataFrame('x,y,z\n1,10,1\n2,20,2\n3,30,3'));
    const observations = structuredClone(document.data);
    for (const [id, mean, sd] of [['x',2,1],['y',1,3],['z',0,1]] as const) {
      const draft = createMarginalDraft(document,id,'normal');
      draft.model.parameters.forEach(p => { p.fixed = p.label === 'Mean' ? mean : sd; });
      document = acceptMarginalModel(document,draft);
    }
    const connect = (source: string, target: string, beta: number) => {
      document = command(document,{kind:'replace_graph',graph:addEdge(document.graph,source,target,'directed')});
      const edge = document.graph.edges.find(e=>e.source===source&&e.target===target)!;
      document = command(document,{kind:'set_relation_semantics',edgeId:edge.id,statistical:true,causal:false});
      const model = structuredClone(document.dgp.statisticalModel!);
      const relation = Object.values(model.relations!).find(r=>r.sourceNodeId===source&&r.targetNodeId===target)!;
      model.parameters.find(p=>p.id===relation.coefficientParameterIds[0])!.fixed=beta;
      document=command(document,{kind:'set_statistical_model',model});
    };
    connect('x','y',2);
    expect(nodeDistributionViews(document).y!.model!.components).toEqual([{weight:1,mean:5,variance:13}]);
    connect('x','z',3); connect('z','y',4);
    const view = nodeDistributionViews(document).y!;
    expect(view.model!.components).toEqual([{weight:1,mean:29,variance:221}]);
    document.scenario.seed += 500;
    document.scenario.overrides.x=123;
    expect(nodeDistributionViews(document).y).toEqual(view);
    expect(document.data).toEqual(observations);
  });

  it('normalizes recorded bars and analytic densities on one scale, including a model without observations', () => {
    const view = {observed:[-1,0,0,1],observation:'attached',modelUnavailable:'',model:{components:[{weight:1,mean:0,variance:1}],samples:[],context:'marginal',method:'density' as const}};
    const plot = nodeDistributionPlot(view, variable);
    expect(plot.observed.reduce((a,b)=>a+b,0)*plot.binWidth).toBeCloseTo(1,12);
    expect(plot.curve[80]).toBeCloseTo(1/Math.sqrt(2*Math.PI),12);
    expect(plot.curve.reduce((a,b)=>a+b,0)*(plot.high-plot.low)/160).toBeCloseTo(1,3);
    expect(nodeDistributionPlot({...view,observed:[]},variable).observed.every(x=>x===0)).toBe(true);
    expect(modelMoments({...view.model,components:[{weight:.25,mean:0,variance:1},{weight:.75,mean:4,variance:9}]})).toEqual({mean:3,sd:Math.sqrt(10)});
  });

  it('keeps observations when a replay becomes an equation, evaluating only aligned finite parents', () => {
    const document = equationFixture();
    const views = nodeDistributionViews(document);
    expect(views.x!.model).toBeNull();
    expect(views.x!.observed).toEqual([1,2,3]);
    const loaded=hydrateModelDocument(JSON.parse(JSON.stringify(document)))!;
    expect(loaded.resolution.execution.ok).toBe(true);
    expect(nodeDistributionViews(loaded.document).x!.observed).toEqual([1,2,3]);
    expect(views.y!.observed).toEqual([10,20,30,40]);
    expect(views.y!.model!.components.map(c=>c.mean)).toEqual([3,5,7]);
    expect(views.y!.model!.context).toBe('Over 3 recorded input rows');
    const edited = command(document,{kind:'set_parameter',ref:{kind:'node_intercept',nodeId:'y'},value:11});
    expect(nodeDistributionViews(edited).y!.observed).toEqual(views.y!.observed);
    expect(nodeDistributionViews(edited).y!.model!.components.map(c=>c.mean)).toEqual([13,15,17]);
  });

  it('separates the fixed reference from interventions, filtering and resampling', () => {
    const document = equationFixture();
    const before = nodeDistributionViews(document).y!;
    document.scenario.overrides.y = 123;
    document.scenario.seed += 100;
    document.scenario.selections.x = {operator:'at_least',value:2,upper:null,valueRef:null,upperRef:null,sampling:'auto'};
    const simulation = runGraphDocumentSimulation(document);
    expect(nodeDistributionViews(document,simulation).y).toEqual(before);
    const scenario = nodeDistributionViews(document,simulation,'scenario').y!;
    expect(scenario.observed).toEqual(before.observed);
    expect(scenario.model!.samples.length).toBeGreaterThan(0);
    expect(scenario.model!.samples.every(x=>x===123)).toBe(true);
    expect(nodeDistributionViews(document,undefined,'scenario').y!.model).toBeNull();
  });

  it('makes a missing law explicit without losing attached data, and renders latent model-only nodes', () => {
    let document = equationFixture();
    document = command(document,{kind:'unset_parameter',ref:{kind:'node_intercept',nodeId:'y'}});
    expect(nodeDistributionViews(document).y).toMatchObject({observed:[10,20,30,40],model:null});
    const latent = createNode('U',{x:0,y:0});latent.roles.latent=true;
    let root = createModelDocument({kind:'dag',nodes:[latent],edges:[]});
    root=command(root,{kind:'set_node_equation',nodeId:'U',template:normalizeNodeMechanism({intercept:0,response:{kind:'normal',sd:1}})});
    expect(nodeDistributionViews(root).U!.observed).toEqual([]);
    expect(nodeDistributionViews(root).U!.model).not.toBeNull();
    const empty=command(root,{kind:'unset_parameter',ref:{kind:'node_intercept',nodeId:'U'}});
    expect(nodeDistributionViews(empty).U).toMatchObject({observed:[],model:null});
  });

  it('preserves fitted mixture marginals and uses the attachment, not joint complete cases, for observations', () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame('x,y\n1.1,10.2\n2.2,21.3\n3.3,29.4\n4.4,42.5\n5.5,49.6\n6.6,61.7\n7.7,69.8\n8.8,82.9\n,100'));
    const datasetId=document.data.attachments[0]!.datasetId;
    const data=distributionData(document,datasetId,['x','y']);
    const fit=fitDistribution(data.rows,'gaussian');
    const active=activateDistributionSource(document,{id:'source',label:'source',datasetId,datasetFingerprint:data.fingerprint,members:data.members,fit});
    const before=nodeDistributionViews(active);
    expect(before.y!.observed).toEqual(data.rows.map(r=>r[1]));
    expect(before.x!.observed).toHaveLength(8);
    expect(before.y!.observed).toHaveLength(9);
    expect(before.y!.model!.components[0]!.variance).toBe(fit.components[0]!.covariance[1]![1]);
    active.scenario.overrides.y=100;
    expect(nodeDistributionViews(active)).toEqual(before);
  });

  it('keeps point masses and discrete model draws finite and weighted rather than inventing a continuous density', () => {
    const view={observed:[0,0,1],observation:'binary',modelUnavailable:'',model:{components:[],samples:[0,1],weights:[1,3],context:'scenario',method:'draws' as const}};
    const plot=nodeDistributionPlot(view,{...variable,valueType:'binary'});
    expect(plot.observed).toEqual([2/3,1/3]);expect(plot.modelBins).toEqual([.25,.75]);
    expect(modelMoments(view.model)).toEqual({mean:.75,sd:Math.sqrt(.1875)});
    const constant=nodeDistributionPlot({...view,observed:[5,5],model:null},variable);
    expect(constant.high).toBeGreaterThan(constant.low);
    expect(constant.observed.every(Number.isFinite)).toBe(true);
    expect(nodeDistributionPlot({...view,observed:[],model:null},variable).observed.every(x=>x===0)).toBe(true);
  });
});


it('keeps observed values visible even outside an authored binary support', () => {
  const plot = nodeDistributionPlot({ observed: [0, 1, 3], observation: 'Recorded', model: null, modelUnavailable: 'No model' }, normalizeVariableModel({valueType:'binary'}));
  expect(plot.low).toBeLessThan(0);
  expect(plot.high).toBeGreaterThan(3);
  expect(plot.observed).toEqual([1/3,1/3,0,1/3]);
});
