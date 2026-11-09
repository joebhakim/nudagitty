import type { CopulaBlock, DgpAuthoringCommand, ModelFacet } from "@nudagitty/core";
import { applyModelFacetCommand } from "@nudagitty/core";
import { useCallback } from "react";
import { useWorkbenchStore } from "./state/workbenchStore";

export function useModelCommands(facet: ModelFacet = "analyst") {
  const authoringDocument = useWorkbenchStore(state => state.document);
  const commitAuthoring = useWorkbenchStore(state => state.commit);

  const commitCommands = useCallback((commands: DgpAuthoringCommand[]) => {
    let next = authoringDocument;
    for (const command of commands) {
      const result = applyModelFacetCommand(next, facet, command);
      if (!result.ok) {
        window.alert(result.conflict.message);
        return;
      }
      next = result.document;
    }
    if (next !== authoringDocument) commitAuthoring(next);
  }, [authoringDocument, commitAuthoring, facet]);

  const commitCopulaBlock = useCallback((block: CopulaBlock | null) => {
    commitCommands([{ kind: "set_copula_block", block }]);
  }, [commitCommands]);
  return { commitCommands, commitCopulaBlock };
}
