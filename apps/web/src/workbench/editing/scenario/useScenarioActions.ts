import type { DgpAuthoringCommand, LegacyGraphDocument, ModelDocument, SimulationSelectionCondition } from "@nudagitty/core";
import { coerceVariableValue, findNode, normalizeVariableModel } from "@nudagitty/core";
import { useCallback } from "react";
import { trackAnalyticsEvent } from "../../../app/telemetry/analytics";
import { useWorkbenchStore } from "../../../app/state/workbenchStore";
import { clampDrawCount } from "./constants";

export function useScenarioActions(authoringDocument: ModelDocument, document: LegacyGraphDocument, commitCommands: (commands: DgpAuthoringCommand[]) => void) {
  const replaceGraph = useWorkbenchStore(state => state.replaceGraph);

  const setOverride = useCallback((nodeId: string, value: number | null) => {
    const overrides = { ...authoringDocument.scenario.overrides };
    if (value === null) delete overrides[nodeId];
    else {
      const variable = normalizeVariableModel(findNode(document.graph, nodeId)?.variable);
      overrides[nodeId] = coerceVariableValue(value, variable);
    }
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides } }]);
  }, [authoringDocument.scenario, commitCommands, document.graph]);

  const resample = useCallback(() => {
    trackAnalyticsEvent("graph_action", { action: "resample" });
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, seed: authoringDocument.scenario.seed + 1 } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const setSeed = useCallback((seed: number) => {
    if (!Number.isFinite(seed) || seed === authoringDocument.scenario.seed) return;
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, seed: Math.max(0, Math.trunc(seed)) } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const clearOverrides = useCallback(() => {
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, overrides: {} } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const clearSelections = useCallback(() => {
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, selections: {} } }]);
  }, [authoringDocument.scenario, commitCommands]);

  const updateEmpiricalDraws = useCallback((sampleSize: number) => {
    const nextSampleSize = clampDrawCount(sampleSize);
    replaceGraph({
      ...document.graph,
      nodes: document.graph.nodes.map((node) => {
          const variable = normalizeVariableModel(node.variable);
          return {
            ...node,
            variable: {
              ...variable,
              simulation: {
                ...variable.simulation,
                sampleSize: nextSampleSize
              }
            }
          };
      })
    });
  }, [document.graph, replaceGraph]);

  const setSelectionCondition = useCallback((nodeId: string, condition: SimulationSelectionCondition | null) => {
    const selections = { ...(document.simulation.selections ?? {}) };
    if (condition === null) delete selections[nodeId];
    else selections[nodeId] = condition;
    commitCommands([{ kind: "update_scenario", scenario: { ...authoringDocument.scenario, selections } }]);
  }, [authoringDocument.scenario, commitCommands, document.simulation.selections]);
  return {
    setOverride,
    resample,
    setSeed,
    clearOverrides,
    clearSelections,
    updateEmpiricalDraws,
    setSelectionCondition
  };
}
