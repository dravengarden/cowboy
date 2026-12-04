import { useCallback, useSyncExternalStore } from "react";
import { type PeerWatch, readPeerWatches } from "./api/peerWatchesApi";
import { peerWatchReads } from "./peerWatchReads";
import type { SessionAwaiting } from "./protocol";
import { useConnected } from "./store";

const EMPTY: readonly PeerWatch[] = [];

interface Subscription {
  watches: readonly PeerWatch[];
  listeners: Set<() => void>;
  dispose: () => void;
}

const active = new Map<string, Subscription>();

function start(sessionId: string): Subscription {
  const subscription: Subscription = {
    watches: EMPTY,
    listeners: new Set(),
    dispose: () => {
      window.removeEventListener("cowboy:peer-watches-updated", onUpdate);
      reads.dispose();
    },
  };
  const reads = peerWatchReads(
    (signal) => readPeerWatches(sessionId, signal),
    (watches) => {
      subscription.watches = watches;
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

export function usePeerWatches(sessionId: string): readonly PeerWatch[] {
  const connected = useConnected();
  const subscribe = useCallback(
    (listener: () => void) => (connected && sessionId ? listen(sessionId, listener) : () => {}),
    [connected, sessionId],
  );
  const snapshot = useCallback(
    () => (connected ? (active.get(sessionId)?.watches ?? EMPTY) : EMPTY),
    [connected, sessionId],
  );
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

export function useLiveAwaiting(
  awaiting: SessionAwaiting | undefined,
): SessionAwaiting | undefined {
  return useConnected() ? awaiting : undefined;
}
