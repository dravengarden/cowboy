import { useCallback, useSyncExternalStore } from "react";
import { type PeerWatch, readPeerWatches } from "./api/peerWatchesApi";
import { useConnected } from "./store";

const EMPTY: readonly PeerWatch[] = [];

interface Subscription {
  watches: readonly PeerWatch[];
  listeners: Set<() => void>;
  dispose: () => void;
}

const active = new Map<string, Subscription>();

function start(sessionId: string): Subscription {
  let request: AbortController | undefined;
  const subscription: Subscription = {
    watches: EMPTY,
    listeners: new Set(),
    dispose: () => {
      window.removeEventListener("cowboy:peer-watches-updated", onUpdate);
      request?.abort();
    },
  };
  const refresh = (): void => {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    void readPeerWatches(sessionId, controller.signal)
      .then((watches) => {
        if (controller.signal.aborted) return;
        subscription.watches = watches;
        for (const listener of subscription.listeners) listener();
      })
      .catch(() => {
        // The next push or reconnect retries the read.
      });
  };
  function onUpdate(event: Event): void {
    if ((event as CustomEvent<{ sessionId: string }>).detail.sessionId === sessionId) refresh();
  }
  window.addEventListener("cowboy:peer-watches-updated", onUpdate);
  refresh();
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
    (listener: () => void) => connected && sessionId ? listen(sessionId, listener) : () => {},
    [connected, sessionId],
  );
  const snapshot = useCallback(
    () => connected ? (active.get(sessionId)?.watches ?? EMPTY) : EMPTY,
    [connected, sessionId],
  );
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}
