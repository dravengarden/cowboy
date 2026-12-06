import { useCallApprovalSessionIds } from "./callApproval";
import { effectiveSessionFolder } from "./sessionFolders";
import { groupSessionChildren } from "./sessions/sessionChildGroups";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { type PeerWatch, type PeerWatchSnapshot, readPeerWatchSnapshot } from "./api/peerWatchesApi";
import { peerWatchReads } from "./peerWatchReads";
import type { SessionAwaiting } from "./protocol";
import { useConnected, useStoreSelector } from "./store";

const EMPTY: readonly PeerWatch[] = [];

const EMPTY_SNAPSHOT: PeerWatchSnapshot = { watches: EMPTY };

interface Subscription {
  snapshot: PeerWatchSnapshot;
  invalidate: () => void;
  listeners: Set<() => void>;
  dispose: () => void;
}

const active = new Map<string, Subscription>();

function start(sessionId: string): Subscription {
  const subscription: Subscription = {
    snapshot: EMPTY_SNAPSHOT,
    invalidate: () => reads.invalidate(),
    listeners: new Set(),
    dispose: () => {
      window.removeEventListener("cowboy:peer-watches-updated", onUpdate);
      reads.dispose();
    },
  };
  let last: PeerWatchSnapshot = EMPTY_SNAPSHOT;
  const reads = peerWatchReads(
    async (signal) => {
      last = await readPeerWatchSnapshot(sessionId, signal);
      return last.watches;
    },
    (watches) => {
      subscription.snapshot = last.watches === watches ? last : EMPTY_SNAPSHOT;
      for (const listener of subscription.listeners) listener();
    },
  );
  function onUpdate(event: Event): void {
    if ((event as CustomEvent<{ sessionId: string }>).detail.sessionId === sessionId)
      reads.invalidate();
  }
  window.addEventListener("cowboy:peer-watches-updated", onUpdate);
  reads.invalidate();
  return subscription;
}

function listen(sessionId: string, listener: () => void): () => void {
  const subscription = active.get(sessionId) ?? start(sessionId);
  active.set(sessionId, subscription);
  subscription.listeners.add(listener);
  return () => {
    subscription.listeners.delete(listener);
    if (subscription.listeners.size === 0) {
      active.delete(sessionId);
      subscription.dispose();
    }
  };
}

export function usePeerWatchSnapshot(sessionId: string): PeerWatchSnapshot {
  const connected = useConnected();
  const subscribe = useCallback(
    (listener: () => void) => (connected && sessionId ? listen(sessionId, listener) : () => {}),
    [connected, sessionId],
  );
  const snapshot = useCallback(
    () => (connected ? (active.get(sessionId)?.snapshot ?? EMPTY_SNAPSHOT) : EMPTY_SNAPSHOT),
    [connected, sessionId],
  );
  const result = useSyncExternalStore(subscribe, snapshot, () => EMPTY_SNAPSHOT);
  const calls = useCallApprovalSessionIds();
  const signature = useStoreSelector((state) => {
    const folders = new Map(state.sessions.map((session) => [
      session.id, effectiveSessionFolder(session, state.sessionFolders),
    ]));
    const { childrenByParent } = groupSessionChildren(state.sessions, folders);
    const callIds = new Set((JSON.parse(calls) as [string, number][]).map(([id]) => id));
    return JSON.stringify((childrenByParent.get(sessionId) ?? []).map((child) => [
      child.id, child.attention, callIds.has(child.id),
    ]));
  });
  useEffect(() => {
    if (connected) active.get(sessionId)?.invalidate();
  }, [connected, sessionId, signature]);
  return result;
}

export function usePeerWatches(sessionId: string): readonly PeerWatch[] {
  return usePeerWatchSnapshot(sessionId).watches;
}

export function useLiveAwaiting(
  awaiting: SessionAwaiting | undefined,
): SessionAwaiting | undefined {
  return useConnected() ? awaiting : undefined;
}
