// Layer 2: one session's "Prefer Sol for delegated work" document. Reads on
// open, on window focus, when the session's model changes and on a low
// priority period; writes compare-and-set on the observed revision.

import { useCallback, useEffect, useRef, useState } from "react";
import { lowPriorityInterval } from "../network/bandwidth";
import { readSessionSolDelegation, writeSessionSolDelegation } from "./solDelegationApi";
import type { SessionSolDelegation } from "./solDelegationModel";

export interface SessionSolDelegationController {
  /** null while loading, and when the session has nothing to show. */
  view: SessionSolDelegation | null;
  saving: boolean;
  error: string | null;
  /** The clock the gate caption was computed against. */
  now: number;
  setEnabled: (enabled: boolean) => void;
}

const REFRESH_MS = 60_000;

export function useSessionSolDelegation(
  sessionId: string,
  /** Changes when eligibility may have changed (the session's model). */
  refreshKey = "",
): SessionSolDelegationController {
  const [view, setView] = useState<SessionSolDelegation | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const reads = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const savingRef = useRef(false);
  const shown = useRef(sessionId);
  useEffect(() => {
    if (shown.current === sessionId) return;
    shown.current = sessionId;
    setView(null);
    setError(null);
  }, [sessionId]);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = (): void => {
      if (savingRef.current) return;
      const read = ++reads.current;
      void readSessionSolDelegation(sessionId, controller.signal)
        .then((next) => {
          if (controller.signal.aborted || read !== reads.current) return;
          setView(next);
          setNow(Date.now());
        })
        .catch(() => {
          // Keep the last observation; the next refresh tries again.
        });
    };
    refresh();
    globalThis.addEventListener("focus", refresh);
    const stop = lowPriorityInterval(refresh, REFRESH_MS);
    return () => {
      controller.abort();
      globalThis.removeEventListener("focus", refresh);
      stop();
    };
  }, [refreshKey, sessionId]);
  const setEnabled = useCallback(
    (enabled: boolean): void => {
      const current = viewRef.current;
      if (!current || savingRef.current) return;
      savingRef.current = true;
      // A read already in flight must not overwrite the write's result.
      reads.current += 1;
      setSaving(true);
      setError(null);
      setView({ ...current, enabled });
      const attempt = async (revision: number, retried: boolean): Promise<void> => {
        const result = await writeSessionSolDelegation(sessionId, revision, enabled);
        if (result.kind === "saved") {
          setView(result.view);
          setNow(Date.now());
          return;
        }
        // Another device or the agent changed it: keep the person's choice
        // once, against the current revision, unless it already holds.
        if (result.enabled === enabled || retried) {
          const latest = await readSessionSolDelegation(sessionId);
          if (latest) setView(latest);
          if (result.enabled !== enabled) setError("Changed elsewhere. Showing the current setting.");
          return;
        }
        await attempt(result.revision, true);
      };
      void attempt(current.revision, false)
        .catch((cause: unknown) => {
          setView(current);
          setError(cause instanceof Error ? cause.message : "Could not save delegation.");
        })
        .finally(() => {
          savingRef.current = false;
          setSaving(false);
        });
    },
    [sessionId],
  );
  return { view, saving, error, now, setEnabled };
}
