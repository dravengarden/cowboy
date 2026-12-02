import type { SessionContext } from "../sessionContext";
import {
  activateDraft,
  editDraft,
  editQueued,
  notify,
  queuedToDraft,
  removeQueued,
  useStoreSelector,
} from "../store";
import type { QueuedMessage } from "../store/types";

export function useCanLoadForNextAgent(
  nextAgentContext: SessionContext | undefined,
  onlyQueuedMessage: boolean | undefined,
  isOnlyConfirmed: () => boolean,
): boolean {
  return useStoreSelector(() =>
    Boolean(nextAgentContext && onlyQueuedMessage && isOnlyConfirmed()),
  );
}

export type { QueuedMessage };
export { activateDraft, editDraft, editQueued, notify, queuedToDraft, removeQueued };

export { discardQueued, retryQueued, returnFailedQueued, useConnected } from "../store";
