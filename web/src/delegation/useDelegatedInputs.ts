// Layer 2: the parent's pending executor inputs from its live watch list.
// usePeerWatches shares one snapshot (and one HTTP read per invalidation) per
// session, so the transcript rows and the composer strip read the same data.

import { useMemo } from "react";
import type { PeerWatch } from "../api/peerWatchesApi";
import { setActiveSessionId } from "../controlPlane";
import { useConnected, useStoreSelector } from "../store";
import { usePeerWatchSnapshot } from "../usePeerWatches";
import { type DelegatedInput, delegatedInputs } from "./delegatedInputsModel";

const NO_TITLES = "[]";

/** Titles of the executors that wait on the owner, for rows without a task id. */
function useExecutorTitles(watches: readonly PeerWatch[]): ReadonlyMap<string, string> {
  const ids = useMemo(
    () =>
      [...new Set(
        watches.filter((watch) => (watch.inputs?.length ?? 0) > 0 && !watch.task_id)
          .map((watch) => watch.target),
      )],
    [watches],
  );
  const encoded = useStoreSelector((snapshot) => {
    if (ids.length === 0) return NO_TITLES;
    return JSON.stringify(ids.flatMap((id) => {
      const title = snapshot.sessions.find((session) => session.id === id)?.title;
      return title ? [[id, title]] : [];
    }));
  });
  return useMemo(() => new Map(JSON.parse(encoded) as [string, string][]), [encoded]);
}

export function useDelegatedInputs(sessionId: string): readonly DelegatedInput[] {
  const { watches, child_inputs } = usePeerWatchSnapshot(sessionId);
  const titles = useExecutorTitles(watches);
  return useMemo(() => delegatedInputs(watches, titles, child_inputs), [watches, titles, child_inputs]);
}

/** Open the executor itself, as the delegated-task line's links do. */
export function openDelegatedTask(child: string): void {
  setActiveSessionId(child);
}

/** Watch-derived presence (`SessionAwaiting`) is live only while connected. */
export function useAwaitingLive(): boolean {
  return useConnected();
}
