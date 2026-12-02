import {
  cancelTurn,
  confirmedPending,
  currentTurnPrompt,
  discardQueued,
  hasPendingPriorSends,
  heldDeliveryDetails,
  notify,
  reconcileStagedQueue,
  removeQueued,
  requestSendQueued,
  retryQueued,
  saveHeldDeliveryAsDraft,
  setPaused,
  setQueueEditing,
  useConnected,
  useHeldDeliveries,
  useSessionObligations,
  useStoreSelector,
  wrapUpQueued,
} from "./store";
import type { QueuedMessage } from "./store/types";

export {
  cancelTurn,
  confirmedPending,
  currentTurnPrompt,
  discardQueued,
  hasPendingPriorSends,
  heldDeliveryDetails,
  notify,
  reconcileStagedQueue,
  removeQueued,
  requestSendQueued,
  retryQueued,
  saveHeldDeliveryAsDraft,
  setPaused,
  setQueueEditing,
  useConnected,
  useHeldDeliveries,
  useSessionObligations,
  wrapUpQueued,
};
export type { QueuedMessage };

export function useNextAgentQueueState(sessionId: string): {
  queue: readonly QueuedMessage[] | undefined;
  visibleCount: number;
} {
  const queue = useStoreSelector(() => confirmedPending(sessionId)?.queue);
  const visibleCount = useStoreSelector((state) => state.queues.get(sessionId)?.length ?? 0);
  return { queue, visibleCount };
}

export function useSessionPaused(sessionId: string): boolean {
  return useStoreSelector(
    (state) => state.sessions.find((session) => session.id === sessionId)?.paused ?? false,
  );
}

export function useQueuedDeliveryActionState(
  sessionId: string,
  messageId: string,
): {
  queuedAhead: number;
  queuePaused: boolean;
  queueSteerCapable: boolean;
  queueWrapUpCapable: boolean;
  queueConnected: boolean;
} {
  const queuedAhead = useStoreSelector((snapshot) =>
    Math.max(
      0,
      (snapshot.queues.get(sessionId) ?? []).findIndex((row) => row.id === messageId),
    ),
  );
  const queuePaused = useStoreSelector(
    (snapshot) => snapshot.sessions.find((session) => session.id === sessionId)?.paused ?? false,
  );
  const queueSteerCapable = useStoreSelector(
    (snapshot) =>
      snapshot.sessions.find((candidate) => candidate.id === sessionId)?.supports_current_turn ===
      true,
  );
  const queueWrapUpCapable = useStoreSelector(
    (snapshot) =>
      snapshot.sessions.find((candidate) => candidate.id === sessionId)?.wrap_up_steering === true,
  );
  const queueConnected = useConnected();
  return {
    queuedAhead,
    queuePaused,
    queueSteerCapable,
    queueWrapUpCapable,
    queueConnected,
  };
}
