import { useCallback, useSyncExternalStore } from "react";
import { readSessionActivity } from "./api/sessionActivity";
import { latestSessionActivity } from "./backgroundDockActivity";
import { networkCondition, lowPriorityPoll } from "./network/bandwidth";
import type { Envelope } from "./protocol";
import { useStoreSelector } from "./store";

const POLL_MS = 20_000;
const REQUEST_TIMEOUT_MS = 6_000;
const previews = new WeakMap<readonly Envelope[], string>();

function localPreview(events: readonly Envelope[]): string {
  const previous = previews.get(events);
  if (previous !== undefined) return previous;
  const preview = latestSessionActivity(events);
  previews.set(events, preview);
  return preview;
}

interface ActivityFeed {
  preview: string | undefined;
  listeners: Set<() => void>;
  stop: () => void;
}

const feeds = new Map<string, ActivityFeed>();

/** One tiny read/poll per visible uncached executor, shared across its
 * watches/panes. No WS subscription, config preparation or history paging. */
function subscribeActivity(id: string, notify: () => void): () => void {
  let feed = feeds.get(id);
  if (!feed) {
    const listeners = new Set<() => void>();
    const lifetime = new AbortController();
    let inFlight = false;
    const created: ActivityFeed = { preview: undefined, listeners, stop: () => lifetime.abort() };
    const refresh = async (): Promise<void> => {
      if (inFlight || lifetime.signal.aborted) return;
      inFlight = true;
      try {
        const next = await readSessionActivity(
          id,
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        );
        if (lifetime.signal.aborted || next === created.preview) return;
        created.preview = next;
        listeners.forEach((listener) => listener());
      } catch {
        // Last observation stays useful during a transient transport failure.
      } finally {
        inFlight = false;
      }
    };
    const stopPoll = lowPriorityPoll(refresh, POLL_MS);
    created.stop = () => {
      stopPoll();
      lifetime.abort();
    };
    feeds.set(id, created);
    feed = created;
    if (document.visibilityState !== "hidden" && networkCondition() !== "offline") void refresh();
  }
  feed.listeners.add(notify);
  return () => {
    feed.listeners.delete(notify);
    if (!feed.listeners.size) {
      feed.stop();
      feeds.delete(id);
    }
  };
}

export function useBackgroundDockActivity(id: string | undefined): string | undefined {
  const local = useStoreSelector((snapshot) => {
    const events = id ? snapshot.timelines.get(id) : undefined;
    return events === undefined ? undefined : localPreview(events);
  });
  const live = useStoreSelector((snapshot) =>
    Boolean(
      id &&
        snapshot.connected &&
        snapshot.hydrated.has(id) &&
        snapshot.transcriptSources.get(id)?.source === "live",
    ),
  );
  const fallbackId = live && local !== undefined ? undefined : id;
  const polled = useSyncExternalStore(
    useCallback(
      (notify) => (fallbackId ? subscribeActivity(fallbackId, notify) : () => {}),
      [fallbackId],
    ),
    () => (fallbackId ? feeds.get(fallbackId)?.preview : undefined),
    () => undefined,
  );
  return polled ?? local;
}

/** Only the immutable identity and chosen configuration decorate native rows.
 * Parent streaming/context updates do not repaint the table through this join. */
export function useBackgroundDockParentFacts(sessionId: string) {
  return useStoreSelector(
    (state) => {
      const session = state.sessionsById.get(sessionId);
      const options = state.configOptions.get(sessionId);
      return {
        provider: session?.provider,
        providerVersion: session?.provider_version,
        providerDigest: session?.provider_generation_digest,
        machine: session?.machine_id,
        model: options?.find((option) => option.id === "model")?.currentValue?.toString(),
        reasoning: options
          ?.find((option) => ["reasoning_effort", "effort", "thought_level"].includes(option.id))
          ?.currentValue?.toString(),
      };
    },
    (a, b) =>
      a.provider === b.provider &&
      a.providerVersion === b.providerVersion &&
      a.providerDigest === b.providerDigest &&
      a.machine === b.machine &&
      a.model === b.model &&
      a.reasoning === b.reasoning,
  );
}
