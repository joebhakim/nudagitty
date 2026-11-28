import { describe, expect, it } from "vitest";
import { exampleModelDocument } from "../examples/documents";
import { parameterRefKey, type EquationFitSpec } from "../model/types";
import { constraintDependencySignature, fitDependencySignature, unitInputParameterRefs } from "./dependencies";
import { resolveDgp } from "./resolveDgp";

const EMPTY = { status: "unresolved" as const, parameters: [], artifacts: [], fits: {}, constraints: {} };

function fixture() {
  const document = exampleModelDocument("lalonde-fit-recover-2part")!;
  const fit = document.dgp.fits.find((candidate): candidate is EquationFitSpec =>
    candidate.kind === "equation" && candidate.nodeId === "Earnings_78")!;
  const constraint = document.dgp.constraints.find((candidate) => candidate.kind === "imposed_effect")!;
  const values = new Map(document.materialization.parameters.map((parameter) =>
    [parameterRefKey(parameter.ref), parameter.value] as const));
  return { document, fit, constraint, values };
}

describe("schema-v3 dependency signatures", () => {
  it("cover fit recipes, selected columns, structural parents, and upstream parameter values", () => {
    const { document, fit, values } = fixture();
    const baseline = fitDependencySignature(document, fit, values);

    const recipe = structuredClone(fit);
    recipe.family = "two_part_log";
    expect(fitDependencySignature(document, recipe, values)).not.toBe(baseline);

    const columns = structuredClone(document);
    const outcomeAttachment = columns.data.attachments.find((item) => item.id === fit.outcome.attachmentId)!;
    columns.data.datasets[outcomeAttachment.datasetId]!.columnFingerprints[outcomeAttachment.column] = "changed-column";
    expect(fitDependencySignature(columns, fit, values)).not.toBe(baseline);

    const parents = structuredClone(document);
    const edgeId = "directed:signature-probe->Earnings_78";
    parents.graph.edges.push({ id: edgeId, source: "signature-probe", target: "Earnings_78", kind: "directed" });
    parents.dgp.edgeRealizations[edgeId] = { kind: "legacy_noop", edgeId, reason: "disabled" };
    expect(fitDependencySignature(parents, fit, values)).not.toBe(baseline);

    const form = structuredClone(document);
    const equationEdge = fit.predictors.flatMap((predictor) => predictor.edgeIds)[0]!;
    const realization = form.dgp.edgeRealizations[equationEdge];
    if (!realization || realization.kind !== "equation") throw new Error("fixture predictor is not an equation");
    realization.template = { ...realization.template, kind: "log_linear", offset: 1 };
    expect(fitDependencySignature(form, fit, values)).not.toBe(baseline);

    const input = unitInputParameterRefs(document, fit.nodeId, fit.outputs)[0]!;
    const changedValues = new Map(values);
    changedValues.set(parameterRefKey(input), (changedValues.get(parameterRefKey(input)) ?? 0) + 0.25);
    expect(fitDependencySignature(document, fit, changedValues)).not.toBe(baseline);
  });

  it("covers constraint specification, selected data, and fitted intensive/gate inputs", () => {
    const { document, constraint, values } = fixture();
    const baseline = constraintDependencySignature(document, constraint, values);

    expect(constraintDependencySignature(document, {
      ...constraint,
      extensiveShare: (constraint.extensiveShare ?? 0) + 0.05
    }, values)).not.toBe(baseline);

    const columns = structuredClone(document);
    const attachment = columns.data.attachments.find((item) => item.datasetId === constraint.datasetId)!;
    columns.data.datasets[attachment.datasetId]!.columnFingerprints[attachment.column] = "changed-column";
    expect(constraintDependencySignature(columns, constraint, values)).not.toBe(baseline);

    const input = unitInputParameterRefs(document, constraint.outcome, constraint.outputs)[0]!;
    const changedValues = new Map(values);
    changedValues.set(parameterRefKey(input), (changedValues.get(parameterRefKey(input)) ?? 0) + 0.25);
    expect(constraintDependencySignature(document, constraint, changedValues)).not.toBe(baseline);
  });

  it("produces the same resolution from warm materialization and a cold recompute", () => {
    const { document } = fixture();
    const warm = resolveDgp(document);
    const cold = resolveDgp(document, undefined, EMPTY, { mode: "recompute" });
    expect(warm.execution.ok).toBe(true);
    expect(cold.execution.ok).toBe(true);

    const changed = structuredClone(document);
    const constraint = changed.dgp.constraints.find((candidate) => candidate.kind === "imposed_effect")!;
    constraint.extensiveShare = Math.max(0, (constraint.extensiveShare ?? 0) - 0.08);
    const stale = resolveDgp(changed);
    expect(stale.execution.ok).toBe(false);
    expect(Object.values(stale.materialization.constraints)).toContainEqual(expect.objectContaining({ status: "stale" }));

    const warmRecompute = resolveDgp(changed, undefined, document.materialization, { mode: "recompute" });
    const coldRecompute = resolveDgp(changed, undefined, EMPTY, { mode: "recompute" });
    expect(warmRecompute.execution).toEqual(coldRecompute.execution);
    expect(warmRecompute.materialization).toEqual(coldRecompute.materialization);
  }, 60000);
});
