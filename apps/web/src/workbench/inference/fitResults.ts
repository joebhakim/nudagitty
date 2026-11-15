import { bindInferenceRun, compileGraphInference, compileProbabilisticModel, createInferenceRunArtifact, statisticalRelations } from "@nudagitty/core";
import type { InferenceRun, InferencePlan, ModelDocument, ProbabilisticModel } from "@nudagitty/core";
import type { StoredInferenceResult } from "./runStore";

/** Independent marginal/conditional fits keep their own complete-row cohorts. */
export function compileFitSelection(document: ModelDocument, nodeIds: string[], method: InferencePlan["method"]) {
  const observed = new Set(document.data.attachments.map(a => a.nodeId));
  if (method === "mle" && nodeIds.length > 1 && nodeIds.every(id => observed.has(id))) {
    try {
      const parts = nodeIds.map(id => compileGraphInference(document, [id]));
      const parameters = new Set<string>();
      const independent = parts.every(part => !part.model.variables.some(v => v.role === "latent") && part.selection.parameterIds.every(id => {
        if (parameters.has(id)) return false;
        parameters.add(id); return true;
      }));
      if (independent) return parts;
    } catch { /* Shared parameters or latent dependencies require joint compilation. */ }
  }
  return [compileGraphInference(document, nodeIds)];
}

/** Display snapshot only: never used to reconstitute or execute a model. */
export function fitResultModel(document: ModelDocument, model: ProbabilisticModel): ProbabilisticModel {
  const snapshot = structuredClone(model);
  const label = (id: string) => model.variables.find(variable => variable.id === id)?.label ?? id;
  const labels = new Map<string, string>();
  for (const factor of Object.values(document.dgp.statisticalModel?.factors ?? {})) {
    const form = factor.form;
    if (form?.kind !== "linear_response") continue;
    const prefix = `${label(factor.nodeId)} · `;
    const conditional = factor.conditionalOn.length > 0;
    if (form.family === "normal") {
      labels.set(form.interceptParameterId, prefix + (form.locationTransform ? "Log mean intercept" : conditional ? "Intercept" : "Mean"));
      if (form.scaleParameterId) labels.set(form.scaleParameterId, prefix + (form.scaleTransform ? "Log SD" : "") +
        (!factor.omitParents && factor.scaleRelations?.length ? form.scaleTransform ? " intercept" : "SD intercept" : form.scaleTransform ? "" : conditional ? "Residual SD" : "SD"));
    }
  }
  for (const relation of document.dgp.statisticalModel ? statisticalRelations(document.dgp.statisticalModel) : []) {
    relation.coefficientParameterIds.forEach((id, index) => labels.set(id,
      `${label(relation.sourceNodeId)} → ${label(relation.targetNodeId)}${relation.target === "scale_predictor" ? " · scale" : ""}${relation.basis.kind === "indicator" ? ` · ${document.graph.nodes.find(n => n.id === relation.sourceNodeId)?.variable.categories[relation.basis.levels[index]!] ?? relation.basis.levels[index]}` : relation.basis.kind === "quadratic" ? index === 0 ? " · linear" : " · quadratic" : ""}`));
  }
  snapshot.parameters = snapshot.parameters.map(parameter => ({ ...parameter, label: labels.get(parameter.id) ?? parameter.label ?? parameter.id }));
  return snapshot;
}

export function fitMatchesDocument(result: StoredInferenceResult, document: ModelDocument): boolean {
  return result.model?.metadata?.graphDocumentId === document.id ||
    result.response.run.modelId.startsWith(`${document.id}:selection:`) ||
    Boolean(document.scenario.runBindings?.some(binding => binding.runId === result.id));
}

/** Results follow the outcome (or a latent in a joint fit), never an unrelated recent run. */
export function selectedFit(results: StoredInferenceResult[], nodeId?: string, document?: ModelDocument): StoredInferenceResult | undefined {
  const matches = nodeId ? results.filter(result => result.response.run.selection?.nodeIds.includes(nodeId) ||
    result.model?.variables.some(variable => variable.id === nodeId && variable.role === "latent")) : results;
  // Undo can restore an older binding. Its compatible active result takes precedence
  // over a newer run that belonged to the state the user just undid.
  return (document && matches.find(result => fitInUse(document, result.response.run))) || matches[0];
}

export function inspectFit(document: ModelDocument, run: InferenceRun) {
  try {
    if (!run.selection) return { current: false, model: undefined };
    const nodeIds = [...new Set([...run.selection.nodeIds, ...run.selection.factorIds.flatMap(id => {
      const factor = document.dgp.statisticalModel?.factors[id];
      return factor ? [factor.nodeId] : [];
    })])];
    const compilation = compileGraphInference(document, nodeIds);
    const compiled = compileProbabilisticModel(compilation.model, compilation.data);
    const current = run.compatibilitySignature === compilation.compatibilitySignature && run.dataFingerprint === compiled.dataFingerprint;
    return { current, model: current ? fitResultModel(document, compilation.model) : undefined };
  } catch {
    return { current: false, model: undefined };
  }
}

/** Validate against the latest document before changing the active model. */
export function applyFit(document: ModelDocument, result: StoredInferenceResult): ModelDocument {
  const { run } = result.response;
  if (run.status !== "completed" || !run.diagnostics.converged || !Object.values(run.point).flat().every(Number.isFinite)) {
    throw new Error("The fit did not converge to valid parameters. The previous fit is unchanged.");
  }
  if (!run.selection || !run.compatibilitySignature || !fitMatchesDocument(result, document) || !inspectFit(document, run).current) {
    throw new Error("The model or data changed while fitting. Fit again to apply updated parameters.");
  }
  const artifact = result.artifact ?? createInferenceRunArtifact(run, result.response.latentTrajectories);
  const bound = bindInferenceRun(document, run, run.selection, run.compatibilitySignature, artifact.hash);
  if (!bound.ok) throw new Error(bound.conflict ?? "The fit could not be applied.");
  return bound.document;
}

export function fitInUse(document: ModelDocument, run: InferenceRun): boolean {
  const binding = document.scenario.runBindings?.find(candidate => candidate.runId === run.id);
  return Boolean(binding?.factorIds.length && binding.factorIds.every(id => {
    const factor = document.dgp.statisticalModel?.factors[id];
    const source = factor && document.scenario.valueSources?.[factor.nodeId];
    return source?.kind === "fitted_model" && source.factorId === id;
  }));
}

export function fitTitle(run: InferenceRun, model?: ProbabilisticModel): string {
  const label = (id: string) => model?.variables.find(variable => variable.id === id)?.label ?? id;
  const outcomes = (run.selection?.nodeIds ?? []).map(label).join(", ");
  const inputs = model?.variables.filter(variable => variable.role === "input").map(variable => label(variable.id)) ?? [];
  return `${outcomes || "Saved fit"}${inputs.length ? ` given ${inputs.join(", ")}` : ""}`;
}
