import type { PeerWatch } from "./api/peerWatchesApi";

const INITIAL_RETRY_MS = 500;
const MAX_RETRY_MS = 15_000;

/** One snapshot read per sender in flight. An invalidation during that read
 * requires another snapshot, even if the response arrives after the event. */
export function peerWatchReads(
  read: (signal: AbortSignal) => Promise<readonly PeerWatch[]>,
  publish: (watches: readonly PeerWatch[]) => void,
): { invalidate: () => void; dispose: () => void } {
  const controller = new AbortController();
  let pending = false;
  let dirty = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryMs = INITIAL_RETRY_MS;
  const refresh = async (): Promise<void> => {
    pending = true;
    dirty = false;
    try {
      const watches = await read(controller.signal);
      if (controller.signal.aborted) return;
      retryMs = INITIAL_RETRY_MS;
      publish(watches);
    } catch {
      if (controller.signal.aborted) return;
      publish([]);
      retry = setTimeout(() => {
        retry = undefined;
        void refresh();
      }, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    } finally {
      pending = false;
    }
    if (dirty && retry === undefined && !controller.signal.aborted) void refresh();
  };
  return {
    invalidate: () => {
      if (controller.signal.aborted) return;
      dirty = true;
      if (!pending && retry === undefined) void refresh();
    },
    dispose: () => {
      controller.abort();
      clearTimeout(retry);
    },
  };
}
