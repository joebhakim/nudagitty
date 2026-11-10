import { legacyExampleFixture } from "../compatibility/fixtures/legacyExamples";
import { describe, expect, it } from "vitest";
import { analyzeQuestionSpace } from "../analysis/graph";
import { exampleModelDocument } from "../examples/documents";

import { resolveDgp } from "../resolution/resolveDgp";
import { runSimulation } from "../simulation/index";
import { csvFromDataset } from "./csv";
import { datasetFingerprint } from "./identity";
import { DATASETS } from "./registry";

describe("SUPPORT RHC observed dataset", () => {
  it("retains the canonical 5,735 x 62 table and source encodings", () => {
    const dataset = DATASETS["support-rhc"];
    expect(dataset).toBeDefined();
    expect(dataset!.rows).toHaveLength(5735);
    expect(dataset!.columns).toHaveLength(62);
    expect(dataset!.covariates).toHaveLength(53);
    expect(dataset!.treatment).toBe("swang1");
    expect(dataset!.outcome).toBe("dth30");
    expect(dataset!.levels?.swang1).toEqual(["No RHC", "RHC"]);
    expect(dataset!.levels?.dth30).toEqual(["No", "Yes"]);
    expect(dataset!.missingCounts).toEqual({ cat2: 4535, dschdte: 1, dthdte: 2013, adld3p: 4296, urin1: 3028 });

    const treatment = dataset!.columns.indexOf("swang1");
    const death30 = dataset!.columns.indexOf("dth30");
    expect(dataset!.rows.filter((row) => row[treatment] === 1)).toHaveLength(2184);
    expect(dataset!.rows.filter((row) => row[treatment] === 0)).toHaveLength(3551);
    expect(dataset!.rows.filter((row) => row[death30] === 1)).toHaveLength(1918);
    expect(datasetFingerprint(dataset!)).toBe("d8a5f3de4c9e84d9");
  });

  it("restores category labels and blanks source missingness in user-facing CSV", () => {
    const csv = csvFromDataset("support-rhc");
    expect(csv).not.toBeNull();
    const [header, firstRow] = csv!.split("\n");
    expect(header?.split(",")).toHaveLength(62);
    expect(firstRow).toContain("COPD");
    expect(firstRow).toContain("No RHC");
    expect(firstRow).not.toContain("NaN");
  });

  it("loads as a three-outcome observed replay with no authored effect", () => {
    const document = legacyExampleFixture("wip-support-rhc");
    if (!document) throw new Error("missing SUPPORT example");
    const questions = analyzeQuestionSpace(document.graph);
    expect(questions.exposures).toEqual(["RHC_24h"]);
    expect(questions.outcomes).toEqual(["Days_alive_30d", "Death_180d", "Death_30d"]);
    expect(questions.pairs).toHaveLength(3);
    expect(document.metadata.sources.map((source) => source.id)).toEqual([
      "connors-1996-support-rhc",
      "hbiostat-support-rhc-data"
    ]);
    const effectEdges = document.graph.edges.filter((edge) => edge.source === "RHC_24h");
    expect(effectEdges).toHaveLength(3);
    expect(effectEdges.every((edge) => document.simulation.edges[edge.id]?.enabled === false)).toBe(true);

    const simulation = runSimulation(document.graph, document.simulation);
    expect(simulation.diagnostics.some((message) => message.startsWith("Simulation disabled"))).toBe(false);
    expect(simulation.nodeStates.RHC_24h?.empirical.samples.length).toBe(1600);

    const current = exampleModelDocument("wip-support-rhc");
    expect(current?.analysis.questionSpace).toEqual({
      exposureCandidates: ["RHC_24h"],
      outcomeCandidates: ["Death_30d", "Days_alive_30d", "Death_180d"]
    });
    expect(current?.graph.nodes.some((node) => node.id === "Row_source")).toBe(false);
    expect(current?.graph.edges.some((edge) => edge.source === "Row_source")).toBe(false);
    const empiricalBlock = Object.values(current?.dgp.empiricalBlocks ?? {})[0];
    expect(empiricalBlock).toMatchObject({ sampling: "joint_rows" });
    expect(empiricalBlock?.members).toHaveLength(12);
    expect(empiricalBlock?.sourceNodeId).toBeUndefined();
    expect(current?.materialization.status).toBe("current");
    if (!current) throw new Error("missing schema-v3 SUPPORT example");
    expect(resolveDgp(current, undefined, current.materialization, { mode: "validate" }).execution.ok).toBe(true);
  });
});
