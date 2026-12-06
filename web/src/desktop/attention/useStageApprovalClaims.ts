import { useLayoutEffect, useRef } from "react";
import { claimApprovalDock } from "../../approvalDockStore";

/** While v4 stage presentation owns decisions, the existing shared
 * Composer's legacy overlay must be suppressed even for a foreign Prompt
 * target. This uses the same claim contract as a visible Conversation dock. */
export function useStageApprovalClaims(sessionIds: readonly string[]): void {
  const claims = useRef(new Map<string, () => void>());
  useLayoutEffect(() => {
    const ids = new Set(sessionIds);
    for (const [sessionId, release] of claims.current) {
      if (ids.has(sessionId)) continue;
      release();
      claims.current.delete(sessionId);
    }
    for (const id of ids) {
      if (!claims.current.has(id)) claims.current.set(id, claimApprovalDock(id));
    }
  }, [sessionIds]);
  useLayoutEffect(
    () => () => {
      for (const release of claims.current.values()) release();
      claims.current.clear();
    },
    [],
  );
}
