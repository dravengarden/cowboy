import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

/** Native input still owns a scalar ref. Notify React only on ownership
 * transitions, not on every native scroll sample. */
export function createNativeScrollOwnershipRef() {
  let active = false;
  const listeners = new Set<() => void>();
  return {
    get current() {
      return active;
    },
    set current(value: boolean) {
      if (value === active) return;
      active = value;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type NativeScrollOwnershipRef = ReturnType<typeof createNativeScrollOwnershipRef>;
type ExpansionRequest = { rows: number | null; automatic: boolean };

/** Automatic row expansion can be queued while idle and finish rendering
 * after a new wheel acquires native ownership. Use React's pre-commit
 * external-store consistency check to discard that uncommitted request.
 * With no pending automatic request the snapshot is always false, so
 * ordinary gesture start/settle does not request a render. Explicit row
 * expansion for navigation/scrollbar access is not an idle request. */
export function useDetachedExpansion(owner: NativeScrollOwnershipRef) {
  const [request, setRequest] = useState<ExpansionRequest>({ rows: null, automatic: false });
  const committed = useRef(request);
  const hold = useSyncExternalStore(
    owner.subscribe,
    () => request.automatic && request !== committed.current && owner.current,
    () => false,
  );
  useLayoutEffect(() => {
    if (hold) {
      // The next settle already arms the ordinary idle expansion loop.
      // Do not synchronously replay the discarded batch on ownership change.
      setRequest(committed.current);
    } else {
      committed.current = request;
    }
  }, [request, hold]);
  const setExpandingRows = useCallback((rows: number | null, automatic = false) => {
    setRequest((previous) =>
      previous.rows === rows && previous.automatic === automatic ? previous : { rows, automatic },
    );
  }, []);
  return [(hold ? committed.current : request).rows, setExpandingRows] as const;
}
