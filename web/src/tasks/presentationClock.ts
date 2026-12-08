import { useSyncExternalStore } from "react";

type Listener = () => void;

/** Inject timing for deterministic tests; production uses one shared instance. */
export function createPresentationClock<Timer>(timing: {
  now: () => number;
  start: (tick: Listener, period: number) => Timer;
  stop: (timer: Timer) => void;
}) {
  let snapshot = timing.now();
  const listeners = new Set<Listener>();
  let stopInterval: (() => void) | undefined;

  const tick = () => {
    snapshot = timing.now();
    listeners.forEach((listener) => listener());
  };

  function subscribe(listener: Listener): () => void {
    // Each subscription owns its own lifetime, even for identical callbacks.
    const notify = () => listener();
    listeners.add(notify);
    if (listeners.size === 1) {
      snapshot = timing.now();
      const timer = timing.start(tick, 1000);
      stopInterval = () => timing.stop(timer);
    }
    return () => {
      if (listeners.delete(notify) && listeners.size === 0) {
        stopInterval?.();
        stopInterval = undefined;
      }
    };
  }

  const activeStore = { subscribe, getSnapshot: () => snapshot };
  return (active: boolean) => (active ? activeStore : idle);
}

const clock = createPresentationClock({
  now: () => Date.now(),
  start: (tick, period) => globalThis.setInterval(tick, period),
  stop: (timer) => globalThis.clearInterval(timer),
});

// Stable inactive store: no listeners and no changing snapshot.
const idle = { subscribe: (_listener: Listener) => () => {}, getSnapshot: () => 0 };

export function usePresentationClock(active: boolean): number {
  const store = clock(active);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
