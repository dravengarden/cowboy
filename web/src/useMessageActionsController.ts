import { useForkEligible } from "./useTranscriptAuxStore";
import type { TurnForkPoint } from "./turnForkPoints";
import { notify } from "./store";

export function useMessageForkEligible(
  originSessionId: string | undefined,
  forkPoint: TurnForkPoint | undefined,
  supplied?: boolean,
): boolean {
  return useForkEligible(originSessionId, !originSessionId || !forkPoint ? false : supplied);
}

export function notifyMessageCopyIssue(message: string, severity: "info" | "error"): void {
  notify(message, severity);
}
