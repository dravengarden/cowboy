import type { TurnForkPoint } from "./turnForkPoints";
import { notify, useStoreSelector } from "./store";

export function useMessageForkEligible(
  originSessionId: string | undefined,
  forkPoint: TurnForkPoint | undefined,
): boolean {
  return useStoreSelector((state) => {
    if (!originSessionId || !forkPoint) return false;
    const session = state.sessions.find((entry) => entry.id === originSessionId);
    return Boolean(session && !session.system && session.workspace_id);
  });
}

export function notifyMessageCopyIssue(message: string, severity: "info" | "error"): void {
  notify(message, severity);
}
