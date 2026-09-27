import type { CopulaBlock, DgpAuthoringCommand } from "@nudagitty/core";
import { applyDgpCommand } from "@nudagitty/core";
import { useCallback } from "react";
import { useWorkbenchStore } from "../store/workbenchStore";

export function useModelCommands() {
  const authoringDocument = useWorkbenchStore(state => state.document);
  const commitAuthoring = useWorkbenchStore(state => state.commit);

  const commitCommands = useCallback((commands: DgpAuthoringCommand[]) => {
    let next = authoringDocument;
    for (const command of commands) {
      const result = applyDgpCommand(next, command);
      if (!result.ok) {
        window.alert(result.conflict.message);
        return;
      }
      next = result.document;
    }
    if (next !== authoringDocument) commitAuthoring(next);
  }, [authoringDocument, commitAuthoring]);

  const commitCopulaBlock = useCallback((block: CopulaBlock | null) => {
    commitCommands([{ kind: "set_copula_block", block }]);
  }, [commitCommands]);
  return { commitCommands, commitCopulaBlock };
}
