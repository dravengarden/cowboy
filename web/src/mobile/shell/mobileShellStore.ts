export { holdStorePresentation } from "../../store";
import { managedChildParent } from "../../managedCalls";
import { canApplyUpdateNow, retrySyncNow, useHeldDeliveries, useStoreSelector, useSyncStatus } from "../../store";
export { canApplyUpdateNow, retrySyncNow, useHeldDeliveries, useSyncStatus };

export function useMobileManagedChildParent(sessionId: string) {
  return useStoreSelector((snapshot) =>
    managedChildParent(snapshot.sessions.find((session) => session.id === sessionId)),
  );
}

export function useMobileSyncSessions() {
  return useStoreSelector((snapshot) => snapshot.sessions);
}
