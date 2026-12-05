import { useCallback, useEffect, useRef, useState } from "react";
import {
  closeSwarm as closeSwarmApi,
  fetchSwarmMessages,
  fetchSwarmStatus,
  killSwarmMember as killSwarmMemberApi,
  postSwarmMessage as postSwarmMessageApi,
  resumeSwarmMember as resumeSwarmMemberApi,
  stopSwarmMember as stopSwarmMemberApi,
  type SwarmMemberRecord,
  type SwarmMemberState,
  type SwarmMessageRecord,
  type SwarmRecord,
  type SwarmSenderKind,
  type SwarmState,
  type SwarmStatusView,
  type SwarmTaskRecord,
  type SwarmTaskStatus,
} from "./api/swarmApi";

export type {
  SwarmMemberRecord,
  SwarmMemberState,
  SwarmMessageRecord,
  SwarmRecord,
  SwarmSenderKind,
  SwarmState,
  SwarmStatusView,
  SwarmTaskRecord,
  SwarmTaskStatus,
};

export interface SwarmRosterCounts {
  active: number;
  waiting: number;
  total: number;
}

export function countSwarmMembers(members: readonly SwarmMemberRecord[]): SwarmRosterCounts {
  let active = 0;
  let waiting = 0;
  for (const m of members) {
    if (m.state === "starting" || m.state === "working") active += 1;
    else if (m.state === "waiting") waiting += 1;
  }
  return { active, waiting, total: members.length };
}

export interface UseSwarmResult {
  status: SwarmStatusView | null;
  messages: SwarmMessageRecord[];
  loading: boolean;
  error: string | null;
  busyKey: string | null;
  refresh: () => void;
  postMessage: (body: string, channel?: string) => Promise<boolean>;
  stopMember: (memberId: string) => Promise<void>;
  resumeMember: (memberId: string) => Promise<void>;
  killMember: (memberId: string) => Promise<void>;
  closeSwarm: () => Promise<void>;
}

const SWARM_UPDATE_DEBOUNCE_MS = 120;

function useSwarmRefreshTriggers(sessionId: string, enabled: boolean, onRefresh: () => void): void {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onRefresh();
      }, SWARM_UPDATE_DEBOUNCE_MS);
    };
    const onUpdate = (ev: Event): void => {
      const detail = (ev as CustomEvent<{ sessionId?: string }>).detail;
      if (detail?.sessionId && detail.sessionId !== sessionId) return;
      scheduleRefresh();
    };
    const onVisibility = (): void => {
      if (typeof document !== "undefined" && !document.hidden) scheduleRefresh();
    };
    window.addEventListener("cowboy:swarm-updated", onUpdate);
    window.addEventListener("online", scheduleRefresh);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      window.removeEventListener("cowboy:swarm-updated", onUpdate);
      window.removeEventListener("online", scheduleRefresh);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled, onRefresh, sessionId]);
}

export function useSwarm(
  sessionId: string,
  enabled: boolean,
  channelFilter?: string,
): UseSwarmResult {
  const [status, setStatus] = useState<SwarmStatusView | null>(null);
  const [messages, setMessages] = useState<SwarmMessageRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback((): void => {
    if (mountedRef.current) setNonce((n) => n + 1);
  }, []);

  useSwarmRefreshTriggers(sessionId, enabled, refresh);

  useEffect(() => {
    if (!enabled || !sessionId) return;
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const nextStatus = await fetchSwarmStatus(sessionId, controller.signal);
        if (cancelled) return;
        setStatus(nextStatus);
        if (nextStatus?.swarm) {
          const msgOpts = channelFilter
            ? { channel: channelFilter, tail: true, limit: 100 }
            : { tail: true, limit: 100 };
          const msgResp = await fetchSwarmMessages(sessionId, msgOpts, controller.signal);
          if (cancelled) return;
          setMessages(msgResp.messages);
        } else {
          setMessages([]);
        }
        setError(null);
      } catch (err: unknown) {
        if (cancelled || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load swarm state.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [channelFilter, enabled, nonce, sessionId]);

  const runAction = useCallback(
    async (key: string, fn: () => Promise<unknown>): Promise<boolean> => {
      setBusyKey(key);
      setError(null);
      try {
        await fn();
        if (mountedRef.current) setNonce((n) => n + 1);
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : "Swarm action failed.");
        }
        return false;
      } finally {
        if (mountedRef.current) setBusyKey(null);
      }
    },
    [],
  );

  const postMessage = useCallback(
    (body: string, channel?: string): Promise<boolean> => {
      const trimmed = body.trim();
      if (!trimmed) return Promise.resolve(false);
      const payload = channel ? { body: trimmed, channel } : { body: trimmed };
      return runAction("post", () => postSwarmMessageApi(sessionId, payload));
    },
    [runAction, sessionId],
  );

  const stopMember = useCallback(
    async (memberId: string): Promise<void> => {
      await runAction(`stop:${memberId}`, () => stopSwarmMemberApi(sessionId, memberId));
    },
    [runAction, sessionId],
  );

  const resumeMember = useCallback(
    async (memberId: string): Promise<void> => {
      await runAction(`resume:${memberId}`, () => resumeSwarmMemberApi(sessionId, memberId));
    },
    [runAction, sessionId],
  );

  const killMember = useCallback(
    async (memberId: string): Promise<void> => {
      await runAction(`kill:${memberId}`, () => killSwarmMemberApi(sessionId, memberId));
    },
    [runAction, sessionId],
  );

  const closeSwarm = useCallback(async (): Promise<void> => {
    await runAction("close", () => closeSwarmApi(sessionId));
  }, [runAction, sessionId]);

  return {
    status,
    messages,
    loading,
    error,
    busyKey,
    refresh,
    postMessage,
    stopMember,
    resumeMember,
    killMember,
    closeSwarm,
  };
}
