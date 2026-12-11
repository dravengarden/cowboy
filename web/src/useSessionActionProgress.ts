import { clientCause, recordActionFailure } from "./clientFailure";
import { discardSignal } from "./discardSignal";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { documentNotice } from "./documents/DocumentNotifications";
import {
  attachSessionActionOwner,
  SessionActionCancelled,
  type SessionActionOwner,
  sessionActionForOwner,
  subscribeSessionAction,
} from "./sessionActionWait";

export type SessionActionPhase = "preparing" | "waiting" | "sending";

export interface SessionActionProgress {
  phase: SessionActionPhase | null;
  dismiss: () => void;
  start: (action: (owner: SessionActionOwner) => void | Promise<void>) => void;
}

/** Keep a confirmation's identity and its focused modal alive throughout an
 *  async action, including preparatory work before the cancellable wait. The
 *  exact owner travels with the command; a different action cannot borrow it. */
export function useSessionActionProgress(
  open: boolean,
  onClose: () => void,
): SessionActionProgress {
  const [owner] = useState<SessionActionOwner>(() => Symbol("session-action-confirmation"));
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const wait = useSyncExternalStore(
    subscribeSessionAction,
    () => sessionActionForOwner(owner),
    () => null,
  );
  useLayoutEffect(() => (open ? attachSessionActionOwner(owner) : undefined), [open, owner]);
  const dismiss = (): void => {
    if (!running.current) {
      onClose();
      return;
    }
    // Sample the current request, not the phase from the last render.
    const current = sessionActionForOwner(owner);
    if (current?.phase === "waiting") current.cancel();
  };
  const start = (action: (owner: SessionActionOwner) => void | Promise<void>): void => {
    if (!open || running.current) return;
    running.current = true;
    setBusy(true);
    void (async () => {
      try {
        await action(owner);
      } catch (error) {
        // Callers with domain-specific feedback (Trash Undo, pinned fallback,
        // clear/delete store notices) handle those outcomes themselves.
        if (!(error instanceof SessionActionCancelled)) {
          recordActionFailure("session", "ack", clientCause(error));
          documentNotice(
            error instanceof Error ? error.message : "The session action failed.",
            "error",
          );
        } else discardSignal("cancelled", error);
        onClose();
      } finally {
        running.current = false;
        setBusy(false);
      }
    })().catch((error) => recordActionFailure("session", "ack", clientCause(error)));
  };
  return { phase: busy ? (wait?.phase ?? "preparing") : null, dismiss, start };
}
