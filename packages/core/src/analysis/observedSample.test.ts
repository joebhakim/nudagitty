import { describe, expect, it } from "vitest";
import { documentFromDataFrameV3 } from "../data/import";
import { parseCsvToDataFrame } from "../data/frame";
import { createModelDocument } from "../model/document";
import { cohortFromSimulationResult } from "../longitudinal/extract";
import { observedAnalysisSample } from "./observedSample";

describe("observed analysis sample", () => {
  it("keeps missing cells aligned and applies selections to original rows", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame("t,y,z\n0,10,1\n1,,2\n,30,3\n1,40,4"));
    const sample = observedAnalysisSample(document, ["t", "y"])!;
    expect(sample.nodeStates.t!.empirical.samples).toEqual([0, 1, NaN, 1]);
    expect(sample.nodeStates.y!.empirical.samples).toEqual([10, NaN, 30, 40]);
    expect(cohortFromSimulationResult(sample).rows).toEqual([
      { t: 0, y: 10, z: 1 }, { t: 1, z: 2 }, { y: 30, z: 3 }, { t: 1, y: 40, z: 4 }
    ]);
    document.scenario.selections.z = { operator: "at_least", value: 3, upper: null, valueRef: null, upperRef: null, sampling: "auto" };
    expect(observedAnalysisSample(document, ["t", "y"])!.nodeStates.y!.empirical.samples).toEqual([30, 40]);
  });

  it("does not pair separate tables by row number or silently generate missing attached data", () => {
    const document = documentFromDataFrameV3(parseCsvToDataFrame("t,y\n0,10\n1,20"));
    const other = documentFromDataFrameV3(parseCsvToDataFrame("y\n100\n200"), { datasetName: "other" });
    document.data.datasets = { ...document.data.datasets, ...other.data.datasets };
    document.data.attachments = [...document.data.attachments.filter(attachment => attachment.nodeId !== "y"), ...other.data.attachments];
    const sample = observedAnalysisSample(document, ["t", "y"])!;
    expect(sample.nodeStates).toEqual({});
    expect(sample.diagnostics[0]).toContain("not paired");
    delete document.data.datasets[other.data.attachments[0]!.datasetId];
    expect(observedAnalysisSample(document, ["t", "y"])!.nodeStates).toEqual({});
    expect(observedAnalysisSample(createModelDocument(), ["t", "y"])).toBeNull();
  });
});
