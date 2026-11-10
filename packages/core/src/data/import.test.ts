import { describe, expect, it } from "vitest";
import {
  addCategoryDummiesV3,
  addPointMassIndicatorV3,
  causalGraphProjection,
  dataFrameFromSimulation,
  documentFromDataFrame,
  documentFromDataFrameV3,
  documentDatasets,
  orphanDataColumns,
  plasmodeSources,
  hydrateModelDocument,
  legacyComputationDocument,
  parseCsvToDataFrame,
  resolveDgp
} from "../index";
import { runResolvedSimulation, runSimulation } from "../simulation/index";

describe("dataImport", () => {
  const csv = "age,sex,city\n30,1,NYC\n40,1,NYC\n50,0,LA\n60,0,LA\n"; // NYC⇔sex1, LA⇔sex0 (perfect joint)

  it("infers column types from a CSV", () => {
    const df = parseCsvToDataFrame(csv);
    expect(df.nRows).toBe(4);
    expect(df.columns.map((c) => c.name)).toEqual(["age", "sex", "city"]);
    expect(df.columns[0]!.type).toBe("continuous");
    expect(df.columns[1]!.type).toBe("binary");
    expect(df.columns[2]!.type).toBe("categorical");
    expect(df.columns[2]!.categories).toEqual(["NYC", "LA"]);
  });

  it("builds a plasmode node-dump that preserves the real joint", () => {
    const df = parseCsvToDataFrame(csv);
    const doc = documentFromDataFrame(df, { datasetName: "test-import-joint" });
    // one node per column + a latent resample source
    expect(doc.graph.nodes.length).toBe(4);
    expect(doc.graph.nodes.filter((n) => n.roles.latent).length).toBe(1);

    const result = runSimulation(doc.graph, doc.simulation);
    const out = dataFrameFromSimulation(doc.graph, result); // latent source excluded
    expect(out.columns.map((c) => c.name).sort()).toEqual(["age", "city", "sex"]);

    const city = out.columns.find((c) => c.name === "city")!; // NYC=0, LA=1
    const sex = out.columns.find((c) => c.name === "sex")!;
    const age = out.columns.find((c) => c.name === "age")!;
    let nyc = 0, la = 0;
    for (let i = 0; i < out.nRows; i += 1) {
      if (Math.round(city.values[i]!) === 0) { nyc += 1; expect(sex.values[i]).toBe(1); expect([30, 40]).toContain(Math.round(age.values[i]!)); }
      else { la += 1; expect(sex.values[i]).toBe(0); expect([50, 60]).toContain(Math.round(age.values[i]!)); }
    }
    expect(nyc).toBeGreaterThan(0); // both regimes appear — the exact real joint, resampled
    expect(la).toBeGreaterThan(0);
  });

  it("builds new imports as current schema-v3 intent and executes the resolved boundary", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame(csv), { datasetName: "test-import-v3" });
    const resolution = resolveDgp(document);
    expect(document.schemaVersion).toBe(5);
    expect(document.materialization.status).toBe("current");
    expect(document.metadata.causal.edgeAssertions).toEqual({});
    expect(causalGraphProjection(document).edges).toEqual([]);
    expect(resolution.execution.ok).toBe(true);
    const result = runResolvedSimulation(resolution.execution, document.scenario);
    expect(result.diagnostics.filter((message) => message.includes("cannot"))).toEqual([]);
    expect(result.nodeStates.age?.empirical.samples.length).toBeGreaterThan(0);
  });

  it("queries attached columns independently of the generated model and legacy lookup edges", () => {
    const frame = parseCsvToDataFrame(csv);
    const document = documentFromDataFrameV3(frame, { datasetName: "query-import" });
    const legacy = documentFromDataFrame(frame, { datasetName: "query-import" });
    expect(documentDatasets(document)).toEqual(documentDatasets(legacy));
    expect(plasmodeSources(document).map(source => source.covariates))
      .toEqual(plasmodeSources(legacy).map(source => source.covariates));

    document.data.attachments = document.data.attachments.filter(attachment => attachment.nodeId !== "city");
    document.graph.edges = [];
    document.dgp.empiricalBlocks = {};
    document.dgp.nodeSources = {};
    // Observation inventory survives switching to an equation/fitted source, or an unresolved model.
    expect(documentDatasets(document)).toEqual([{
      dataset: "query-import", allColumns: ["age", "sex", "city"],
      wiredColumns: ["age", "sex"], orphanColumns: ["city"]
    }]);
    expect(orphanDataColumns(document)).toEqual(["city"]);
  });

  it("distinguishes shared and independent replay without needing an executable model", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame(csv), { datasetName: "query-missing" });
    const block = Object.values(document.dgp.empiricalBlocks)[0]!;
    expect(plasmodeSources(document).map(source => source.covariates.length)).toEqual([3]);
    block.sampling = "independent_rows";
    expect(plasmodeSources(document).map(source => source.covariates.length)).toEqual([1, 1, 1]);
    delete document.data.datasets[block.datasetId]!.data;
    expect(documentDatasets(document)).toEqual([{
      dataset: "query-missing", allColumns: [], wiredColumns: [], orphanColumns: []
    }]);
    expect(plasmodeSources(document).flatMap(source => source.covariates).map(member => member.nodeId))
      .toEqual(["age", "sex", "city"]);
  });

  it("authors point-mass and categorical derivations directly in schema v3", () => {
    const point = documentFromDataFrameV3(parseCsvToDataFrame("x\n0\n0\n2\n3\n"), { datasetName: "derived-point-v3" });
    const withPoint = addPointMassIndicatorV3(point, "x");
    expect(withPoint.data.derivations).toContainEqual(expect.objectContaining({ kind: "point_mass_indicator", nodeId: "x_is_zero" }));
    expect(withPoint.dgp.nodeSources.x_is_zero?.kind).toBe("empirical");
    expect(resolveDgp(withPoint).execution.ok).toBe(true);

    const categories = documentFromDataFrameV3(parseCsvToDataFrame("group\nred\nblue\ngreen\nred\n"), { datasetName: "derived-category-v3" });
    const withDummies = addCategoryDummiesV3(categories, "group");
    expect(withDummies.data.derivations.filter((item) => item.kind === "category_indicator")).toHaveLength(2);
    expect(resolveDgp(withDummies).execution.ok).toBe(true);
  });

  it("replays rows uniformly and jointly, including saved imports made before the response-law fix", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame(
      ["row,value", ...Array.from({ length: 100 }, (_, index) => `${index},${index * 7}`)].join("\n")
    ));
    for (const view of Object.values(document.scenario.nodeViews)) view.sampleSize = 10000;
    const observations = structuredClone(document.data);
    const old = structuredClone(document);
    old.dgp.nodeEquations.Data_rows!.template.response = { kind: "normal", sd: 1 };
    old.dgp.nodeEquations.Data_rows!.template.intercept = 0;
    old.dgp.parameters = old.dgp.parameters.filter(parameter => !("nodeId" in parameter.ref && parameter.ref.nodeId === "Data_rows"));
    old.dgp.parameters.push(
      { ref: { kind: "node_intercept", nodeId: "Data_rows" }, authority: { kind: "authored", value: 0 } },
      { ref: { kind: "node_response", nodeId: "Data_rows", parameter: "sd" }, authority: { kind: "authored", value: 1 } }
    );
    old.materialization = resolveDgp(old).materialization;
    const restored = hydrateModelDocument(old)!;
    expect(restored.resolution.execution.ok).toBe(true);
    expect(hydrateModelDocument(restored.document)!.document).toEqual(restored.document);
    for (const intent of [document, restored.document]) {
      const projected = legacyComputationDocument(intent);
      const native = runResolvedSimulation(resolveDgp(intent).execution, intent.scenario);
      const legacy = runSimulation(projected.graph, projected.simulation);
      for (const result of [native, legacy]) {
        const rows = result.nodeStates.row!.empirical.samples;
        const values = result.nodeStates.value!.empirical.samples;
        expect(new Set(rows).size).toBe(100);
        const bins = Array.from({ length: 10 }, () => 0);
        rows.forEach((row, index) => {
          expect(values[index]).toBe(row * 7);
          bins[Math.floor(row / 10)]! += 1;
        });
        for (const count of bins) expect(count).toBeGreaterThan(800);
        for (const count of bins) expect(count).toBeLessThan(1200);
      }
      expect(intent.data).toEqual(observations);
    }
  });
});
