import { useSyncExternalStore } from "react";
import { rt, subscribe } from "./store/state";
import type { Envelope, SessionMeta } from "./protocol";
import {
  peekSession,
  retrySessionHydration,
  useStoreSelector,
  useSyncStatus,
} from "./store";
import type { TranscriptSource } from "./store/types";

export { peekSession, retrySessionHydration, useSyncStatus };

/** The queued first message of a continuation carries its send operation. */
const BOOTSTRAP_PREFIX = "context-";

export function handoffOperation(cmid: string | undefined): string | undefined {
  return cmid?.startsWith(BOOTSTRAP_PREFIX) ? cmid.slice(BOOTSTRAP_PREFIX.length) : undefined;
}

export function useCallTranscriptSlice(sessionId: string): {
  timeline: Envelope[] | undefined;
  hydrated: boolean;
  connected: boolean;
  session: SessionMeta | undefined;
} {
  const timeline = useStoreSelector((snapshot) => snapshot.timelines.get(sessionId));
  const hydrated = useStoreSelector((snapshot) => snapshot.hydrated.has(sessionId));
  const connected = useStoreSelector((snapshot) => snapshot.connected);
  const session = useStoreSelector((snapshot) =>
    snapshot.sessionsById?.get(sessionId) ?? snapshot.sessions.find((candidate) => candidate.id === sessionId),
  );
  return { timeline, hydrated, connected, session };
}

export function useClearBranchState(sessionId: string): {
  childCount: number;
  isChild: boolean;
} {
  return useStoreSelector(
    (state) => {
      const self = state.sessionsById?.get(sessionId) ?? state.sessions.find((entry) => entry.id === sessionId);
      let children = 0;
      for (const entry of state.sessions) {
        if (entry.forked_from === sessionId || entry.continued_from === sessionId) {
          children += 1;
        }
      }
      return {
        childCount: children,
        isChild: Boolean(self?.forked_from || self?.continued_from),
      };
    },
    (a, b) => a.childCount === b.childCount && a.isChild === b.isChild,
  );
}

export function useSessionFromList(sessionId: string): SessionMeta | undefined {
  return useStoreSelector((state) => state.sessionsById?.get(sessionId) ?? state.sessions.find((entry) => entry.id === sessionId));
}

export function useHandoffStatusSlice(sessionId: string): {
  operation: string | undefined;
  queuedCount: number;
} {
  return useStoreSelector(
    (state) => {
      const continued = state.sessions.some(
        (session) => session.id === sessionId && Boolean(session.continued_from),
      );
      const queue = state.queues.get(sessionId) ?? [];
      let op: string | undefined;
      if (continued) {
        for (const row of queue) {
          const found = row.status === undefined ? handoffOperation(row.cmid) : undefined;
          if (found !== undefined) {
            op = found;
            break;
          }
        }
      }
      return { operation: op, queuedCount: queue.length };
    },
    (a, b) => a.operation === b.operation && a.queuedCount === b.queuedCount,
  );
}

export function usePreparingHandoffOperation(sessionId: string): string | undefined {
  return useStoreSelector((state) => {
    const continued = state.sessions.some(
      (session) => session.id === sessionId && Boolean(session.continued_from),
    );
    if (!continued) return undefined;
    // Only the continuation's own first message can still take the switch back.
    for (const row of state.queues.get(sessionId) ?? []) {
      const found = row.status === undefined ? handoffOperation(row.cmid) : undefined;
      if (found !== undefined) return found;
    }
    return undefined;
  });
}

const noopSubscribe = () => () => {};

export function useForkEligible(originSessionId: string | undefined, supplied?: boolean): boolean {
  const getSnapshot = () => {
    if (supplied !== undefined) return supplied;
    if (!originSessionId) return false;
    const state = rt.presentedState;
    const session = state.sessionsById?.get(originSessionId) ?? state.sessions.find((entry) => entry.id === originSessionId);
    return Boolean(session && !session.system && session.workspace_id);
  };
  return useSyncExternalStore(supplied !== undefined || !originSessionId ? noopSubscribe : subscribe, getSnapshot, getSnapshot);
}

export function useSubagentTranscriptSlice(sessionId: string): {
  parent: SessionMeta | undefined;
  connected: boolean;
} {
  const parent = useStoreSelector((snapshot) =>
    snapshot.sessionsById?.get(sessionId) ?? snapshot.sessions.find((candidate) => candidate.id === sessionId),
  );
  const connected = useStoreSelector((snapshot) => snapshot.connected);
  return { parent, connected };
}

export function useTranscriptSource(sessionId: string): TranscriptSource | undefined {
  return useStoreSelector((snapshot) => snapshot.transcriptSources.get(sessionId));
}

export function selectConversationEmptyMode(
  state: {
    sessions: readonly {
      id: string;
      forked_from?: string | undefined;
      continued_from?: string | undefined;
    }[];
    queues: ReadonlyMap<string, readonly unknown[]>;
  },
  sessionId: string,
  kind: string,
): "lineage" | "committed" | "plain" {
  const entry = state.sessions.find((item) => item.id === sessionId);
  if (
    kind !== "cleared" &&
    (entry?.forked_from !== undefined || entry?.continued_from !== undefined)
  ) {
    return "lineage";
  }
  return kind === "preparing" && (state.queues.get(sessionId)?.length ?? 0) > 0
    ? "committed"
    : "plain";
}

export function useConversationEmptyMode(
  sessionId: string,
  kind: string,
): "lineage" | "committed" | "plain" {
  return useStoreSelector((state) => selectConversationEmptyMode(state, sessionId, kind));
}
